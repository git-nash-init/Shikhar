/** The compact form of heroes, creatures and movers that travels many times a second. */
import { LIMITS, MAX_PLAYERS } from './config';
import { ATTACKS, CREATURES, CREATURE_STATES, MOVE_STATES, readAngle, readFrac, readX, readY, readZ, writeAngle, writeFrac, writeX, writeY, writeZ } from './protocol';
import type { CreatureSource, HeroSample, HeroView, Mover } from './types';
import { type Reader, WireError, type Writer } from './wire';

// ---------------------------------------------------------------- heroes: 17 bytes

export function emptyHero(): HeroSample {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, facing: 0, state: 'idle', stateSeq: 0, health: 1, warmth: 1, stamina: 1,
    down: false, invulnerable: false, lantern: false, grounded: true, carrying: false, busy: false,
  };
}

export function copyHero(to: HeroSample, from: HeroSample): void {
  to.x = from.x; to.y = from.y; to.z = from.z;
  to.vx = from.vx; to.vy = from.vy; to.vz = from.vz;
  to.facing = from.facing; to.state = from.state; to.stateSeq = from.stateSeq;
  to.health = from.health; to.warmth = from.warmth; to.stamina = from.stamina;
  to.down = from.down; to.invulnerable = from.invulnerable; to.lantern = from.lantern;
  to.grounded = from.grounded; to.carrying = from.carrying; to.busy = from.busy;
}

export function writeHero(w: Writer, h: HeroSample): void {
  writeX(w, h.x);
  writeY(w, h.y);
  writeZ(w, h.z);
  w.i8(h.vx * 8).i8(h.vy * 4).i8(h.vz * 8);
  writeAngle(w, h.facing);
  // The low bits of the sequence are enough to see that it moved on.
  w.u8(Math.max(0, MOVE_STATES.indexOf(h.state)) | ((h.stateSeq & 15) << 4));
  writeFrac(w, h.health);
  writeFrac(w, h.warmth);
  writeFrac(w, h.stamina);
  w.u8((h.down ? 1 : 0) | (h.invulnerable ? 2 : 0) | (h.lantern ? 4 : 0) | (h.grounded ? 8 : 0) | (h.carrying ? 16 : 0) | (h.busy ? 32 : 0));
}

export function readHero(r: Reader, out: HeroSample): void {
  out.x = readX(r);
  out.y = readY(r);
  out.z = readZ(r);
  out.vx = r.i8() / 8;
  out.vy = r.i8() / 4;
  out.vz = r.i8() / 8;
  out.facing = readAngle(r);
  const s = r.u8();
  if ((s & 15) >= MOVE_STATES.length) throw new WireError('bad move state');
  out.state = MOVE_STATES[s & 15];
  out.stateSeq = s >> 4;
  out.health = readFrac(r);
  out.warmth = readFrac(r);
  out.stamina = readFrac(r);
  const f = r.u8();
  if (f > 63) throw new WireError('bad hero flags');
  out.down = (f & 1) !== 0;
  out.invulnerable = (f & 2) !== 0;
  out.lantern = (f & 4) !== 0;
  out.grounded = (f & 8) !== 0;
  out.carrying = (f & 16) !== 0;
  out.busy = (f & 32) !== 0;
}

// ---------------------------------------------------------------- creatures

/** Which groups of fields a creature record carries. Position, heading and speed always travel. */
const IDENTITY = 1;
const STATE = 2;
const AIM = 4;
const HEALTH = 8;
const LIFT = 16;
const ALL = 31;

/** A creature as it travels, in quantised numbers so that "changed" means "would be sent differently". */
export interface CreatureRecord {
  id: number;
  mask: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  kind: number;
  boss: boolean;
  maxHealth: number;
  state: number;
  /** Milliseconds since the state began, at the time of the snapshot. */
  stateAge: number;
  stateSpan: number;
  attack: number;
  aimX: number;
  aimZ: number;
  health: number;
  alerted: boolean;
  enraged: boolean;
  phase: number;
  target: number;
  lift: number;
}

interface Tracked {
  /** Compared to notice a change; one number per group. */
  state: number;
  stateStart: number;
  aimX: number;
  aimZ: number;
  health: number;
  flags: number;
  lift: number;
  /** When each group last changed. */
  changed: Record<typeof STATE | typeof AIM | typeof HEALTH | typeof LIFT, number>;
  born: number;
  seen: number;
}

/** Everything about a creature is repeated once in this time, so a guest always catches up. */
const REFRESH_MS = 1_000;

/** Host side: remembers what changed when, and writes only that. */
export class CreatureEncoder {
  private readonly tracked = new Map<number, Tracked>();
  private readonly near: { c: CreatureSource; d: number }[] = [];
  private stamp = 0;

  clear(): void {
    this.tracked.clear();
  }

  /** Takes note of the current state. Call once per snapshot, before `write`. */
  observe(creatures: readonly CreatureSource[], heroes: readonly { x: number; z: number }[], now: number): void {
    this.near.length = 0;
    for (const c of creatures) {
      let d = Infinity;
      for (const h of heroes) d = Math.min(d, Math.hypot(c.position.x - h.x, c.position.z - h.z));
      if (d > LIMITS.interestMetres && !c.boss) continue;
      this.near.push({ c, d });
    }
    this.near.sort((a, b) => a.d - b.d);
    if (this.near.length > LIMITS.creatures) this.near.length = LIMITS.creatures;
    this.stamp++;
    for (const { c } of this.near) this.note(c, now);
    for (const [id, t] of this.tracked) if (t.seen !== this.stamp) this.tracked.delete(id);
  }

  private note(c: CreatureSource, now: number): void {
    const state = Math.max(0, CREATURE_STATES.indexOf(c.state)) | ((c.attack ? ATTACKS.indexOf(c.attack.id) + 1 : 0) << 8) | (Math.round(c.stateSpan * 50) << 16);
    const start = now - c.stateTime * 1000;
    const health = Math.round((c.health / Math.max(1, c.maxHealth)) * 255);
    const flags = (c.alerted ? 1 : 0) | (c.enraged ? 2 : 0) | (c.phase << 2) | ((c.target ?? 0) << 4);
    const aimX = Math.round(c.aimX * 20);
    const aimZ = Math.round(c.aimZ * 20);
    const lift = Math.round(c.lift * 20);
    let t = this.tracked.get(c.id);
    if (!t) {
      t = { state, stateStart: start, aimX, aimZ, health, flags, lift, changed: { [STATE]: now, [AIM]: now, [HEALTH]: now, [LIFT]: now }, born: now, seen: this.stamp };
      this.tracked.set(c.id, t);
      return;
    }
    t.seen = this.stamp;
    // The same state entered again (a second lunge) shows as a jump of its start.
    if (t.state !== state || Math.abs(t.stateStart - start) > 150) {
      t.changed[STATE] = now;
      t.state = state;
      t.stateStart = start;
    }
    if (c.attack && (t.aimX !== aimX || t.aimZ !== aimZ)) {
      t.changed[AIM] = now;
      t.aimX = aimX;
      t.aimZ = aimZ;
    }
    if (t.health !== health || t.flags !== flags) {
      t.changed[HEALTH] = now;
      t.health = health;
      t.flags = flags;
    }
    if (t.lift !== lift) {
      t.changed[LIFT] = now;
      t.lift = lift;
    }
  }

  /**
   * Writes the creatures. Groups that changed within `repeatMs` are included, so that a few
   * lost packets do no harm, and everything once per second. `intervalMs` is the time between
   * two snapshots of this kind.
   */
  write(w: Writer, now: number, repeatMs: number, intervalMs: number): void {
    w.u8(this.near.length);
    for (const { c } of this.near) {
      const t = this.tracked.get(c.id);
      if (!t) continue;
      let mask = 0;
      for (const group of [STATE, AIM, HEALTH, LIFT] as const) if (now - t.changed[group] <= repeatMs) mask |= group;
      const beat = (now + c.id * 137) % REFRESH_MS;
      if (now - t.born <= repeatMs || beat < intervalMs) mask = ALL;
      w.u16(c.id).u8(mask);
      writeX(w, c.position.x);
      writeZ(w, c.position.z);
      writeAngle(w, c.heading);
      w.u8(c.speed * 12);
      if (mask & IDENTITY) w.u8(CREATURES.indexOf(c.kind) | (c.boss ? 0x80 : 0)).u16(c.maxHealth);
      if (mask & STATE) {
        // Long-running states only need "a while ago".
        w.u8(Math.max(0, CREATURE_STATES.indexOf(c.state))).u16(c.stateTime * 1000).u16(c.stateSpan * 1000).u8(c.attack ? ATTACKS.indexOf(c.attack.id) + 1 : 0);
      }
      if (mask & AIM) {
        writeX(w, c.aimX);
        writeZ(w, c.aimZ);
      }
      if (mask & HEALTH) writeFrac(w, c.health / Math.max(1, c.maxHealth)), w.u8((c.alerted ? 1 : 0) | (c.enraged ? 2 : 0) | ((c.phase & 3) << 2) | (((c.target ?? 0) & 3) << 4));
      if (mask & LIFT) w.u8(c.lift * 20);
    }
  }
}

export function readCreatures(r: Reader): CreatureRecord[] {
  const n = r.index(LIMITS.creatures + 1);
  const out: CreatureRecord[] = [];
  for (let i = 0; i < n; i++) {
    const id = r.u16();
    const mask = r.u8();
    if (mask > ALL) throw new WireError('bad creature mask');
    const c: CreatureRecord = {
      id, mask, x: readX(r), z: readZ(r), heading: readAngle(r), speed: r.u8() / 12,
      kind: 0, boss: false, maxHealth: 0, state: 0, stateAge: 0, stateSpan: 0, attack: 0, aimX: 0, aimZ: 0, health: 0, alerted: false, enraged: false, phase: 0, target: 0, lift: 0,
    };
    if (mask & IDENTITY) {
      const k = r.u8();
      c.kind = k & 0x7f;
      if (c.kind >= CREATURES.length) throw new WireError('bad creature kind');
      c.boss = (k & 0x80) !== 0;
      c.maxHealth = r.u16();
    }
    if (mask & STATE) {
      c.state = r.index(CREATURE_STATES.length);
      c.stateAge = r.u16();
      c.stateSpan = r.u16();
      c.attack = r.index(ATTACKS.length + 1);
    }
    if (mask & AIM) {
      c.aimX = readX(r);
      c.aimZ = readZ(r);
    }
    if (mask & HEALTH) {
      c.health = readFrac(r);
      const f = r.index(64);
      c.alerted = (f & 1) !== 0;
      c.enraged = (f & 2) !== 0;
      c.phase = (f >> 2) & 3;
      c.target = f >> 4;
    }
    if (mask & LIFT) c.lift = r.u8() / 20;
    out.push(c);
  }
  return out;
}

export { AIM as AIM_GROUP, HEALTH as HEALTH_GROUP, IDENTITY as IDENTITY_GROUP, LIFT as LIFT_GROUP, STATE as STATE_GROUP };

// ---------------------------------------------------------------- movers

export function writeMovers(w: Writer, movers: readonly Mover[]): void {
  const n = Math.min(movers.length, LIMITS.movers);
  w.u8(n);
  for (let i = 0; i < n; i++) {
    const m = movers[i];
    w.u16(m.id).u8(m.kind);
    writeX(w, m.x);
    writeY(w, m.y);
    writeZ(w, m.z);
  }
}

export function readMovers(r: Reader): Mover[] {
  const n = r.index(LIMITS.movers + 1);
  const out: Mover[] = [];
  for (let i = 0; i < n; i++) out.push({ id: r.u16(), kind: r.u8(), x: readX(r), y: readY(r), z: readZ(r) });
  return out;
}

// ---------------------------------------------------------------- whole snapshot

export interface SnapshotHero {
  slot: number;
  /** How old the sample was when the host sent this. */
  age: number;
  revive: number;
  hero: HeroSample;
}

export interface Snapshot {
  time: number;
  heroes: SnapshotHero[];
  creatures: CreatureRecord[] | null;
  movers: Mover[];
}

const AGE_STEP = 8;

export function writeSnapshotHead(w: Writer, time: number, heroes: readonly { slot: number; age: number; revive: number; hero: HeroSample | HeroView }[]): void {
  w.u32(time).u8(heroes.length);
  for (const h of heroes) {
    w.u8(h.slot).u8(h.age / AGE_STEP);
    writeFrac(w, h.revive);
    writeHero(w, h.hero);
  }
}

export function readSnapshot(r: Reader): Snapshot {
  const time = r.u32();
  const n = r.index(MAX_PLAYERS + 1);
  const heroes: SnapshotHero[] = [];
  for (let i = 0; i < n; i++) {
    const slot = r.index(MAX_PLAYERS);
    const age = r.u8() * AGE_STEP;
    const revive = readFrac(r);
    const hero = emptyHero();
    readHero(r, hero);
    heroes.push({ slot, age, revive, hero });
  }
  const has = r.index(2) === 1;
  const creatures = has ? readCreatures(r) : null;
  const movers = has ? readMovers(r) : [];
  r.end();
  return { time, heroes, creatures, movers };
}
