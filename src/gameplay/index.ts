/**
 * PLACEHOLDER gameplay: vitals, a run plan, a few creatures on the trail and a
 * summit trigger. The gameplay owner replaces the internals (obstacles, items,
 * tools, spawn director, progression) while keeping `createGameplay` and the
 * GameplayApi contract.
 */
import * as THREE from 'three';
import { CHARACTERS, ROUTES, STAGE_LENGTH, getCharacterDef, getRouteDef } from '../core/constants';
import { hash32, hashString } from '../core/rng';
import type {
  CharacterId,
  DamageSource,
  GameContext,
  GameplayApi,
  MetaApi,
  RouteId,
  RunOutcome,
  RunPlan,
  RunResult,
  RunStatus,
  WeatherKind,
} from '../core/types';

function dayKeyUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createGameplay(ctx: GameContext): GameplayApi {
  let run: RunStatus | null = null;
  let summitSent = false;

  const isRouteUnlocked = (id: RouteId) => {
    const requires = getRouteDef(id).requires;
    return requires === null || ctx.save.data.summitedRoutes.includes(requires);
  };

  const meta: MetaApi = {
    listUpgrades: () => [],
    buyUpgrade: () => false,
    listRoutes: () =>
      ROUTES.map((route) => ({
        id: route.id,
        unlocked: isRouteUnlocked(route.id),
        lockKey: isRouteUnlocked(route.id) ? undefined : 'route.locked',
        bestScore: ctx.save.data.stats.bestScore[route.id] ?? 0,
        summits: ctx.save.data.stats.summitsByRoute[route.id] ?? 0,
        difficulty: route.difficulty,
        biomes: route.biomes,
      })),
    listCharacters: () =>
      CHARACTERS.map((character) => ({
        id: character.id,
        unlocked: ctx.save.data.unlockedCharacters.includes(character.id),
        cost: character.cost,
        selected: ctx.save.data.selectedCharacter === character.id,
      })),
    unlockCharacter(id) {
      const data = ctx.save.data;
      const cost = getCharacterDef(id).cost;
      if (data.unlockedCharacters.includes(id) || data.stones < cost) return false;
      data.stones -= cost;
      data.unlockedCharacters.push(id);
      ctx.save.commit();
      ctx.events.emit('meta:changed', {});
      return true;
    },
    selectCharacter(id) {
      if (!ctx.save.data.unlockedCharacters.includes(id)) return;
      ctx.save.data.selectedCharacter = id;
      ctx.save.commit();
      ctx.events.emit('meta:changed', {});
    },
    getDaily() {
      const dayKey = dayKeyUtc();
      const seed = hashString(`daily:${dayKey}`);
      const unlocked = ROUTES.filter((route) => isRouteUnlocked(route.id));
      const routeId = unlocked[seed % unlocked.length].id;
      const best = ctx.save.data.daily.dayKey === dayKey ? ctx.save.data.daily.bestScore : 0;
      return { dayKey, seed, routeId, bestScore: best };
    },
  };

  const api: GameplayApi = {
    get run() {
      return run;
    },
    meta,
    createRunPlan(routeId, opts) {
      const route = getRouteDef(routeId);
      const daily = opts?.daily === true;
      const seed = daily ? meta.getDaily().seed : (opts?.seed ?? hash32(Date.now() & 0xffffffff, Math.floor(Math.random() * 1e9)));
      const weathers: WeatherKind[] = ['clear', 'mist', 'snow', 'blizzard'];
      const stages = route.biomes.map((biome, index) => ({
        index,
        biome,
        zStart: index * STAGE_LENGTH,
        zEnd: (index + 1) * STAGE_LENGTH,
        difficulty: Math.min(1, route.difficulty + index * 0.08),
        weather: weathers[hash32(seed, index) % (biome === 'glacier' ? 4 : 2)],
        timeOfDay: 8 + index * 3,
      }));
      const plan: RunPlan = { seed, routeId, daily, difficulty: route.difficulty, stages, length: stages.length * STAGE_LENGTH };
      return plan;
    },
    startRun(plan, characterId: CharacterId) {
      const perk = getCharacterDef(characterId).perk;
      const vitals = ctx.vitals;
      vitals.maxHealth = perk.maxHealth;
      vitals.health = vitals.maxHealth;
      vitals.warmth = vitals.maxWarmth;
      vitals.stamina = vitals.maxStamina;
      summitSent = false;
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
        tools: { flare: 2, tea: 1, lantern: 1, rope: 1 },
        lanternOn: false,
        down: false,
      };
      for (const stage of plan.stages) {
        const points = ctx.world.getSpawnPoints('onPath', stage.index, 3);
        for (const point of points) ctx.creatures.spawn(stage.biome === 'glacier' ? 'wraith' : 'wolf', point, { difficulty: stage.difficulty });
      }
      ctx.events.emit('run:started', { plan, characterId });
      ctx.events.emit('run:stageEntered', { index: 0, biome: plan.stages[0].biome });
    },
    damagePlayer(amount, source: DamageSource, from?: THREE.Vector3) {
      if (!run || run.down || ctx.debug.god || ctx.player.invulnerable) return;
      const vitals = ctx.vitals;
      vitals.health = Math.max(0, vitals.health - amount);
      ctx.events.emit('player:damaged', { amount, source, healthAfter: vitals.health, from });
      if (vitals.health <= 0) {
        run.down = true;
        lastCause = source;
        ctx.events.emit('player:died', { cause: source });
      }
    },
    healPlayer(amount) {
      const vitals = ctx.vitals;
      const before = vitals.health;
      vitals.health = Math.min(vitals.maxHealth, vitals.health + amount);
      if (vitals.health > before) ctx.events.emit('player:healed', { amount: vitals.health - before });
    },
    canRevive: () => run !== null && run.down && run.revivesUsed < 1,
    revive() {
      if (!run) return;
      run.down = false;
      run.revivesUsed++;
      ctx.vitals.health = ctx.vitals.maxHealth * 0.6;
      ctx.vitals.warmth = Math.max(ctx.vitals.warmth, ctx.vitals.maxWarmth * 0.6);
      ctx.vitals.stamina = ctx.vitals.maxStamina;
      ctx.creatures.scare(ctx.player.position, 20, 6);
      ctx.events.emit('run:revived', {});
    },
    finalizeRun(outcome: RunOutcome): RunResult {
      const data = ctx.save.data;
      const status = run;
      if (!status) {
        return {
          outcome,
          routeId: 'route1',
          seed: 0,
          daily: false,
          characterId: data.selectedCharacter,
          elapsed: 0,
          distance: 0,
          progress: 0,
          stageReached: 0,
          stones: 0,
          relics: 0,
          kills: 0,
          journalPages: [],
          score: 0,
          isBest: false,
          newUnlocks: [],
        };
      }
      const plan = status.plan;
      const progress = Math.min(1, status.distance / plan.length);
      const stones = status.stones + Math.floor(status.distance / 20) + (outcome === 'summit' ? 60 : 0);
      const score = Math.floor(status.distance + status.kills * 25 + status.relics * 100 + (outcome === 'summit' ? 500 : 0));
      const previousBest = data.stats.bestScore[plan.routeId] ?? 0;
      const newUnlocks: string[] = [];
      data.stones += stones;
      data.relics += status.relics;
      data.stats.runs++;
      data.stats.kills += status.kills;
      data.stats.totalDistance += status.distance;
      if (outcome === 'summit') {
        data.stats.summits++;
        data.stats.summitsByRoute[plan.routeId] = (data.stats.summitsByRoute[plan.routeId] ?? 0) + 1;
        if (!data.summitedRoutes.includes(plan.routeId)) {
          data.summitedRoutes.push(plan.routeId);
          const next = ROUTES.find((route) => route.requires === plan.routeId);
          if (next) newUnlocks.push(`route.${next.id}.name`);
        }
      } else if (outcome === 'died') data.stats.deaths++;
      if (score > previousBest) data.stats.bestScore[plan.routeId] = score;
      if (plan.daily) {
        const dayKey = dayKeyUtc();
        if (data.daily.dayKey !== dayKey) data.daily = { dayKey, bestScore: 0 };
        data.daily.bestScore = Math.max(data.daily.bestScore, score);
      }
      for (const page of status.journalPages) if (!data.journal.includes(page)) data.journal.push(page);
      ctx.save.commit();
      const result: RunResult = {
        outcome,
        cause: outcome === 'died' ? lastCause : undefined,
        routeId: plan.routeId,
        seed: plan.seed,
        daily: plan.daily,
        characterId: status.characterId,
        elapsed: status.elapsed,
        distance: status.distance,
        progress,
        stageReached: status.stageIndex,
        stones,
        relics: status.relics,
        kills: status.kills,
        journalPages: [...status.journalPages],
        score,
        isBest: score > previousBest,
        newUnlocks,
      };
      run = null;
      ctx.events.emit('run:ended', { result });
      ctx.events.emit('meta:changed', {});
      return result;
    },
    clearRun() {
      run = null;
    },
    init() {
      ctx.events.on('player:attack', (attack) => {
        ctx.creatures.damageInArc(attack.origin, attack.direction, attack.range, attack.arc, attack.damage);
      });
      ctx.events.on('creature:died', () => {
        if (run) run.kills++;
      });
    },
    update(dt) {
      if (!run || run.down || ctx.flow.state !== 'run') return;
      const vitals = ctx.vitals;
      const player = ctx.player;
      run.elapsed += dt;
      run.distance = Math.max(run.distance, player.position.z);
      const stageIndex = Math.min(run.plan.stages.length - 1, Math.max(0, Math.floor(player.position.z / STAGE_LENGTH)));
      if (stageIndex !== run.stageIndex) {
        run.stageIndex = stageIndex;
        ctx.events.emit('checkpoint:reached', { index: stageIndex });
        ctx.events.emit('run:stageEntered', { index: stageIndex, biome: run.plan.stages[stageIndex].biome });
      }
      if (player.state === 'sprint') vitals.stamina = Math.max(0, vitals.stamina - 12 * dt);
      else vitals.stamina = Math.min(vitals.maxStamina, vitals.stamina + 9 * dt);
      const cold = run.plan.stages[stageIndex].biome === 'glacier' ? 1.2 : 0.3;
      vitals.warmth = Math.max(0, vitals.warmth - cold * getCharacterDef(run.characterId).perk.coldLoss * dt);
      if (vitals.warmth <= 0) api.damagePlayer(4 * dt, 'cold');
      if (!summitSent && player.position.z >= run.plan.length - 10) {
        summitSent = true;
        ctx.events.emit('run:summit', {});
      }
    },
  };
  let lastCause: DamageSource | undefined;
  return api;
}
