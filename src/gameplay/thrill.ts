/**
 * What makes a run feel dangerous: the weight of blows, slow motion at the right
 * moment, close calls and their reward, and how the screen shows the hero's state.
 * The rules are plain functions; the class applies them through the context.
 */
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/noise';
import type { CreatureKind, DamageSource, GameContext } from '../core/types';
import { isCreature } from './balance';

export const THRILL = {
  /** Metres beyond the edge of a hit that still count as a close call. */
  nearMargin: 1.1,
  /** At most one close call from obstacles in this many seconds. */
  nearGap: 0.7,
  /** After a perfect dodge the next blow within this time hits harder. */
  counterSeconds: 1.8,
  counterDamage: 1.5,
  perfectStamina: 22,
  nearStamina: 9,
  perfectScore: 20,
  nearScore: 12,
  /** Every close call or kill within this time of the last one raises the pace. */
  chainSeconds: 9,
  chainStep: 0.25,
  chainMax: 3,
  setPieceScore: 60,
  /** A hit that takes at least this much stops time for a blink. */
  hardHit: 11,
  packMemory: 25,
} as const;

const HEAVY: readonly CreatureKind[] = ['yeti', 'bear', 'guardian', 'yak'];

/** Did something pass within a hair? `distance` and `hitRadius` in metres. */
export function isNearMiss(distance: number, hitRadius: number, margin: number = THRILL.nearMargin): boolean {
  return distance > hitRadius && distance <= hitRadius + margin;
}

/** Seconds of hit-stop for an axe blow. */
export function blowStop(hits: number, heavy: boolean, kill: boolean, counter: boolean): number {
  if (hits <= 0) return 0;
  return clamp(0.035 + (heavy ? 0.02 : 0) + (kill ? 0.045 : 0) + (counter ? 0.03 : 0), 0, 0.13);
}

/** Score multiplier for a chain of close calls and kills. */
export function chainFactor(chain: number): number {
  return Math.min(THRILL.chainMax, 1 + Math.max(0, chain - 1) * THRILL.chainStep);
}

/** How strongly the screen shows low health and cold, 0..1. */
export function lowHealthAmount(health: number, maxHealth: number): number {
  return maxHealth > 0 ? 1 - smoothstep(0.08, 0.38, health / maxHealth) : 0;
}
export function coldAmount(warmth: number, maxWarmth: number): number {
  return maxWarmth > 0 ? 1 - smoothstep(0.02, 0.42, warmth / maxWarmth) : 0;
}

type EffectName = 'lowHealth' | 'cold' | 'slowMo' | 'danger';
const EFFECTS: readonly EffectName[] = ['lowHealth', 'cold', 'slowMo', 'danger'];

export interface ThrillHooks {
  readonly playing: boolean;
  giveStamina(amount: number): void;
  /** Keeps the hero safe for this many seconds. */
  shield(seconds: number): void;
}

export class Thrill {
  /** Close calls this run, and the score they and the set pieces earned. */
  closeCalls = 0;
  score = 0;
  /** 0..1, set every frame by the running set piece. */
  danger = 0;
  private chain = 0;
  private chainUntil = 0;
  private counterUntil = -1;
  private nearReady = 0;
  private readonly fallen = new Map<CreatureKind, { count: number; at: number }>();
  private readonly shown: Record<EffectName, number> = { lowHealth: 0, cold: 0, slowMo: 0, danger: 0 };
  private blow: { hits: number; heavy: boolean; kill: boolean } | null = null;
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: GameContext, private readonly hooks: ThrillHooks) {
    const { events } = ctx;
    events.on('thrill:nearMiss', ({ source, position }) => this.onNearMiss(source, position));
    events.on('creature:hit', ({ kind }) => {
      if (this.blow && HEAVY.includes(kind)) this.blow.heavy = true;
    });
    events.on('creature:died', ({ kind, position, by }) => {
      if (ctx.coop && by !== ctx.coop.self) return;
      if (this.blow) this.blow.kill = true;
      this.onDeath(kind, position);
    });
    events.on('player:damaged', ({ amount, source }) => {
      this.chain = 0;
      this.counterUntil = -1;
      if (amount < THRILL.hardHit || source === 'cold' || source === 'drowning') return;
      ctx.feel.hitStop(amount >= 20 ? 0.11 : 0.07);
      const p = ctx.player.position;
      ctx.render.spawnParticles('hit', this.at.set(p.x, p.y + 1.1, p.z), { count: Math.min(18, 6 + Math.round(amount * 0.5)), scale: 1.2 });
    });
    events.on('thrill:cinematic', ({ kind, seconds }) => {
      if (!this.hooks.playing) return;
      if (kind === 'bossIntro') this.hooks.shield(seconds + 0.6);
      else if (kind === 'bossDown') {
        this.hooks.shield(seconds + 2);
        ctx.feel.hitStop(0.18);
        ctx.feel.slowMo(0.3, 1.8);
      }
    });
  }

  begin(): void {
    this.closeCalls = this.score = this.danger = this.chain = 0;
    this.chainUntil = this.nearReady = 0;
    this.counterUntil = -1;
    this.fallen.clear();
  }

  /** True while the hero's next blow is a counter-attack. */
  get countering(): boolean {
    return this.ctx.clock.now < this.counterUntil;
  }

  /**
   * Runs one axe blow. `strike` receives the damage factor and returns how many
   * creatures were hit; what falls meanwhile is part of the blow.
   */
  axe(origin: THREE.Vector3, direction: THREE.Vector3, strike: (factor: number) => number): void {
    const counter = this.countering;
    const blow = { hits: 0, heavy: false, kill: false };
    this.blow = blow;
    blow.hits = strike(counter ? THRILL.counterDamage : 1);
    this.blow = null;
    if (blow.hits <= 0) return;
    if (counter) {
      this.counterUntil = -1;
      this.ctx.render.spawnParticles('sparks', this.at.copy(origin).addScaledVector(direction, 1.4), { count: 16, scale: 1.2 });
    }
    this.ctx.feel.hitStop(blowStop(blow.hits, blow.heavy, blow.kill, counter));
    this.ctx.render.addCameraShake(0.08 + (blow.heavy ? 0.08 : 0) + (blow.kill ? 0.14 : 0) + (counter ? 0.12 : 0));
  }

  /** An obstacle passed the hero by a hair. Emits the event at most once in a while. */
  brush(source: DamageSource, position: THREE.Vector3): void {
    if (!this.hooks.playing || this.ctx.clock.now < this.nearReady) return;
    this.nearReady = this.ctx.clock.now + THRILL.nearGap;
    this.ctx.events.emit('thrill:nearMiss', { source, position: position.clone() });
  }

  survived(): void {
    this.earn(THRILL.setPieceScore);
  }

  private earn(points: number): void {
    const { now } = this.ctx.clock;
    this.chain = now < this.chainUntil ? this.chain + 1 : 1;
    this.chainUntil = now + THRILL.chainSeconds;
    this.score += points * chainFactor(this.chain);
  }

  private onNearMiss(source: DamageSource, position?: THREE.Vector3): void {
    if (!this.hooks.playing) return;
    this.closeCalls++;
    if (isCreature(source)) {
      this.earn(THRILL.perfectScore);
      this.hooks.giveStamina(THRILL.perfectStamina);
      this.counterUntil = this.ctx.clock.now + THRILL.counterSeconds;
      this.ctx.feel.slowMo(0.32, 0.5);
      const p = this.ctx.player.position;
      this.ctx.render.spawnParticles('sparks', this.at.set(p.x, p.y + 1, p.z), { count: 10, scale: 0.8 });
    } else {
      this.earn(THRILL.nearScore);
      this.hooks.giveStamina(THRILL.nearStamina);
      this.ctx.render.addCameraShake(0.12);
      if (position) this.ctx.feel.slowMo(0.6, 0.22);
    }
  }

  private onDeath(kind: CreatureKind, position: THREE.Vector3): void {
    if (!this.hooks.playing) return;
    const { now } = this.ctx.clock;
    this.earn(0);
    const seen = this.fallen.get(kind);
    const count = seen && now - seen.at < THRILL.packMemory ? seen.count + 1 : 1;
    this.fallen.set(kind, { count, at: now });
    if (count < 2) return;
    for (const c of this.ctx.creatures.list()) {
      if (c.kind === kind && c.health > 0 && c.position.distanceTo(position) < 40) return;
    }
    // The last of the pack.
    this.fallen.delete(kind);
    this.ctx.feel.slowMo(0.28, 0.75);
  }

  /** Hands the renderer the state of the hero. Call every frame, also in a hit-stop. */
  show(playing: boolean): void {
    const { ctx, shown } = this;
    const v = ctx.vitals;
    const scale = ctx.feel.timeScale;
    for (const name of EFFECTS) {
      let target = 0;
      if (playing) {
        if (name === 'lowHealth') target = lowHealthAmount(v.health, v.maxHealth);
        else if (name === 'cold') target = coldAmount(v.warmth, v.maxWarmth);
        else if (name === 'danger') target = this.danger;
        // A hit-stop is not slow motion: keep what was there.
        else target = scale === 0 ? shown.slowMo : scale < 1 ? 1 - scale : 0;
      }
      const next = shown[name] + (target - shown[name]) * (name === 'slowMo' ? 0.3 : 0.12);
      shown[name] = next < 0.004 ? 0 : next;
      ctx.render.setScreenEffect?.(name, clamp(shown[name], 0, 1));
    }
  }
}
