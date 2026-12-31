/**
 * Scripted climbers for tuning. They walk the real layout of a route (obstacles,
 * packs, stones, set pieces from src/gameplay) and send the same events the game
 * does. Health is simulated from the game's own damage numbers, so how far they
 * get is a result, not an input. They are a model of a player, not a player:
 * check the thresholds again with real runs.
 */
import { Rng, hash32 } from '../../src/core/rng';
import { SaveStore } from '../../src/core/save';
import type { CreatureKind, DamageSource, RouteId, RunOutcome, RunResult, RunStatus } from '../../src/core/types';
import { KINDS, bossHealth, powerScale } from '../../src/creatures/kinds';
import { BOSS_STONES, CREATURE_STONES, TOOLS, hazardDamage } from '../../src/gameplay/balance';
import { planLayout, type RunLayout } from '../../src/gameplay/layout';
import { buildRunPlan } from '../../src/gameplay/plan';
import { bankRun } from '../../src/gameplay/scoring';
import { upgradeEffects } from '../../src/gameplay/upgrades';
import type { MetaLayer } from '../../src/meta';
import { flatWorld } from '../gameplay/fakes';

export interface Skill {
  /** Average pace between fights, m/s (walk 4.8, sprint 7.8). */
  pace: number;
  /** Share of the axe's best damage per second. */
  aim: number;
  /** Chance that an attack or an obstacle hits. */
  hit: number;
  /** Chance that an avoided attack was a perfect dodge, and an avoided obstacle a near miss. */
  perfect: number;
  near: number;
  /** Chance to take what lies on the trail, and what lies off it. */
  onTrail: number;
  offTrail: number;
  /** Chance to run past a pack instead of fighting it. */
  avoid: number;
  /** Chance to come through a set piece untouched. */
  piece: number;
}

export const NEW: Skill = { pace: 3.9, aim: 0.3, hit: 0.3, perfect: 0.04, near: 0.08, onTrail: 0.8, offTrail: 0.3, avoid: 0.35, piece: 0.35 };
export const AVERAGE: Skill = { pace: 5.0, aim: 0.42, hit: 0.18, perfect: 0.14, near: 0.16, onTrail: 0.92, offTrail: 0.5, avoid: 0.25, piece: 0.65 };
export const EXPERT: Skill = { pace: 6.3, aim: 0.62, hit: 0.06, perfect: 0.36, near: 0.32, onTrail: 0.98, offTrail: 0.75, avoid: 0.1, piece: 0.92 };

export function blend(a: Skill, b: Skill, t: number): Skill {
  const k = Math.min(1, Math.max(0, t));
  const out = {} as Skill;
  for (const key of Object.keys(a) as (keyof Skill)[]) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}

const layouts = new Map<string, RunLayout>();
function layoutOf(routeId: RouteId, seed: number, page: boolean): RunLayout {
  const id = `${routeId}:${seed}:${page}`;
  let found = layouts.get(id);
  if (!found) {
    found = planLayout(buildRunPlan(routeId, seed, false), flatWorld({ points: true }), { hasJournalPage: page });
    layouts.set(id, found);
  }
  return found;
}

const AXE_DPS = 20 / 0.45;
const DT = 0.25;

export interface Played {
  result: RunResult;
}

/** Plays one run to its end and banks it as the game would. Call `meta.endRun` with the result. */
export function playRun(meta: MetaLayer, save: SaveStore, opts: { routeId: RouteId; seed: number; skill: Skill; daily?: boolean; players?: number; /** Without the perks of the meta layer. */ bare?: boolean }): RunResult {
  const { routeId, seed, skill } = opts;
  const plan = { ...buildRunPlan(routeId, seed, false), daily: opts.daily === true };
  const pages = [1, 2, 3].map((n) => `r${routeId.slice(5)}p${n}`).filter((p) => !save.data.journal.includes(p));
  const layout = layoutOf(routeId, seed, pages.length > 0);
  const rng = new Rng(hash32(seed, 0x51));
  const effects = upgradeEffects(save.data.upgrades);
  const own = meta.perks();
  const perks = opts.bare ? { maxHealth: 0, startTea: 0, stoneBonus: 0 } : own;
  const maxHealth = 100 + effects.bonusHealth + perks.maxHealth;
  let health = maxHealth;
  let teas = effects.teas + perks.startTea;
  let z = 6;
  const run: RunStatus = {
    plan, characterId: 'tara', stageIndex: 0, elapsed: 0, distance: 0, stones: 0, relics: 0, kills: 0, journalPages: [], revivesUsed: 0,
    tools: { flare: 0, tea: 0, lantern: 0, rope: 0 }, lanternOn: false, down: false,
  };
  let cause: DamageSource | undefined;
  const stoneBonus = effects.stoneBonus * (1 + perks.stoneBonus / 100);

  const pass = (seconds: number, moving: boolean) => {
    for (let left = seconds; left > 1e-6; left -= DT) {
      if (moving) meta.onEvent('player:step', {});
      meta.update(Math.min(DT, left));
    }
    run.elapsed += seconds;
  };
  const hurt = (amount: number, source: DamageSource) => {
    const dealt = Math.round(amount * (1 - effects.armour));
    health -= dealt;
    meta.onEvent('player:damaged', { amount: dealt, source });
    if (health < maxHealth * 0.45 && health > 0 && teas > 0) {
      teas--;
      health = Math.min(maxHealth, health + TOOLS.teaHealth);
      meta.onEvent('item:used', { kind: 'tea' });
    }
    if (health <= 0) {
      run.down = true;
      cause = source;
      meta.onEvent('player:died', { cause: source });
    }
  };
  /** Fights one creature to the end. */
  const fight = (kind: CreatureKind, difficulty: number, boss: boolean) => {
    const def = KINDS[kind];
    const scale = boss ? 1 + 0.45 * (powerScale(difficulty) - 1) : powerScale(difficulty);
    const attacks = Object.values(def.attacks).filter((a) => a.damage > 0);
    let left = boss ? bossHealth(difficulty) : def.health * scale;
    while (left > 0 && !run.down) {
      const a = attacks[rng.int(0, attacks.length - 1)];
      const beat = (a.windup + a.recover + a.cooldown) * 0.8;
      pass(beat, true);
      left -= AXE_DPS * skill.aim * effects.axeDamage * beat * (boss ? 0.6 : 0.8);
      // Only some of the beats end in an attack on the hero: packs take turns, blows interrupt.
      if (!rng.chance(boss ? 0.8 : 0.55)) continue;
      if (rng.chance(skill.hit)) hurt(a.damage * scale, kind);
      else if (rng.chance(skill.perfect)) meta.onEvent('thrill:nearMiss', { source: kind });
    }
    if (run.down) return;
    run.kills++;
    if (!save.data.bestiary.includes(kind)) save.data.bestiary.push(kind);
    if (boss) meta.onEvent('thrill:cinematic', { kind: 'bossDown' });
    meta.onEvent('creature:died', { kind });
    // Drops fall in pieces, as in src/gameplay/items.ts.
    let drop = boss ? BOSS_STONES : CREATURE_STONES[kind];
    for (let pieces = Math.min(6, Math.max(1, Math.round(drop / 2))); drop > 0; pieces--) {
      const share = pieces > 1 ? Math.max(1, Math.round(drop / pieces)) : drop;
      pick('stone', share);
      drop -= share;
    }
  };
  const pick = (kind: RunLayout['items'][number]['kind'], amount: number) => {
    if (kind === 'stone') run.stones += amount * stoneBonus;
    if (kind === 'relic') run.relics++;
    if (kind === 'journalPage' && pages.length) run.journalPages.push(pages[0]);
    if (kind === 'herb') health = Math.min(maxHealth, health + TOOLS.herbHealth);
    if (kind === 'tea') teas = Math.min(effects.teaCap, teas + 1);
    meta.onEvent('item:collected', { kind, amount });
  };

  meta.onEvent('run:started', { plan });
  meta.onEvent('run:layout', { relics: layout.items.filter((i) => i.kind === 'relic').length });
  meta.onEvent('run:stageEntered', { index: 0, biome: plan.stages[0].biome });
  if (opts.players) meta.onEvent('coop:party', { players: opts.players });

  type Beat = { z: number; run: () => void };
  const beats: Beat[] = [];
  const centre = (at: number) => Math.sin(at * 0.012) * 12;
  let wentOff = 0;
  for (const item of layout.items) {
    beats.push({
      z: item.z,
      run() {
        const off = Math.abs(item.x - centre(item.z)) > 4;
        // A cluster is taken or left as a whole.
        const group = new Rng(hash32(seed, Math.floor(item.z / 9), off ? 1 : 2));
        if (!group.chance(off ? skill.offTrail : skill.onTrail)) return;
        if (off && run.elapsed - wentOff > 4) {
          pass(16 / skill.pace, true);
          wentOff = run.elapsed;
        }
        pick(item.kind, item.amount);
      },
    });
  }
  for (const h of layout.hazards) {
    beats.push({
      z: h.z - 3,
      run() {
        meta.onEvent('hazard:triggered', { kind: h.kind });
        pass(0.8, true);
        if (rng.chance(skill.hit)) hurt(hazardDamage(h.kind, h.difficulty), h.kind);
        else if (rng.chance(skill.near)) meta.onEvent('thrill:nearMiss', { source: h.kind });
      },
    });
  }
  for (const p of layout.setPieces) {
    beats.push({
      z: p.z,
      run() {
        meta.onEvent('setPiece:started', { kind: p.kind });
        pass(5, true);
        const ok = rng.chance(skill.piece);
        if (!ok) hurt(24, p.kind === 'stampede' ? 'yak' : p.kind === 'rockslide' ? 'rockfall' : 'avalanche');
        pass(3, true);
        meta.onEvent('setPiece:ended', { kind: p.kind, survived: ok && !run.down });
      },
    });
  }
  for (const e of layout.encounters) {
    beats.push({
      z: e.z,
      run() {
        if (e.boss) {
          meta.onEvent('thrill:cinematic', { kind: 'bossIntro' });
          fight('yeti', e.difficulty, true);
          return;
        }
        // A bear and a herd leave those alone who leave them alone.
        if (e.kind === 'yak' && rng.chance(0.7)) return;
        if (rng.chance(skill.avoid)) {
          if (rng.chance(skill.hit * 2)) hurt(Object.values(KINDS[e.kind].attacks)[0].damage, e.kind);
          return;
        }
        for (const _ of e.members) if (!run.down) fight(e.kind, e.difficulty, false);
      },
    });
  }
  for (const s of plan.stages.slice(1)) {
    beats.push({
      z: s.zStart,
      run() {
        run.stageIndex = s.index;
        meta.onEvent('checkpoint:reached', { index: s.index });
        meta.onEvent('run:stageEntered', { index: s.index, biome: s.biome });
      },
    });
  }
  beats.sort((a, b) => a.z - b.z);
  let healed = 0;
  for (const beat of beats) {
    if (run.down) break;
    if (beat.z > z) {
      pass((beat.z - z) / skill.pace, true);
      z = beat.z;
    }
    // About one campfire a stage, with a little health.
    if (Math.floor(z / 400) > healed) {
      healed++;
      health = Math.min(maxHealth, health + 10);
    }
    run.distance = z;
    beat.run();
  }
  let outcome: RunOutcome = 'died';
  if (!run.down) {
    outcome = 'summit';
    run.distance = plan.length;
    meta.onEvent('run:summit', {});
  }
  run.stones = Math.floor(run.stones);
  return bankRun(save.data, run, outcome, { cause, stoneBonus: effects.stoneBonus, dayKey: 'sim' });
}
