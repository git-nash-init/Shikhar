/**
 * Smooth movement from occasional samples. Everything remote is drawn a little in the past,
 * between two samples that have both arrived; when the next one is late the motion carries on
 * for a moment and then stops rather than running away.
 */
import { copyHero, emptyHero, AIM_GROUP, HEALTH_GROUP, IDENTITY_GROUP, LIFT_GROUP, STATE_GROUP, type CreatureRecord } from './snapshot';
import { ATTACKS, CREATURES, CREATURE_STATES } from './protocol';
import type { CreatureView, HeroSample, Mover } from './types';

/** Longest guess beyond the newest sample. */
export const EXTRAPOLATE_MS = 250;
/** Further apart than this between two samples is a jump (a rescue, a rejoin), not a walk. */
const TELEPORT = 9;
const KEEP = 24;

export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** How far in the past to draw: enough to cover the usual lateness of samples, and no more. */
export class PlayoutDelay {
  /** Current delay in milliseconds. */
  value = 130;
  private readonly late: number[] = [];
  private lastArrival = -1;
  private readonly gaps: number[] = [];

  constructor(private readonly min = 60, private readonly max = 1_200) {}

  /** A sample taken at `time` arrived at `now`, both on the shared clock. */
  arrived(time: number, now: number): void {
    push(this.late, Math.max(0, now - time));
    if (this.lastArrival >= 0) push(this.gaps, Math.min(1_000, time - this.lastArrival));
    this.lastArrival = time;
  }

  update(dtMs: number): void {
    if (this.late.length < 4) return;
    const want = Math.min(this.max, Math.max(this.min, near(this.late, 0.9) + near(this.gaps, 0.5) + 15));
    // Slowly enough that nobody sees time stretch; faster when it has to grow.
    const step = dtMs * (want > this.value ? 0.25 : 0.06);
    this.value += Math.max(-step, Math.min(step, want - this.value));
  }

  reset(): void {
    this.late.length = this.gaps.length = 0;
    this.lastArrival = -1;
  }
}

function push(list: number[], value: number): void {
  list.push(value);
  if (list.length > 40) list.shift();
}

function near(list: readonly number[], part: number): number {
  if (list.length === 0) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];
}

/** Samples in order of time; old ones are reused. Returns the slot to fill, or null when it came too late. */
class Ring<T extends { time: number }> {
  readonly items: T[] = [];
  constructor(private readonly make: () => T) {}

  insert(time: number): T | null {
    const { items } = this;
    const newest = items[items.length - 1];
    if (newest && time <= newest.time) {
      // Reordered: only worth keeping if it is not a duplicate and not ancient.
      if (time <= items[0].time || items.some((s) => s.time === time)) return null;
    }
    const slot = items.length >= KEEP ? items.shift()! : this.make();
    slot.time = time;
    let i = items.length;
    while (i > 0 && items[i - 1].time > time) i--;
    items.splice(i, 0, slot);
    return slot;
  }

  /** Index of the last sample not after `time`, or -1. */
  before(time: number): number {
    let i = this.items.length - 1;
    while (i >= 0 && this.items[i].time > time) i--;
    return i;
  }
}

interface TimedHero {
  time: number;
  hero: HeroSample;
}

export class HeroBuffer {
  private readonly ring = new Ring<TimedHero>(() => ({ time: 0, hero: emptyHero() }));

  get newest(): TimedHero | null {
    return this.ring.items[this.ring.items.length - 1] ?? null;
  }

  add(time: number, hero: HeroSample): void {
    const slot = this.ring.insert(time);
    if (slot) copyHero(slot.hero, hero);
  }

  clear(): void {
    this.ring.items.length = 0;
  }

  /** Writes the hero as it was at `time` into `out`. False when nothing is known yet. */
  sample(time: number, out: HeroSample): boolean {
    const { items } = this.ring;
    if (items.length === 0) return false;
    const i = this.ring.before(time);
    if (i < 0) {
      copyHero(out, items[0].hero);
      return true;
    }
    const a = items[i];
    copyHero(out, a.hero);
    const b = items[i + 1];
    if (!b) {
      if (a.hero.down) return true;
      const ahead = Math.min(EXTRAPOLATE_MS, time - a.time) / 1000;
      out.x += a.hero.vx * ahead;
      out.z += a.hero.vz * ahead;
      // Never guess a fall: the ground is not known here.
      if (a.hero.grounded) out.y += a.hero.vy * ahead;
      return true;
    }
    const span = b.time - a.time;
    const t = (time - a.time) / span;
    if (Math.hypot(b.hero.x - a.hero.x, b.hero.z - a.hero.z) > Math.max(TELEPORT, (span / 1000) * 14)) return true;
    // A curve through both points that also respects both speeds.
    const s = span / 1000;
    out.x = hermite(a.hero.x, a.hero.vx * s, b.hero.x, b.hero.vx * s, t);
    out.y = a.hero.y + (b.hero.y - a.hero.y) * t;
    out.z = hermite(a.hero.z, a.hero.vz * s, b.hero.z, b.hero.vz * s, t);
    out.vx = a.hero.vx + (b.hero.vx - a.hero.vx) * t;
    out.vy = a.hero.vy + (b.hero.vy - a.hero.vy) * t;
    out.vz = a.hero.vz + (b.hero.vz - a.hero.vz) * t;
    out.facing = lerpAngle(a.hero.facing, b.hero.facing, t);
    out.health = a.hero.health + (b.hero.health - a.hero.health) * t;
    out.warmth = a.hero.warmth + (b.hero.warmth - a.hero.warmth) * t;
    out.stamina = a.hero.stamina + (b.hero.stamina - a.hero.stamina) * t;
    return true;
  }
}

function hermite(p0: number, v0: number, p1: number, v1: number, t: number): number {
  // Speeds that do not fit the distance (a sudden stop) would make the curve overshoot.
  const d = p1 - p0;
  const limit = Math.abs(d) * 3;
  const a = Math.max(-limit, Math.min(limit, v0));
  const b = Math.max(-limit, Math.min(limit, v1));
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * a + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * b;
}

// ---------------------------------------------------------------- creatures

interface TimedCreature {
  time: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  lift: number;
  /** Moment the state began, on the shared clock. */
  since: number;
  state: number;
  span: number;
  attack: number;
  aimX: number;
  aimZ: number;
  health: number;
  alerted: boolean;
  enraged: boolean;
  phase: number;
  target: number;
}

const newTimed = (): TimedCreature => ({
  time: 0, x: 0, z: 0, heading: 0, speed: 0, lift: 0, since: 0, state: 2, span: 0, attack: 0, aimX: 0, aimZ: 0, health: 1, alerted: false, enraged: false, phase: 0, target: 0,
});

/** Not mentioned for this long: out of everyone's sight, so it is not drawn any more. */
const FORGET_MS = 2_500;

class CreatureTrack {
  readonly ring = new Ring<TimedCreature>(newTimed);
  /** Kind and size must be known before it can be drawn. */
  known = false;
  lastSeen = 0;
  readonly view: CreatureView = {
    id: 0, kind: 'wolf', boss: false, x: 0, z: 0, heading: 0, speed: 0, lift: 0, state: 'idle', stateTime: 0, stateSpan: 0, attack: null, aimX: 0, aimZ: 0,
    health: 1, maxHealth: 1, alerted: false, enraged: false, phase: 0, target: 0,
  };
}

export class CreatureField {
  readonly views: CreatureView[] = [];
  private readonly tracks = new Map<number, CreatureTrack>();
  /** Died or removed: a late snapshot must not bring them back. */
  private readonly gone = new Map<number, number>();

  clear(): void {
    this.tracks.clear();
    this.gone.clear();
    this.views.length = 0;
  }

  private track(id: number): CreatureTrack {
    let t = this.tracks.get(id);
    if (!t) {
      t = new CreatureTrack();
      t.view.id = id;
      this.tracks.set(id, t);
    }
    return t;
  }

  /** From the reliable 'creatureSpawned', so that it is known before the first snapshot. */
  introduce(id: number, kind: CreatureView['kind'], boss: boolean, maxHealth: number): void {
    if (this.gone.has(id)) return;
    const t = this.track(id);
    t.known = true;
    t.view.kind = kind;
    t.view.boss = boss;
    t.view.maxHealth = maxHealth;
  }

  remove(id: number, now: number): void {
    this.tracks.delete(id);
    this.gone.set(id, now);
  }

  /** The last known place of a creature, for effects of an event about it. */
  find(id: number): CreatureView | null {
    const t = this.tracks.get(id);
    return t?.known ? t.view : null;
  }

  apply(time: number, records: readonly CreatureRecord[]): void {
    for (const c of records) {
      if (this.gone.has(c.id)) continue;
      const t = this.track(c.id);
      if (c.mask & IDENTITY_GROUP) this.introduce(c.id, CREATURES[c.kind], c.boss, c.maxHealth);
      const before = t.ring.items[t.ring.items.length - 1];
      const slot = t.ring.insert(time);
      t.lastSeen = Math.max(t.lastSeen, time);
      if (!slot) continue;
      slot.x = c.x;
      slot.z = c.z;
      slot.heading = c.heading;
      slot.speed = c.speed;
      // What was not sent has not changed.
      if (c.mask & STATE_GROUP) {
        slot.state = c.state;
        slot.since = time - c.stateAge;
        slot.span = c.stateSpan;
        slot.attack = c.attack;
      } else if (before) {
        slot.state = before.state;
        slot.since = before.since;
        slot.span = before.span;
        slot.attack = before.attack;
      }
      if (c.mask & AIM_GROUP) {
        slot.aimX = c.aimX;
        slot.aimZ = c.aimZ;
      } else if (before) {
        slot.aimX = before.aimX;
        slot.aimZ = before.aimZ;
      }
      if (c.mask & HEALTH_GROUP) {
        slot.health = c.health;
        slot.alerted = c.alerted;
        slot.enraged = c.enraged;
        slot.phase = c.phase;
        slot.target = c.target;
      } else if (before) {
        slot.health = before.health;
        slot.alerted = before.alerted;
        slot.enraged = before.enraged;
        slot.phase = before.phase;
        slot.target = before.target;
      }
      slot.lift = c.mask & LIFT_GROUP ? c.lift : (before?.lift ?? 0);
    }
  }

  /** Works out `views` for the given moment. */
  update(time: number): void {
    this.views.length = 0;
    for (const [id, t] of this.tracks) {
      if (time - t.lastSeen > FORGET_MS && t.lastSeen > 0) {
        this.tracks.delete(id);
        continue;
      }
      const { items } = t.ring;
      if (!t.known || items.length === 0) continue;
      const i = Math.max(0, t.ring.before(time));
      const a = items[i];
      const b = items[i + 1];
      const v = t.view;
      v.x = a.x;
      v.z = a.z;
      v.heading = a.heading;
      v.speed = a.speed;
      v.lift = a.lift;
      if (b && time > a.time) {
        const k = (time - a.time) / (b.time - a.time);
        if (Math.hypot(b.x - a.x, b.z - a.z) < TELEPORT) {
          v.x += (b.x - a.x) * k;
          v.z += (b.z - a.z) * k;
          v.lift += (b.lift - a.lift) * k;
        }
        v.heading = lerpAngle(a.heading, b.heading, k);
        v.speed += (b.speed - a.speed) * k;
      } else if (!b && time > a.time) {
        const ahead = (Math.min(EXTRAPOLATE_MS, time - a.time) / 1000) * a.speed;
        v.x += Math.sin(a.heading) * ahead;
        v.z += Math.cos(a.heading) * ahead;
      }
      v.state = CREATURE_STATES[a.state];
      v.stateTime = Math.max(0, time - a.since) / 1000;
      v.stateSpan = a.span / 1000;
      v.attack = a.attack > 0 ? ATTACKS[a.attack - 1] : null;
      v.aimX = a.aimX;
      v.aimZ = a.aimZ;
      v.health = a.health * v.maxHealth;
      v.alerted = a.alerted;
      v.enraged = a.enraged;
      v.phase = a.phase;
      v.target = a.target;
      this.views.push(v);
    }
    for (const [id, at] of this.gone) if (time - at > 20_000) this.gone.delete(id);
  }
}

// ---------------------------------------------------------------- movers

export class MoverField {
  readonly views: Mover[] = [];
  private from: { time: number; list: readonly Mover[] } = { time: -1, list: [] };
  private readonly ring: { time: number; list: readonly Mover[] }[] = [];

  apply(time: number, list: readonly Mover[]): void {
    const newest = this.ring[this.ring.length - 1];
    if (newest && time <= newest.time) return;
    this.ring.push({ time, list });
    if (this.ring.length > KEEP) this.ring.shift();
  }

  update(time: number): void {
    this.views.length = 0;
    while (this.ring.length > 0 && this.ring[0].time <= time) this.from = this.ring.shift()!;
    const next = this.ring[0];
    // Silence is not a reason to leave rocks hanging in the air.
    if (this.from.time < 0 || (!next && time - this.from.time > 600)) return;
    for (const m of this.from.list) {
      const to = next?.list.find((n) => n.id === m.id);
      const k = next ? (time - this.from.time) / (next.time - this.from.time) : 0;
      this.views.push(to ? { ...m, x: m.x + (to.x - m.x) * k, y: m.y + (to.y - m.y) * k, z: m.z + (to.z - m.z) * k } : m);
    }
  }

  clear(): void {
    this.ring.length = this.views.length = 0;
    this.from = { time: -1, list: [] };
  }
}
