/**
 * The rules of a run: vitals and damage, obstacles, items, tools, creatures
 * waves, score and progression. The pure rules live in the neighbouring files
 * (plan, vitals, layout, scoring, upgrades); this file connects them to the game.
 */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import { clamp } from '../core/noise';
import { Rng, hash32 } from '../core/rng';
import type {
  CharacterId,
  DamageSource,
  GameContext,
  GameplayApi,
  ItemKind,
  JournalPageDef,
  RunOutcome,
  RunPlan,
  RunResult,
  RunStatus,
  SetPieceKind,
} from '../core/types';
import { PHASE_AT } from '../creatures/boss';
import { BOSS_STONES, CREATURE_STONES, TOOLS, VITALS, YETI_FIRST_PHASE, isNatural } from './balance';
import { HazardField } from './hazards';
import type { Hazard } from './hazards/hazard';
import { downstream, pushAlong } from './hazards/traps';
import { ItemField } from './items';
import { findShrine, planLayout, planTestLayout, type RunLayout } from './layout';
import { createCampMeta } from './meta';
import { buildRunPlan, dailySeed, dayKeyUtc } from './plan';
import { bankRun } from './scoring';
import { SetPieces } from './setPieces';
import { SHARE_METRES, SummitWatch, growPacks, layoutParts, leadOf, type Walker } from './party';
import type { PieceParty, PieceWorld } from './setPieces/piece';
import { BIOMES, placeSetPiece } from './setPieces/plan';
import { Spawner, creatureNeed } from './spawner';
import { registerStrings } from './strings';
import { Thrill } from './thrill';
import { ToolEffects } from './toolEffects';
import { upgradeEffects, type UpgradeEffects } from './upgrades';
import { fallDamage, mercyAfter, resolveDamage, spendStamina, stepStamina, warmthLoss, type StaminaState } from './vitals';
import { Visuals, WarningMarks } from './visuals';
import { WarmUp } from './warmup';
import type { PreparedCreatures } from '../creatures';
import type { CoopHero, CoopRun } from '../coop/types';
import { onTheMountain } from '../core/shared';

function emptyResult(outcome: RunOutcome, characterId: CharacterId): RunResult {
  return {
    outcome, routeId: 'route1', seed: 0, daily: false, characterId, elapsed: 0, distance: 0, progress: 0, stageReached: 0,
    stones: 0, relics: 0, kills: 0, journalPages: [], score: 0, isBest: false, newUnlocks: [],
  };
}

export function createGameplay(ctx: GameContext): GameplayApi {
  const meta = createCampMeta(ctx);
  let run: RunStatus | null = null;
  let parts: string[] = [];
  let layout: RunLayout | null = null;
  let effects: UpgradeEffects = upgradeEffects({});
  let perk = getCharacterDef('tara').perk;
  let cause: DamageSource | undefined;
  let summitSent = false;
  let ropeUsed = false;
  let page: JournalPageDef | null = null;
  let mercyUntil = 0;
  let shieldUntil = 0;
  let freezeDebt = 0;
  let drownDebt = 0;
  let oilLeft = 0;
  let drownHits = 0;
  let stoneCarry = 0;
  let flareReady = 0;
  let teaReady = 0;
  let toastQuiet = 0;
  let coldWarned = false;
  let weatherCheck = 0;
  let safeTimer = 0;
  let hazardTest = false;
  let pieceTest: SetPieceKind | null = null;
  /** The shrine stays shut for a moment after its keeper falls, so the fall can be seen. */
  let shrineShutUntil = 0;
  /** Runs in a row that the yeti ended, until it falls: the third time, the game says how it is beaten. */
  let yetiDeaths = 0;
  let upgraded = false;
  /** From finished collections: factors on the climber's own cold loss and healing. */
  let coldFactor = 1;
  let healFactor = 1;
  /** Where the last fall on this route was; Infinity once passed. */
  let cairnZ = Infinity;
  const stamina: StaminaState = { delay: 0 };
  const usedFires = new Set<number>();
  const shrine = { x: 0, z: 0, radius: 8, known: false };

  const safe = new THREE.Vector3();
  const flow = new THREE.Vector2();
  const impulse = new THREE.Vector3();
  /** Carries the hero out of a crack, a hole or a river over a moment instead of teleporting. */
  const pull = { active: false, time: 0, length: 0.6, from: new THREE.Vector3(), to: new THREE.Vector3() };

  let visuals: Visuals | null = null;
  let marks: WarningMarks | null = null;
  let hazards: HazardField | null = null;
  let items: ItemField | null = null;
  let tools: ToolEffects | null = null;
  let pieces: SetPieces | null = null;
  let thrill: Thrill | null = null;
  const spawner = new Spawner(ctx);
  const warmUp = new WarmUp();
  const root = new THREE.Group();
  root.name = 'gameplay';

  /** Playing together: how far the best of the party has come, and who is at the shrine. */
  let reach = 0;
  const summit = new SummitWatch();
  const now = () => ctx.clock.now;
  /** Before the go and after the end nothing may happen to anyone. */
  const waiting = () => !!ctx.coop && !ctx.coop.live;
  const toast = (key: string, quiet = 2.5) => {
    if (now() < toastQuiet) return;
    toastQuiet = now() + quiet;
    ctx.events.emit('ui:toast', { key });
  };
  /** Fires and shrines of this run: the only features asked about on every frame. */
  const fires: { index: number; x: number; z: number; radius: number }[] = [];
  const nearFire = (extra: number): number => {
    const p = ctx.player.position;
    for (let i = 0; i < fires.length; i++) {
      const f = fires[i];
      const reach = f.radius + extra;
      const dz = p.z - f.z;
      if (dz > reach || dz < -reach) continue;
      if (Math.hypot(p.x - f.x, dz) < reach) return f.index;
    }
    return -1;
  };

  // ------------------------------------------------------------- damage

  /** Someone who has bought nothing yet gets a gentler first third of the last fight. */
  const firstMeeting = (): number => {
    if (upgraded) return 1;
    for (const c of ctx.creatures.list()) if (c.boss && c.health > c.maxHealth * PHASE_AT[0]) return YETI_FIRST_PHASE;
    return 1;
  };

  const applyDamage = (amount: number, source: DamageSource, from?: THREE.Vector3): number => {
    const dealt = resolveDamage(source === 'yeti' ? amount * firstMeeting() : amount, source, {
      hasRun: run !== null,
      down: (run?.down ?? true) || waiting(),
      god: ctx.debug.god,
      invulnerable: ctx.player.invulnerable,
      now: now(),
      mercyUntil,
      shieldUntil,
      armour: effects.armour,
    });
    if (dealt <= 0 || !run) return 0;
    const v = ctx.vitals;
    v.health = Math.max(0, v.health - dealt);
    if (v.health < 0.01) v.health = 0;
    mercyUntil = mercyAfter(source, now(), mercyUntil);
    if (source === 'wraith') v.warmth = Math.max(0, v.warmth - VITALS.wraithChill);
    ctx.events.emit('player:damaged', { amount: dealt, source, healthAfter: v.health, from });
    if (v.health <= 0) {
      run.down = true;
      cause = source;
      setLantern(false);
      if (ctx.coop) {
        // Not dead while a teammate can still come: see `receive`, 'revived'.
        ctx.coop.party.send('downed', { cause: source });
        ctx.events.emit('player:downed', { cause: source });
        return dealt;
      }
      if (source === 'yeti') yetiDeaths++;
      ctx.events.emit('player:died', { cause: source });
    }
    return dealt;
  };

  const startPull = (to: THREE.Vector3, seconds: number) => {
    pull.active = true;
    pull.time = 0;
    pull.length = seconds;
    // Nothing may bite while the hero cannot answer.
    shieldUntil = Math.max(shieldUntil, now() + seconds + 0.5);
    pull.from.copy(ctx.player.position);
    pull.to.copy(to);
    ctx.player.velocity.set(0, 0, 0);
    ctx.player.setControlEnabled(false);
  };

  /** Falls hurt; a fatal one is forgiven once per run when the hero carries a rope. */
  const applyFall = (amount: number, source: DamageSource, exit: THREE.Vector3 | null, seconds = 0.6): void => {
    if (!run || run.down) return;
    const protectedNow = ctx.debug.god || now() < shieldUntil;
    const fatal = amount * (isNatural(source) ? 1 : 1 - effects.armour) >= ctx.vitals.health;
    if (!protectedNow && fatal && !ropeUsed && run.tools.rope > 0) {
      ropeUsed = true;
      run.tools.rope = 0;
      items?.removeKind('rope');
      startPull(exit ?? safe, 0.9);
      ctx.events.emit('item:used', { kind: 'rope' });
      toastQuiet = 0;
      toast('toast.ropeSaved', 4);
      return;
    }
    applyDamage(amount, source);
    if (exit && !run.down) startPull(exit, seconds);
    // Room to get up and away before anything else may bite.
    if (exit) shieldUntil = Math.max(shieldUntil, now() + seconds + VITALS.fallGrace);
  };

  // ------------------------------------------------------------- tools

  const setLantern = (on: boolean) => {
    if (!run || run.lanternOn === on) return;
    run.lanternOn = on;
    ctx.creatures.setLantern(on, TOOLS.lanternRadius);
  };

  const useFlare = () => {
    if (!run || now() < flareReady) return;
    if (run.tools.flare <= 0) return toast('toast.noFlares');
    flareReady = now() + TOOLS.cooldown;
    run.tools.flare--;
    ctx.creatures.scare(ctx.player.position, TOOLS.flareRadius, TOOLS.flareSeconds);
    tools?.igniteFlare(ctx.player.position);
    ctx.coop?.party.send('flare', { x: ctx.player.position.x, z: ctx.player.position.z });
    ctx.events.emit('item:used', { kind: 'flare' });
  };

  const useTea = () => {
    if (!run || now() < teaReady) return;
    if (run.tools.tea <= 0) return toast('toast.noTea');
    const v = ctx.vitals;
    if (v.warmth > v.maxWarmth * 0.97 && v.health > v.maxHealth * 0.99) return toast('toast.teaNotNeeded');
    teaReady = now() + TOOLS.cooldown;
    run.tools.tea--;
    v.warmth = Math.min(v.maxWarmth, v.warmth + TOOLS.teaWarmth);
    api.healPlayer(TOOLS.teaHealth);
    impulse.copy(ctx.player.position).y += 1.2;
    ctx.render.spawnParticles('heal', impulse, { count: 12 });
    ctx.events.emit('item:used', { kind: 'tea' });
  };

  const useLantern = () => {
    if (!run) return;
    if (run.lanternOn) return setLantern(false);
    if (oilLeft <= 0) return toast('toast.noOil');
    setLantern(true);
    ctx.events.emit('item:used', { kind: 'lantern' });
  };

  /** The campfire within reach that has not been rested at yet, or -1. */
  const restingPlace = (): number => {
    const fire = nearFire(2.5);
    return fire >= 0 && !usedFires.has(fire) && ctx.world.features[fire].kind === 'campfire' ? fire : -1;
  };

  /** Resting at a campfire: once per fire, a deep breath of warmth and a little health. */
  const useInteract = () => {
    const fire = restingPlace();
    if (fire < 0) return;
    usedFires.add(fire);
    ctx.vitals.warmth = Math.min(ctx.vitals.maxWarmth, ctx.vitals.warmth + 35);
    api.healPlayer(10);
    toast('toast.rested');
  };

  const readTools = () => {
    const { input } = ctx;
    if (input.consume('flare')) useFlare();
    if (input.consume('tea')) useTea();
    if (input.consume('lantern')) useLantern();
    if (input.consume('interact')) useInteract();
  };

  // ------------------------------------------------------------- items

  const refill = (tool: 'flare' | 'tea' | 'rope', cap: number): boolean => {
    if (!run) return false;
    if (run.tools[tool] >= cap) {
      toast('toast.bagFull', 4);
      return false;
    }
    run.tools[tool]++;
    return true;
  };

  const collect = (kind: ItemKind, amount: number, position: THREE.Vector3): boolean => {
    if (!run) return false;
    let given = amount;
    switch (kind) {
      case 'herb':
        if (ctx.vitals.health >= ctx.vitals.maxHealth) return false;
        api.healPlayer(TOOLS.herbHealth);
        ctx.render.spawnParticles('heal', position, { count: 14 });
        break;
      case 'tea':
        if (!refill('tea', effects.teaCap)) return false;
        break;
      case 'flare':
        if (!refill('flare', effects.flareCap)) return false;
        break;
      case 'rope':
        if (ropeUsed || !refill('rope', 1)) return false;
        toast('toast.gotRope');
        break;
      case 'lanternOil':
        if (run.tools.lantern >= effects.oilCap) {
          toast('toast.bagFull', 4);
          return false;
        }
        oilLeft += TOOLS.oilSeconds;
        run.tools.lantern = Math.ceil(oilLeft / TOOLS.oilSeconds);
        break;
      case 'stone':
        // Whole stones only; the lucky charm's fractions carry over.
        stoneCarry += amount * effects.stoneBonus;
        given = Math.floor(stoneCarry + 1e-6);
        stoneCarry -= given;
        run.stones += given;
        break;
      case 'relic':
        run.relics++;
        // It wakes what guards it, and that is the host's to do.
        ctx.coop?.party.send('pickup', { item: 'relic', x: position.x, z: position.z });
        ctx.render.spawnParticles('sparks', position, { count: 18 });
        toast('toast.gotRelic', 3);
        break;
      case 'journalPage':
        if (page && !run.journalPages.includes(page.id)) run.journalPages.push(page.id);
        toast('toast.gotPage', 3);
        break;
    }
    ctx.events.emit('item:collected', { kind, amount: given, position: position.clone() });
    return true;
  };

  /** The first page of this route that the player has not read yet. */
  const nextPage = (plan: RunPlan): JournalPageDef | null => {
    const found = ctx.save.data.journal;
    return ctx.content.getJournalPages().find((p) => p.routeId === plan.routeId && !found.includes(p.id)) ?? null;
  };

  // ------------------------------------------------------------- obstacles

  /** Playing together: what moves for everyone, and was set off by this hero. */
  const sprung = (hazard: Hazard, x: number, z: number): void => {
    const party = ctx.coop?.party;
    const hazardId = hazards?.list.indexOf(hazard) ?? -1;
    if (party && hazardId >= 0) party.send('hazard', { hazardId, kind: hazard.kind, time: party.time, x, z });
  };
  /** Everyone on the mountain, the own hero first. Host only: the same list every frame. */
  const walkers: Walker[] = [];
  const own = { x: 0, z: 0, down: false };
  const gather = (): readonly Walker[] => {
    walkers.length = 0;
    own.x = ctx.player.position.x;
    own.z = ctx.player.position.z;
    own.down = run?.down ?? true;
    walkers.push(own);
    for (const h of ctx.coop?.heroes ?? []) walkers.push(asWalker(h));
    return walkers;
  };
  const known = new Map<CoopHero, Walker>();
  const asWalker = (h: CoopHero): Walker => {
    let w = known.get(h);
    if (!w) {
      w = {
        get x() {
          return h.position.x;
        },
        get z() {
          return h.position.z;
        },
        get down() {
          return h.down;
        },
      };
      known.set(h, w);
    }
    return w;
  };
  const pieceParty: PieceParty = {
    get host() {
      return ctx.coop?.host === true;
    },
    standing: () => gather().filter((w) => !w.down),
    started: (index, kind, x, z) => ctx.coop?.party.sendHost('setPiece', { index, kind, time: ctx.coop.party.time, x, z }),
    ended: (index, survived) => ctx.coop?.party.sendHost('setPieceEnded', { index, survived }),
    sky: (kind, intensity) => ctx.coop?.party.sendHost('weather', { kind, intensity, time: ctx.coop.party.time }),
  };

  const hazardWorld: PieceWorld = {
    ctx,
    get hazards() {
      return hazards;
    },
    brush: (source, position) => thrill?.brush(source, position),
    get visuals() {
      return visuals!;
    },
    get marks() {
      return marks!;
    },
    get heroActive() {
      return run !== null && !run.down && !pull.active && onTheMountain(ctx) && !waiting();
    },
    get sprung() {
      return ctx.coop ? sprung : null;
    },
    get party() {
      return ctx.coop ? pieceParty : null;
    },
    hurt: applyDamage,
    fallIn: applyFall,
    chill(amount) {
      if (!ctx.debug.god) ctx.vitals.warmth = Math.max(0, ctx.vitals.warmth - amount * perk.coldLoss * effects.coldLoss * coldFactor);
    },
    drain(amount) {
      spendStamina(ctx.vitals, stamina, amount);
    },
    knock(x, y, z) {
      if (ctx.debug.god) return;
      ctx.player.applyImpulse(impulse.set(x, y, z));
    },
  };

  const removeObjects = () => {
    warmUp.clear();
    hazards?.clear();
    items?.clear();
    pieces?.clear();
    marks?.clear();
    tools?.end();
    spawner.clear();
    layout = null;
    pull.active = false;
    usedFires.clear();
  };

  // ------------------------------------------------------------- per frame

  /** What the cold depends on, filled in anew each frame. */
  const chill: Parameters<typeof warmthLoss>[0] = { weather: ctx.world?.weather, waterDepth: 0, lantern: false, state: 'idle', coldLoss: 1 };
  const updateVitals = (dt: number) => {
    const v = ctx.vitals;
    const { player, world } = ctx;
    const p = player.position;
    const depth = world.waterDepthAt(p.x, p.z);
    const wet = p.y < world.heightAt(p.x, p.z) + depth;

    stepStamina(v, stamina, player.state, perk.staminaUse, dt);

    if (wet && depth > VITALS.deepWater) {
      downstream(ctx, p.x, p.z, flow);
      let still = false;
      for (const f of world.features) {
        if (f.kind === 'lake' && Math.hypot(p.x - f.position.x, p.z - f.position.z) < f.radius + 2) still = true;
      }
      if (!still) pushAlong(ctx, flow, 3.2, dt);
      spendStamina(v, stamina, VITALS.deepWaterStamina * perk.staminaUse * dt);
      if (v.stamina <= 0) {
        drownDebt += dt;
        if (drownDebt >= 1) {
          drownDebt = 0;
          applyDamage(VITALS.deepWaterDamage, still ? 'drowning' : 'riverCurrent');
          // The current is stronger than anyone wading against it: after a few blows it throws them out.
          if (++drownHits >= VITALS.deepWaterBlows && run && !run.down) {
            drownHits = 0;
            startPull(safe, 1.2);
          }
        }
      }
    } else drownDebt = drownHits = 0;

    if (nearFire(3) >= 0) v.warmth = Math.min(v.maxWarmth, v.warmth + VITALS.campfireWarmth * dt);
    else if (!ctx.debug.god) {
      chill.weather = world.weather;
      chill.waterDepth = wet ? depth : 0;
      chill.lantern = run!.lanternOn;
      chill.state = player.state;
      chill.coldLoss = perk.coldLoss * effects.coldLoss * coldFactor;
      const loss = warmthLoss(chill);
      v.warmth = Math.max(0, v.warmth - loss * dt);
    }
    if (v.warmth < v.maxWarmth * 0.25) {
      if (!coldWarned) toast('toast.freezing', 3);
      coldWarned = true;
    } else if (v.warmth > v.maxWarmth * 0.4) coldWarned = false;
    if (v.warmth <= 0) {
      // Once a second, so the hit effects do not fire every frame.
      freezeDebt += dt;
      if (freezeDebt >= 1 && !player.invulnerable) {
        applyDamage(VITALS.freezeDamagePerSecond * freezeDebt, 'cold');
        freezeDebt = 0;
      }
    } else freezeDebt = 0;

    if (run && run.lanternOn) {
      oilLeft = Math.max(0, oilLeft - dt);
      run.tools.lantern = Math.ceil(oilLeft / TOOLS.oilSeconds);
      if (oilLeft <= 0) {
        setLantern(false);
        toast('toast.lanternEmpty');
      }
    }
  };

  const updateSafeGround = (dt: number) => {
    safeTimer -= dt;
    if (safeTimer > 0 || !ctx.player.grounded || !hazards) return;
    safeTimer = 0.4;
    const p = ctx.player.position;
    if (ctx.world.waterDepthAt(p.x, p.z) > 0.4) return;
    for (const h of hazards.list) {
      if (h.kind === 'avalanche' || h.kind === 'rockfall') continue;
      if (Math.hypot(p.x - h.position.x, p.z - h.position.z) < h.place.size + 1) return;
    }
    safe.copy(p);
  };

  const updatePull = (dt: number) => {
    if (!pull.active) return;
    pull.time += dt;
    const t = clamp(pull.time / pull.length, 0, 1);
    const p = ctx.player.position;
    const k = t * t * (3 - 2 * t);
    p.lerpVectors(pull.from, pull.to, k);
    p.y = Math.max(ctx.world.heightAt(p.x, p.z), p.y);
    ctx.player.velocity.set(0, 0, 0);
    if (t >= 1) {
      pull.active = false;
      if (run && !run.down && !summitSent && onTheMountain(ctx)) ctx.player.setControlEnabled(true);
    }
  };

  /** The yeti of the pass keeps the shrine for as long as it stands near it. */
  const guarded = (): boolean => {
    if (ctx.debug.god || !shrine.known) return false;
    if (now() < shrineShutUntil) return true;
    for (const c of ctx.creatures.list()) {
      if (c.boss && Math.hypot(c.position.x - shrine.x, c.position.z - shrine.z) < 34) return true;
    }
    return false;
  };

  /** The edges darken a little while the keeper of the pass is hunting the hero. */
  const bossNear = (): number => {
    for (const c of ctx.creatures.list()) if (c.boss && c.alerted) return 0.35;
    return 0;
  };

  const nextStage = (r: RunStatus) => {
    r.stageIndex++;
    weatherCheck = 6;
    ctx.events.emit('checkpoint:reached', { index: r.stageIndex });
    ctx.events.emit('run:stageEntered', { index: r.stageIndex, biome: r.plan.stages[r.stageIndex].biome });
  };

  /** Playing together, host only: stages, creatures, the shrine and the end, for the whole party. */
  const lead = (dt: number, coop: CoopRun): void => {
    if (!run) return;
    const { plan } = run;
    const { party } = coop;
    const all = gather();
    const front = leadOf(all);
    reach = clamp(Math.max(reach, front), 0, plan.length);
    while (run.stageIndex < plan.stages.length - 1 && front >= plan.stages[run.stageIndex].zEnd) {
      nextStage(run);
      party.sendHost('stage', { index: run.stageIndex, time: party.time });
    }
    let rear = front;
    for (const w of all) rear = Math.min(rear, w.z);
    spawner.update(dt, front, rear);
    if (party.allDown) {
      party.endRun('allDown', { elapsed: run.elapsed, distance: reach, stageReached: run.stageIndex });
      return;
    }
    const there = (w: Walker) => (shrine.known ? Math.hypot(w.x - shrine.x, w.z - shrine.z) <= shrine.radius || w.z >= plan.length - 1.5 : w.z >= plan.length - 10);
    const shut = guarded();
    if (shut && now() >= shrineShutUntil && there(own) && !own.down) toast('toast.guarded', 5);
    if (summit.update(dt, all, there, shut)) party.endRun('summit', { elapsed: run.elapsed, distance: plan.length, stageReached: run.stageIndex });
  };

  const arrive = () => {
    if (!run || summitSent) return;
    summitSent = true;
    run.distance = run.plan.length;
    shieldUntil = Infinity;
    setLantern(false);
    ctx.events.emit('run:summit', {});
  };

  const updateProgress = (dt: number) => {
    if (!run) return;
    const { plan } = run;
    const p = ctx.player.position;
    run.elapsed += dt;
    run.distance = clamp(Math.max(run.distance, p.z), 0, plan.length);
    if (p.z > cairnZ) {
      cairnZ = Infinity;
      ctx.events.emit('cairn:passed', {});
    }
    // Stages only move forward; walking back over the line does not repeat the checkpoint.
    // Together the first of the party moves it on for all, and the host says so: see `lead`.
    if (ctx.coop) return;
    while (run.stageIndex < plan.stages.length - 1 && p.z >= plan.stages[run.stageIndex].zEnd) nextStage(run);
    // The world normally follows the plan's weather by itself; this is only a safety net.
    if (weatherCheck > 0) {
      weatherCheck -= dt;
      const wanted = plan.stages[run.stageIndex].weather;
      if (weatherCheck <= 0 && ctx.world.weather.kind !== wanted) {
        ctx.world.setWeather(wanted, wanted === 'clear' ? 0.2 : 0.45 + 0.5 * plan.stages[run.stageIndex].difficulty);
      }
    }
    const reached = shrine.known
      ? Math.hypot(p.x - shrine.x, p.z - shrine.z) <= shrine.radius || p.z >= plan.length - 1.5
      : p.z >= plan.length - 10;
    if (!summitSent && reached && guarded()) {
      if (now() >= shrineShutUntil) toast('toast.guarded', 5);
    }
    else if (reached) arrive();
  };

  /** A teammate got this hero back on their feet. */
  const helpedUp = (coop: CoopRun) => {
    if (!run || !run.down) return;
    run.down = false;
    cause = undefined;
    const v = ctx.vitals;
    v.health = v.maxHealth * coop.revived.health;
    v.warmth = Math.max(v.warmth, v.maxWarmth * coop.revived.warmth);
    v.stamina = v.maxStamina;
    freezeDebt = drownDebt = 0;
    shieldUntil = now() + coop.revived.shield;
    const p = ctx.player.position;
    if (ctx.world.waterDepthAt(p.x, p.z) > 0.6) p.copy(safe);
    ctx.player.revive();
    ctx.events.emit('run:revived', {});
  };

  // ------------------------------------------------------------- API

  const api: GameplayApi = {
    get run() {
      return run;
    },
    meta,
    get interactHint() {
      return hazardWorld.heroActive && restingPlace() >= 0 ? 'interact.rest' : null;
    },
    createRunPlan(routeId, opts) {
      const daily = opts?.daily === true;
      const seed = daily ? dailySeed(dayKeyUtc()) : (opts?.seed ?? hash32(Date.now() | 0, Math.floor(Math.random() * 0x7fffffff)));
      return buildRunPlan(routeId, seed >>> 0, daily);
    },
    startRun(plan, characterId) {
      removeObjects();
      effects = upgradeEffects(ctx.save.data.upgrades);
      upgraded = Object.values(ctx.save.data.upgrades).some((level) => (level ?? 0) > 0);
      perk = getCharacterDef(characterId).perk;
      const sets = ctx.progress?.perks();
      coldFactor = 1 - (sets?.coldLoss ?? 0) / 100;
      healFactor = 1 + (sets?.healing ?? 0) / 100;
      if (sets) {
        effects.flares += sets.startFlare;
        effects.flareCap += sets.startFlare;
        effects.teas += sets.startTea;
        effects.teaCap += sets.startTea;
        effects.stoneBonus *= 1 + sets.stoneBonus / 100;
      }
      cairnZ = ctx.progress?.lastFall(plan.routeId)?.z ?? Infinity;
      const v = ctx.vitals;
      v.maxHealth = perk.maxHealth + effects.bonusHealth + (sets?.maxHealth ?? 0);
      v.maxWarmth = 100;
      v.maxStamina = 100 + effects.bonusStamina + (sets?.maxStamina ?? 0);
      v.health = v.maxHealth;
      v.warmth = v.maxWarmth;
      v.stamina = v.maxStamina;
      cause = undefined;
      shrineShutUntil = 0;
      thrill?.begin();
      summitSent = false;
      reach = 0;
      summit.reset();
      known.clear();
      ropeUsed = false;
      coldWarned = false;
      mercyUntil = shieldUntil = flareReady = teaReady = toastQuiet = 0;
      freezeDebt = drownDebt = drownHits = stamina.delay = stoneCarry = 0;
      weatherCheck = 6;
      safeTimer = 0;
      oilLeft = effects.oil * TOOLS.oilSeconds;
      safe.copy(ctx.player.position);
      page = nextPage(plan);

      const feature = findShrine(ctx.world, plan);
      shrine.known = feature !== null;
      if (feature) {
        shrine.x = feature.position.x;
        shrine.z = feature.position.z;
        shrine.radius = Math.max(4, feature.radius) + 1;
      }

      run = {
        plan,
        characterId,
        stageIndex: 0,
        elapsed: 0,
        distance: 0,
        stones: 0,
        relics: 0,
        kills: 0,
        journalPages: [],
        revivesUsed: 0,
        tools: { flare: effects.flares, tea: effects.teas, lantern: effects.oil, rope: 0 },
        lanternOn: false,
        down: false,
      };
      ctx.creatures.setLantern(false, TOOLS.lanternRadius);

      layout = hazardTest ? planTestLayout(plan, ctx.world) : planLayout(plan, ctx.world, { hasJournalPage: page !== null });
      if (pieceTest) {
        // Development: the one asked for, in the first stage that has a place for it.
        layout.encounters = layout.encounters.filter((e) => e.boss);
        layout.setPieces = [];
        for (const stage of plan.stages) {
          if (!BIOMES[pieceTest].includes(stage.biome)) continue;
          const placed = placeSetPiece(ctx.world, pieceTest, stage, stage.index === plan.stages.length - 1, new Rng(plan.seed), true);
          if (!placed) continue;
          layout.setPieces.push(placed);
          layout.hazards = layout.hazards.filter((h) => h.onFeature || h.z < placed.z - 20 || h.z > placed.end + 30);
          break;
        }
      }
      parts = layoutParts(layout);
      if (ctx.coop) layout.encounters = growPacks(layout.encounters, plan.seed, (n) => ctx.coop!.packSize(n));
      fires.length = 0;
      ctx.world.features.forEach((f, index) => {
        if (f.kind === 'campfire' || f.kind === 'shrine') fires.push({ index, x: f.position.x, z: f.position.z, radius: f.radius });
      });
      // Everything this run will show is built here, behind the loading screen, and drawn once by the first frame.
      warmUp.clear();
      hazards?.build(layout.hazards);
      pieces?.begin(layout.setPieces);
      items?.build(layout.items);
      tools?.begin();
      spawner.begin(layout.encounters);
      (ctx.creatures as Partial<PreparedCreatures>).prepare?.(creatureNeed(layout.encounters, layout.setPieces));
      warmUp.arm();

      ctx.events.emit('run:started', { plan, characterId });
      ctx.events.emit('run:layout', { relics: layout.items.filter((i) => i.kind === 'relic').length });
      ctx.events.emit('run:stageEntered', { index: 0, biome: plan.stages[0].biome });
    },
    damagePlayer(amount, source, from) {
      applyDamage(amount, source, from);
    },
    healPlayer(amount) {
      if (!run || run.down || !(amount > 0)) return;
      const v = ctx.vitals;
      const before = v.health;
      v.health = Math.min(v.maxHealth, v.health + amount * perk.healing * healFactor);
      if (v.health > before) ctx.events.emit('player:healed', { amount: v.health - before });
    },
    canRevive: () => !ctx.coop && run !== null && run.down && run.revivesUsed < 1,
    revive() {
      if (!run || !api.canRevive()) return;
      run.down = false;
      run.revivesUsed++;
      cause = undefined;
      const v = ctx.vitals;
      v.health = v.maxHealth * VITALS.reviveHealth;
      v.warmth = Math.max(v.warmth, v.maxWarmth * VITALS.reviveWarmth);
      v.stamina = v.maxStamina;
      freezeDebt = drownDebt = 0;
      shieldUntil = now() + VITALS.reviveShield;
      const p = ctx.player.position;
      // Never back into the water that took them.
      if (ctx.world.waterDepthAt(p.x, p.z) > 0.6) p.copy(safe);
      ctx.creatures.scare(p, 25, 6);
      ctx.events.emit('run:revived', {});
    },
    layoutParts: () => parts,
    partySummit: arrive,
    receive(event) {
      const { coop } = ctx;
      if (!coop || !run) return;
      const late = (time: number) => Math.max(0, (coop.party.time - time) / 1000);
      switch (event.type) {
        case 'hazard':
          // One that was over before this player came back stays quiet.
          if (!event.replay) hazards?.spring(event.data.hazardId, event.data.x, event.data.z, late(event.data.time));
          break;
        case 'setPiece':
          if (event.replay) pieces?.skip(event.data.index);
          else pieces?.spring(event.data.index, event.data.x, event.data.z, late(event.data.time));
          break;
        case 'weather':
          ctx.world.setWeather(event.data.kind, event.data.intensity);
          break;
        case 'stage':
          while (run.stageIndex < Math.min(event.data.index, run.plan.stages.length - 1)) nextStage(run);
          break;
        case 'flare': {
          const { x, z } = event.data;
          tools?.igniteFlare(new THREE.Vector3(x, ctx.world.heightAt(x, z), z));
          break;
        }
        case 'revived':
          if (event.data.slot === coop.self) helpedUp(coop);
          break;
      }
    },
    finalizeRun(outcome) {
      if (!run) return emptyResult(outcome, ctx.save.data.selectedCharacter);
      setLantern(false);
      const result = bankRun(ctx.save.data, run, outcome, { cause, stoneBonus: effects.stoneBonus, dayKey: dayKeyUtc(), thrill: thrill?.score });
      ctx.save.commit();
      run = null;
      removeObjects();
      ctx.events.emit('run:ended', { result });
      ctx.events.emit('meta:changed', {});
      return result;
    },
    clearRun() {
      setLantern(false);
      run = null;
      removeObjects();
      ctx.creatures.clear();
    },
    init() {
      registerStrings(ctx.i18n);
      hazardTest = typeof location !== 'undefined' && new URLSearchParams(location.search).get('hazardtest') === '1';
      pieceTest = typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('setpiece') as SetPieceKind | null) : null;
      visuals = new Visuals();
      marks = new WarningMarks(visuals);
      hazards = new HazardField(hazardWorld);
      thrill = new Thrill(ctx, {
        get playing() {
          return run !== null && !run.down && onTheMountain(ctx) && !waiting();
        },
        giveStamina(amount) {
          ctx.vitals.stamina = Math.min(ctx.vitals.maxStamina, ctx.vitals.stamina + amount);
        },
        shield(seconds) {
          shieldUntil = Math.max(shieldUntil, now() + seconds);
        },
      });
      pieces = new SetPieces(hazardWorld, {
        started(plan) {
          // The rush of it: nobody meets a set piece out of breath.
          ctx.vitals.stamina = Math.max(ctx.vitals.stamina, ctx.vitals.maxStamina * 0.85);
          toastQuiet = 0;
          toast(`hazard.setPiece.${plan.kind}.hint`, 3);
        },
        ended(_plan, survived) {
          if (survived) thrill?.survived();
        },
      });
      items = new ItemField(ctx, visuals, {
        get magnet() {
          return effects.magnet;
        },
        get active() {
          return hazardWorld.heroActive;
        },
        collect,
      });
      tools = new ToolEffects(ctx, visuals);
      root.add(hazards.root, pieces.root, items.root, marks.mesh, tools.root);
      ctx.render.scene.add(root);

      const { events } = ctx;
      const spend = (amount: number) => {
        if (run && !run.down) spendStamina(ctx.vitals, stamina, amount * perk.staminaUse);
      };
      events.on('player:attack', (attack) => {
        if (!run || run.down) return;
        spend(VITALS.staminaAttack);
        thrill?.axe(attack.origin, attack.direction, (factor) =>
          ctx.creatures.damageInArc(attack.origin, attack.direction, attack.range, attack.arc, attack.damage * effects.axeDamage * factor));
      });
      events.on('player:dodge', () => spend(VITALS.staminaDodge));
      events.on('player:jump', () => spend(VITALS.staminaJump));
      events.on('player:land', ({ impact }) => {
        const damage = fallDamage(impact);
        const p = ctx.player.position;
        if (damage > 0 && !pull.active && ctx.world.waterDepthAt(p.x, p.z) < 0.8) applyFall(damage, 'fall', null);
      });
      events.on('creature:alert', ({ kind }) => {
        const { bestiary } = ctx.save.data;
        if (!run || bestiary.includes(kind)) return;
        bestiary.push(kind);
        ctx.save.commit();
      });
      events.on('creature:died', ({ kind, position, by }) => {
        if (!run) return;
        const { coop } = ctx;
        // The kill belongs to whoever struck last; its stones to everyone who is near.
        if (!coop || by === coop.self) run.kills++;
        if (coop && Math.hypot(position.x - ctx.player.position.x, position.z - ctx.player.position.z) > SHARE_METRES) return;
        const boss = kind === 'yeti' && layout?.encounters.some((e) => e.boss && Math.abs(e.z - position.z) < 60) === true;
        const value = boss ? BOSS_STONES : CREATURE_STONES[kind];
        if (!items?.drop(position, value)) run.stones += Math.floor(value * effects.stoneBonus);
      });
      events.on('thrill:cinematic', ({ kind, seconds }) => {
        if (run && kind === 'bossIntro' && yetiDeaths >= 2) {
          toastQuiet = 0;
          toast('toast.yetiHint', 6);
        }
        if (!run || kind !== 'bossDown') return;
        yetiDeaths = 0;
        shrineShutUntil = now() + seconds;
        toast('toast.shrineOpen', 4);
      });
      events.on('hazard:triggered', ({ kind }) => {
        // A set piece brings its own words.
        if (pieces?.current) return;
        if (kind === 'avalanche') toast('toast.avalanche', 3);
        else if (kind === 'riverCurrent') toast('toast.current', 3);
      });

      if (ctx.debug.enabled && typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).__shikharGameplay = {
          root, hazards, items, marks, pull, pieces, thrill,
          get layout() {
            return layout;
          },
        };
      }
    },
    update(dt) {
      const playing = run !== null && !run.down && onTheMountain(ctx) && !waiting();
      if (thrill) {
        thrill.danger = Math.max(pieces?.danger ?? 0, playing ? bossNear() : 0);
        thrill.show(playing);
      }
      warmUp.restore();
      if (!layout) return;
      updatePull(dt);
      if (playing) {
        readTools();
        updateProgress(dt);
        updateVitals(dt);
        updateSafeGround(dt);
        if (!ctx.coop) spawner.update(dt);
      }
      // The host leads the party even while lying in the snow.
      const { coop } = ctx;
      if (coop?.live && run?.down) run.elapsed += dt;
      if (coop?.host && coop.live && run) lead(dt, coop);
      // Rocks keep rolling and items keep turning while the hero is down.
      hazards?.update(dt);
      pieces?.update(dt);
      items?.update(dt);
      marks?.update(dt);
      tools?.update(dt, run?.lanternOn ?? false);
      warmUp.show(root);
    },
    dispose() {
      api.clearRun();
      root.removeFromParent();
      items?.dispose();
      marks?.dispose();
      tools?.dispose();
      visuals?.dispose();
    },
  };
  return api;
}
