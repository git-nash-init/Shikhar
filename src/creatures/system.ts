/**
 * Creature behaviour: a state machine per creature, attacks, damage and flares.
 * No rendering and no browser APIs, so everything here runs in unit tests.
 */
import type * as THREE from 'three';
import type { CreatureKind, ParticleKind } from '../core/types';
import { Creature } from './creature';
import { INTRO_SECONDS, OPENING_BONUS, PHASE_HASTE, PHASE_OPENER, TURNING_ARMOUR, bossPhase, chooseBossAttack } from './boss';
import { BRACE_SPEED, HERO_RADIUS, inArc, inRing, isPerfectDodge, windupTime, wrapAngle, type AttackDef } from './kinds';

/** Someone the creatures may go for. Alone there is only the player's own hero. */
export interface HeroTarget {
  readonly slot: number;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly sprinting: boolean;
  readonly down: boolean;
  /** Radius of their light; 0 when it is off. */
  readonly light: number;
}

/** Everything the behaviour needs from the rest of the game. */
export interface CreatureHost {
  readonly now: number;
  readonly seed: number;
  readonly heroPosition: THREE.Vector3;
  readonly heroVelocity: THREE.Vector3;
  readonly heroSprinting: boolean;
  readonly heroInvulnerable: boolean;
  readonly heroDown: boolean;
  readonly minZ: number;
  readonly maxZ: number;
  readonly halfWidth: number;
  heightAt(x: number, z: number): number;
  waterDepthAt(x: number, z: number): number;
  pathCenterX(z: number): number;
  resolveCollision(position: THREE.Vector3, radius: number): boolean;
  damage(amount: number, kind: CreatureKind, from: THREE.Vector3): void;
  impulse(x: number, y: number, z: number): void;
  emit(type: 'spawned' | 'alert' | 'attack' | 'hit' | 'died', creature: Creature, damage: number, by?: number): void;
  particles(kind: ParticleKind, x: number, y: number, z: number, count: number, scale: number): void;
  shake(amount: number, x: number, z: number): void;
  /** A bridge deck (with a little of both banks). Creatures never fight on one. */
  onBridge?(x: number, z: number): boolean;
  /** The hero slipped this creature's blow at the last moment. */
  perfectDodge?(creature: Creature): void;
  /** The boss is met for the first time, or falls. */
  bossMoment?(kind: 'bossIntro' | 'bossDown', creature: Creature, seconds: number): void;

  // Playing together. All of it may be left out.
  /** The seat of the own hero, whom `heroPosition` and the rest are about. */
  readonly slot?: number;
  /** The other heroes on the mountain. */
  readonly others?: readonly HeroTarget[];
  /** In a shared run a number is never used twice, or guests would take one creature for another. */
  readonly keepIds?: boolean;
  healthScale?(boss: boolean): number;
  /** A blow lands now: every other game checks it against its own hero. */
  struck?(creature: Creature, attack: AttackDef): void;
  threw?(boulder: Boulder, creature: Creature): void;
  /** Taken off the mountain without a death. */
  gone?(creature: Creature): void;
}

export interface Boulder {
  active: boolean;
  t: number;
  span: number;
  owner: Creature | null;
  x: number;
  y: number;
  z: number;
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
}

/** Beyond this distance creatures think and steer ten times a second instead of every frame... */
export const THINK_FAR = 25;
export const THINK_STEP = 0.1;
/** ...and beyond this one they stand still in time, unless something is already under way. */
export const ASLEEP = 60;
const REMOVE_BEHIND = 120;
const MAX_WADE = 0.8;
/** Longest walk along an obstacle before trying the other way, in seconds. */
const DETOUR_LIMIT = 6;
/** The part of a wind-up during which the creature still corrects its aim. */
const AIM_UNTIL = 0.72;
/** Hero feet this far above the ground clear a ground shockwave. */
const JUMP_CLEARS = 0.7;
/** While the hero crosses a bridge, creatures keep this far from them. */
const BRIDGE_ROOM = 9;
/** A herd driven along the trail runs this much faster than a lone frightened yak. */
const DRIVEN = 1.55;
/** Metres a second away from a creature that count as running from it. */
const RUNS_AWAY = 3.5;
/** Speed of a wolf or leopard gathering itself to leap at someone who runs: between the hero's run and sprint. */
const PACE_KEPT = 7;
/** A creature that has picked a hero stays with them for this long, unless someone else strikes it. */
export const TARGET_SECONDS = 4;
/** Pause between the blocks of a volley. */
const VOLLEY_GAP = 0.45;

export class CreatureSystem {
  /** Living creatures; the same array every call. */
  readonly live: Creature[] = [];
  /** Playing their death animation; no longer part of the game. */
  readonly dying: Creature[] = [];
  readonly boulders: Boulder[] = [];
  lanternOn = false;
  lanternRadius = 0;

  private nextId = 1;
  /** Per kind, and per seat of the hero it was against. */
  private readonly lastAttackStart = new Map<CreatureKind, number[]>();
  /** Per seat: the wolf that currently has the pack's permission to dart in, and until when. */
  private readonly wolfTurn: number[] = [];
  private readonly wolfTurnUntil: number[] = [];
  /** When the hero last began a dodge. */
  private dodgedAt = -99;
  /** The boss has been introduced; everything stands still until `truceUntil`. */
  private introduced = false;
  private truceUntil = -99;
  private readonly onBridge: boolean[] = [];
  /** The own hero, and everyone: the same list every frame. */
  private readonly own: HeroTarget;
  private readonly heroes: HeroTarget[] = [];
  /** The one that the creature whose turn it is goes for. */
  private hero: HeroTarget;
  /** Filled in anew for every choice, so that choosing allocates nothing. */
  private readonly choice = { phase: 0 as 0 | 1 | 2, distance: 0, facing: 0, specialReady: false, closing: 0, previous: '', roll: 0 };

  constructor(private host: CreatureHost) {
    for (let i = 0; i < 3; i++) {
      this.boulders.push({ active: false, t: 0, span: 1, owner: null, x: 0, y: 0, z: 0, fromX: 0, fromY: 0, fromZ: 0, toX: 0, toY: 0, toZ: 0 });
    }
    const light = () => (this.lanternOn ? this.lanternRadius : 0);
    this.own = this.hero = {
      get slot() {
        return host.slot ?? 0;
      },
      get position() {
        return host.heroPosition;
      },
      get velocity() {
        return host.heroVelocity;
      },
      get sprinting() {
        return host.heroSprinting;
      },
      get down() {
        return host.heroDown;
      },
      get light() {
        return light();
      },
    };
    this.heroes.push(this.own);
  }

  /** Everyone on the mountain, the own hero first. */
  private gather(): void {
    const { heroes } = this;
    const { others } = this.host;
    heroes.length = 1;
    if (others) for (let i = 0; i < others.length; i++) heroes.push(others[i]);
    for (let i = 0; i < heroes.length; i++) this.onBridge[heroes[i].slot] = this.host.onBridge?.(heroes[i].position.x, heroes[i].position.z) ?? false;
  }

  /** The hero with this seat, or the own one. */
  private heroOf(slot: number): HeroTarget {
    for (let i = 1; i < this.heroes.length; i++) if (this.heroes[i].slot === slot) return this.heroes[i];
    return this.own;
  }

  /** Whom it goes for: the nearest who stands, kept for a while and never changed in the middle of a blow. */
  private choose(c: Creature): HeroTarget {
    const { heroes } = this;
    if (heroes.length === 1) {
      c.target = this.own.slot;
      return this.own;
    }
    let current: HeroTarget | null = null;
    let best: HeroTarget | null = null;
    let near = Infinity;
    let fallen: HeroTarget = this.own;
    let nearFallen = Infinity;
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i];
      const d = Math.hypot(h.position.x - c.position.x, h.position.z - c.position.z);
      if (h.down) {
        if (d < nearFallen) {
          nearFallen = d;
          fallen = h;
        }
        continue;
      }
      if (h.slot === c.target) current = h;
      if (d < near) {
        near = d;
        best = h;
      }
    }
    if (!best) return fallen;
    if (current && (c.busy || this.host.now < c.targetUntil)) return current;
    if (best !== current) this.turnTo(c, best.slot);
    c.targetUntil = this.host.now + TARGET_SECONDS;
    return best;
  }

  private turnTo(c: Creature, slot: number): void {
    if (this.wolfTurn[c.target] === c.id) this.wolfTurn[c.target] = 0;
    c.target = slot;
    c.targetUntil = this.host.now + TARGET_SECONDS;
  }

  spawn(kind: CreatureKind, at: THREE.Vector3, difficulty: number, boss: boolean): Creature {
    const c = new Creature(this.nextId++, kind, at, this.host.seed, difficulty, boss, this.host.healthScale?.(boss));
    c.position.y = this.groundAt(c, at.x, at.z);
    c.home.copy(c.position);
    if (boss || kind === 'guardian') {
      // Sentinels and the pass guardian look down the trail towards the arriving hero.
      c.heading = Math.atan2(this.host.pathCenterX(at.z - 14) - at.x, -14);
    }
    this.live.push(c);
    this.host.emit('spawned', c, 0);
    return c;
  }

  clear(): void {
    for (const c of this.live) {
      c.removed = true;
      this.host.gone?.(c);
    }
    for (const c of this.dying) c.removed = true;
    this.live.length = 0;
    this.dying.length = 0;
    for (const b of this.boulders) b.active = false;
    if (!this.host.keepIds) this.nextId = 1;
    this.lastAttackStart.clear();
    this.wolfTurn.length = 0;
    this.lanternOn = false;
    this.lanternRadius = 0;
    this.introduced = false;
    this.truceUntil = -99;
    this.dodgedAt = -99;
  }

  /** The hero started a dodge right now. */
  heroDodged(): void {
    this.dodgedAt = this.host.now;
  }

  /** Everything is held still for the boss's introduction. */
  get truce(): boolean {
    return this.host.now < this.truceUntil;
  }

  setLantern(on: boolean, radius: number): void {
    this.lanternOn = on && radius > 0;
    this.lanternRadius = radius;
  }

  // ------------------------------------------------------------ hero acts on creatures

  damageInArc(origin: THREE.Vector3, direction: THREE.Vector3, range: number, arc: number, damage: number): number {
    return this.inReach(origin, direction, range, arc, (c, dx, dz) => this.hurt(c, damage, dx, dz, this.own.slot));
  }

  /** A teammate's blow, as their game reported it. */
  strikeIds(ids: readonly number[], damage: number, dx: number, dz: number, by: number): void {
    for (const id of ids) {
      const c = this.live.find((other) => other.id === id);
      if (c) this.hurt(c, damage, dx, dz, by);
    }
  }

  /** Calls `touch` for each creature the axe reaches and says how many there were. */
  inReach(origin: THREE.Vector3, direction: THREE.Vector3, range: number, arc: number, touch: (c: Creature, dx: number, dz: number) => void): number {
    let dx = direction.x;
    let dz = direction.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) {
      dx = 0;
      dz = 1;
    } else {
      dx /= length;
      dz /= length;
    }
    let hits = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const c = this.live[i];
      if (Math.abs(c.position.y + c.lift - origin.y) > 3) continue;
      if (!inArc(origin.x, origin.z, dx, dz, range, arc, c.position.x, c.position.z, c.def.radius)) continue;
      hits++;
      touch(c, dx, dz);
    }
    return hits;
  }

  /** What a hit looks like, on every machine. */
  showHit(c: Creature, dx: number, dz: number): void {
    const p = c.position;
    c.flash = 1;
    const y = p.y + c.lift + c.def.height * 0.55;
    if (c.kind === 'guardian') this.host.particles('rockDebris', p.x - dx * 0.5, y, p.z - dz * 0.5, 8, 0.7);
    else if (c.kind === 'crawler') this.host.particles('iceShards', p.x, y, p.z, 8, 0.6);
    else if (c.kind === 'wraith') this.host.particles('wraithMist', p.x, y, p.z, 8, 0.9);
    this.host.particles('hit', p.x - dx * c.def.radius * 0.6, y, p.z - dz * c.def.radius * 0.6, 8, 1);
  }

  private hurt(c: Creature, damage: number, dx: number, dz: number, by: number): void {
    const p = c.position;
    // Whoever strikes it has its attention, but it finishes the blow it has begun.
    if (this.heroes.length > 1 && by !== c.target && !c.busy && !this.heroOf(by).down) this.turnTo(c, by);
    this.hero = this.heroOf(c.target);
    const dormant = c.state === 'dormant' || c.state === 'waking';
    // Solid stone shrugs off most of a blow until it moves.
    const opening = c.boss && (c.state === 'recover' || c.state === 'stagger');
    const amount = dormant ? damage * 0.5 : opening ? damage * OPENING_BONUS : c.boss && c.phase > 0 && c.state === 'alert' ? damage * TURNING_ARMOUR : damage;
    c.health = Math.max(0, c.health - amount);
    this.showHit(c, dx, dz);
    this.host.emit('hit', c, amount, by);
    if (c.health <= 0) {
      this.kill(c, by);
      return;
    }
    if (dormant) {
      this.wake(c);
      return;
    }
    if (c.kind === 'yak' && c.state !== 'stampede' && c.state !== 'windup') {
      this.spook(c, c.position.x - dx, c.position.z - dz, 0);
      return;
    }
    this.notice(c);
    if (c.kind === 'bear' && !c.busy && c.state !== 'chase' && c.state !== 'recover') {
      // Striking a bear ends any chance of it letting the hero pass.
      c.alerted = true;
      c.setState('chase');
    }
    if (c.boss) {
      const phase = bossPhase(c.health, c.maxHealth);
      if (phase > c.phase && c.state !== 'travel') {
        // The fight turns: it beats its chest and bellows, and the hero gets a breath.
        c.phase = phase;
        c.enraged = true;
        c.attack = null;
        c.lift = 0;
        c.special = 0.6;
        c.poiseLost = 0;
        c.opener = PHASE_OPENER[phase];
        c.setState('alert', 1.4);
        this.puff(c, p.x, p.z, 20, 1.6);
        this.host.shake(0.5, p.x, p.z);
        return;
      }
    }
    const push = c.def.poise > 0 ? 0.8 : c.kind === 'crawler' ? 5 : 3.2;
    c.pushX += dx * push;
    c.pushZ += dz * push;
    // Nothing shakes the boss out of its bellow at a turn of the fight.
    const turning = c.boss && c.opener !== '' && c.state === 'alert';
    if (!turning) c.poiseLost += amount;
    if (!turning && c.staggerGuard <= 0 && c.poiseLost >= c.def.poise && c.state !== 'travel') {
      c.poiseLost = 0;
      c.staggerGuard = c.def.staggerTime + (c.boss ? 6 : c.def.poise > 0 ? 3 : 0.7);
      c.attack = null;
      c.cooldown = Math.max(c.cooldown, 0.5);
      c.setState('stagger', c.def.staggerTime);
    }
  }

  /** On guests the host's word that it is dead leads here. */
  kill(c: Creature, by?: number): void {
    const p = c.position;
    c.alerted = false;
    c.attack = null;
    c.wantSpeed = 0;
    c.setState('dead', c.def.deathTime);
    const index = this.live.indexOf(c);
    if (index >= 0) this.live.splice(index, 1);
    this.dying.push(c);
    const y = p.y + c.def.height * 0.4;
    if (c.kind === 'wraith') this.host.particles('wraithMist', p.x, y, p.z, 26, 1.6);
    else if (c.kind === 'guardian') {
      this.host.particles('rockDebris', p.x, y, p.z, 26, 1.4);
      this.host.particles('dust', p.x, p.y + 0.3, p.z, 14, 1.5);
    } else if (c.kind === 'crawler') this.host.particles('iceShards', p.x, y, p.z, 18, 1);
    if (this.wolfTurn[c.target] === c.id) this.wolfTurn[c.target] = 0;
    if (c.boss) {
      for (const b of this.boulders) b.active = false;
      this.puff(c, p.x, p.z, 26, 1.8);
      this.host.shake(0.8, p.x, p.z);
      this.host.bossMoment?.('bossDown', c, 2.6);
    }
    this.host.emit('died', c, 0, by);
  }

  scare(position: THREE.Vector3, radius: number, seconds: number): void {
    const now = this.host.now;
    for (const c of this.live) {
      const d = Math.hypot(c.position.x - position.x, c.position.z - position.z);
      if (d > radius || c.kind === 'guardian') continue;
      this.hero = this.heroOf(c.target);
      if (c.boss) {
        c.attack = null;
        c.cooldown = Math.max(c.cooldown, 0.8);
        c.setState('stagger', 0.55);
        continue;
      }
      if (c.kind === 'yak') {
        for (const other of this.live) if (other.kind === 'yak') other.boltFor = seconds;
        this.spook(c, position.x, position.z, 0);
        continue;
      }
      c.attack = null;
      c.lift = 0;
      c.scaredUntil = Math.max(c.scaredUntil, now + seconds);
      c.scareX = position.x;
      c.scareZ = position.z;
      c.alerted = false;
      c.setState('flee');
    }
  }

  relicTaken(position: THREE.Vector3): void {
    for (const c of this.live) {
      if (c.state === 'dormant' && Math.hypot(c.position.x - position.x, c.position.z - position.z) <= 20) this.wake(c);
    }
  }

  private wake(c: Creature): void {
    if (c.state !== 'dormant') return;
    c.setState('waking', 1.5);
    this.host.particles('dust', c.position.x, c.position.y + 1.2, c.position.z, 14, 1.2);
    this.host.particles('rockDebris', c.position.x, c.position.y + 1.6, c.position.z, 8, 0.6);
    this.host.shake(0.2, c.position.x, c.position.z);
    this.notice(c);
  }

  /** Startles a yak; the panic reaches its neighbours a moment later. */
  private spook(c: Creature, fromX: number, fromZ: number, delay: number, direction = 0): void {
    if (c.state === 'stampede' || c.state === 'windup' || c.delay > 0) return;
    if (direction === 0) {
      // Along the trail, more often than not past the hero: that is what makes it dangerous.
      const past = this.hero.position.z >= c.position.z ? 1 : -1;
      const away = c.position.z >= fromZ ? 1 : -1;
      direction = c.rng.chance(0.6) ? past : away;
    }
    c.side = direction;
    if (delay > 0) {
      c.delay = delay;
      return;
    }
    this.startle(c);
    for (const other of this.live) {
      if (other === c || other.kind !== 'yak') continue;
      const d = Math.hypot(other.position.x - c.position.x, other.position.z - c.position.z);
      if (d <= 15) this.spook(other, fromX, fromZ, 0.12 + d * 0.03, direction);
    }
  }

  private startle(c: Creature): void {
    c.delay = 0;
    c.special = 0;
    this.notice(c);
    this.beginAttack(c, c.def.attacks.stampede);
    c.aimX = c.side;
  }

  // ------------------------------------------------------------ per frame

  update(dt: number): void {
    const { host, own } = this;
    this.gather();
    let rear = own.position.z;
    for (let i = 1; i < this.heroes.length; i++) rear = Math.min(rear, this.heroes[i].position.z);
    for (let i = this.live.length - 1; i >= 0; i--) {
      const c = this.live[i];
      this.hero = this.choose(c);
      const hero = this.hero.position;
      const dx = hero.x - c.position.x;
      const dz = hero.z - c.position.z;
      const d = Math.hypot(dx, dz);
      c.distance = d;
      c.viewDistance = this.hero === own ? d : Math.hypot(own.position.x - c.position.x, own.position.z - c.position.z);
      if (d > 1e-4) {
        c.toHeroX = dx / d;
        c.toHeroZ = dz / d;
      }
      if (c.position.z < rear - REMOVE_BEHIND && !c.hold) {
        c.removed = true;
        this.live.splice(i, 1);
        host.gone?.(c);
        continue;
      }
      let step = dt;
      if (d > THINK_FAR && !c.hold) {
        if (d > ASLEEP && !this.underWay(c)) continue;
        // Blows are timed to the frame, wherever they are struck.
        if (!c.attack) {
          c.lodTime += dt;
          // A hair early rather than a frame late when the steps add up to it exactly.
          if (c.lodTime < THINK_STEP - 1e-6) continue;
          step = c.lodTime;
        }
      }
      c.lodTime = 0;
      c.flash = Math.max(0, c.flash - step * 5);
      if (c.hold) {
        c.age += step;
        continue;
      }
      this.step(c, step);
    }
    this.separate(dt);
    this.fade(dt);
  }

  /** What goes on without any decision: deaths play out and thrown blocks fly. The same on every machine. */
  fade(dt: number): void {
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const c = this.dying[i];
      c.stateTime += dt;
      c.flash = Math.max(0, c.flash - dt * 5);
      c.lift = Math.max(0, c.lift - dt * 6);
      if (c.stateTime >= c.stateSpan) {
        c.removed = true;
        this.dying.splice(i, 1);
      }
    }
    this.updateBoulders(dt);
  }

  /** Things that go on out of sight: a herd on the run, a fright, a creature that is after the hero. */
  private underWay(c: Creature): boolean {
    return c.alerted || c.attack !== null || c.delay > 0 || c.state === 'stampede' || c.state === 'flee' || c.state === 'waking' || c.state === 'stagger';
  }

  private step(c: Creature, dt: number): void {
    c.age += dt;
    c.stateTime += dt;
    c.cooldown = Math.max(0, c.cooldown - dt);
    c.special = Math.max(0, c.special - dt);
    c.staggerGuard = Math.max(0, c.staggerGuard - dt);
    c.poiseLost = Math.max(0, c.poiseLost - dt * c.def.poise * 0.12);
    c.timer -= dt;
    c.wantSpeed = 0;
    c.faceHero = false;

    if (c.delay > 0) {
      c.delay -= dt;
      if (c.delay <= 0) this.startle(c);
    }

    if (this.hero.down) this.backOff(c);
    else if (this.truce && !(c.boss && c.state === 'alert')) this.standStill(c);
    else if (c.state === 'flee') this.flee(c);
    else if (!this.combat(c, dt)) this.think(c, dt);
    this.move(c, dt);
  }

  /** The hero is down: stop everything, step away and wait, so a revive is a fair start. */
  private backOff(c: Creature): void {
    if (c.state === 'dormant') return;
    c.alerted = false;
    c.lift = 0;
    if (c.attack || c.busy || c.state === 'recover') c.attack = null;
    c.cooldown = Math.max(c.cooldown, 1.5);
    if (c.distance < 11 && c.kind !== 'yak') {
      if (c.state !== 'retreat') c.setState('retreat');
      this.go(c, -c.toHeroX, -c.toHeroZ, c.def.walk * 1.5);
    } else if (c.state !== 'idle') c.setState('idle');
  }

  /** The boss is being introduced: nothing else may use the moment. */
  private standStill(c: Creature): void {
    if (c.state === 'dormant' || c.state === 'waking') return;
    c.attack = null;
    c.lift = 0;
    c.cooldown = Math.max(c.cooldown, 0.8);
    c.faceHero = c.alerted;
    if (c.state !== 'idle') c.setState('idle');
  }

  /** The hero is on a bridge: nobody follows, strikes across or waits right at its end. */
  private waitForBridge(c: Creature): boolean {
    if (!this.onBridge[this.hero.slot] || c.busy || !c.alerted || c.kind === 'yak' || c.kind === 'guardian') return false;
    if (c.state === 'idle' || c.state === 'patrol' || c.state === 'flee') return false;
    c.cooldown = Math.max(c.cooldown, 0.5);
    c.faceHero = true;
    if (c.distance < BRIDGE_ROOM) this.go(c, -c.toHeroX, -c.toHeroZ, c.def.run * 0.5);
    return true;
  }

  private flee(c: Creature): void {
    if (this.host.now >= c.scaredUntil) {
      c.cooldown = Math.max(c.cooldown, 1.5);
      c.noticed = true;
      c.setState('alert', 1.2);
      return;
    }
    const ax = c.position.x - c.scareX;
    const az = c.position.z - c.scareZ;
    const d = Math.hypot(ax, az) || 1;
    if (d < 34) this.go(c, ax / d, az / d, c.def.run);
  }

  // ------------------------------------------------------------ attacks

  /** Limits how many of a kind strike together so the hero is not buried. */
  private mayAttack(c: Creature): boolean {
    const { slot } = this.hero;
    if (c.cooldown > 0 || this.hero.down || this.onBridge[slot]) return false;
    const last = this.lastAttackStart.get(c.kind)?.[slot];
    if (last !== undefined && this.host.now - last < c.def.attackGap) return false;
    let busy = 0;
    for (const other of this.live) if (other !== c && other.kind === c.kind && other.busy && other.target === c.target) busy++;
    return busy < c.def.maxAttackers;
  }

  beginAttack(c: Creature, def: AttackDef): void {
    c.attack = def;
    c.attackSeq++;
    c.attackLocked = false;
    c.setState('windup', windupTime(def, c.boss ? PHASE_HASTE[c.phase] : 1));
    c.thrown = 0;
    c.lastAttack = def.id;
    let started = this.lastAttackStart.get(c.kind);
    if (!started) this.lastAttackStart.set(c.kind, (started = []));
    started[this.hero.slot] = this.host.now;
    this.aim(c, def);
    this.keepPace(c);
    this.host.emit('attack', c, 0);
  }

  private keepPace(c: Creature): void {
    if (c.distance > 2 && this.pursues(c)) this.approach(c, PACE_KEPT);
  }

  /** Works out where the blow or leap will land if nothing changes. */
  private aim(c: Creature, def: AttackDef): void {
    const { position: at, velocity: v } = this.hero;
    if (def.shape === 'projectile') {
      const flight = this.flightTime(c.distance);
      const left = Math.max(0, c.stateSpan - c.stateTime) + flight;
      c.aimX = at.x + v.x * left * def.lead;
      c.aimZ = at.z + v.z * left * def.lead;
      return;
    }
    if (def.leap <= 0) {
      c.aimX = c.position.x;
      c.aimZ = c.position.z;
      return;
    }
    // Someone who only runs straight on is read well; a turn, a dodge or a sprint still gets clear.
    const pursuit = this.pursues(c);
    const crouch = Math.max(0, c.stateSpan - c.stateTime);
    const left = (crouch + def.travel) * (pursuit ? Math.max(def.lead, 0.9) : def.lead);
    const hx = at.x + v.x * left;
    const hz = at.z + v.z * left;
    const dx = hx - c.position.x;
    const dz = hz - c.position.z;
    const d = Math.hypot(dx, dz) || 1;
    // Stop short of the hero by a body length; a ring attack lands right on the spot.
    const stand = def.shape === 'ring' ? 0.5 : c.def.radius + HERO_RADIUS + 0.25;
    const go = Math.min(def.leap + (pursuit ? PACE_KEPT * crouch : 0), Math.max(0, d - stand));
    c.aimX = c.position.x + (dx / d) * go;
    c.aimZ = c.position.z + (dz / d) * go;
    // Leaping creatures turn towards the intercept, not the hero's current spot.
    c.goalX = dx / d;
    c.goalZ = dz / d;
  }

  private flightTime(distance: number): number {
    return 0.75 + Math.min(0.7, distance * 0.028);
  }

  /** Advances wind-up, leap, strike, recovery and stagger. True while one of them is running. */
  private combat(c: Creature, dt: number): boolean {
    if (c.state === 'stagger') {
      if (c.stateTime >= c.stateSpan) c.setState(c.kind === 'yak' ? 'stampede' : 'chase', c.kind === 'yak' ? 3 : 0);
      return true;
    }
    const def = c.attack;
    if (!def) return false;
    if (c.state === 'windup') {
      if (c.kind === 'yak') {
        this.turn(c, Math.atan2(0, c.side), dt, 2.2);
        if (c.stateTime >= c.stateSpan) {
          c.attack = null;
          c.setState('stampede', Math.max(c.rng.range(4.5, 6.5), c.boltFor));
          c.driven = c.boltFor > 6;
          c.boltFor = 0;
        }
        return true;
      }
      if (c.kind === 'wraith' && this.hero.light > 1) {
        // The light came on: any lunge would have to cross it.
        this.cancel(c);
        return false;
      }
      if (c.stateTime < c.stateSpan * AIM_UNTIL) this.aim(c, def);
      const tx = def.leap > 0 ? c.goalX : c.toHeroX;
      const tz = def.leap > 0 ? c.goalZ : c.toHeroZ;
      if (c.stateTime < c.stateSpan * AIM_UNTIL) this.turn(c, Math.atan2(tx, tz), dt, 1.3);
      // A hunter crouches on the run behind fleeing prey: fast enough for a run, not for a sprint.
      this.keepPace(c);
      if (c.stateTime >= c.stateSpan) {
        c.fromX = c.position.x;
        c.fromZ = c.position.z;
        if (def.travel > 0) {
          if (def.hop > 0.4) this.puff(c, c.position.x, c.position.z, 6, 0.7);
          c.setState('travel', def.travel);
        } else this.strike(c, def);
      }
      return true;
    }
    if (c.state === 'travel') {
      const t = Math.min(1, c.stateTime / c.stateSpan);
      const x = c.fromX + (c.aimX - c.fromX) * t;
      const z = c.fromZ + (c.aimZ - c.fromZ) * t;
      if (!this.blocked(c, x, z)) {
        c.position.x = x;
        c.position.z = z;
      }
      c.lift = Math.sin(Math.PI * t) * def.hop;
      if (t >= 1) {
        c.lift = 0;
        this.settle(c);
        if (def.hop > 0.4) this.puff(c, c.position.x, c.position.z, 8, 0.9);
        this.strike(c, def);
      }
      return true;
    }
    if (c.state === 'active') {
      if (def.id === 'volley' && c.thrown < 3 && c.stateTime >= c.thrown * VOLLEY_GAP) {
        this.aim(c, def);
        this.throwBoulder(c);
      }
      if (c.stateTime >= def.active) {
        c.cooldown = def.cooldown * c.cadence * c.rng.range(0.85, 1.2) * (c.enraged ? 0.7 : 1);
        c.setState('recover', def.recover * (c.enraged ? 0.75 : 1));
      }
      return true;
    }
    if (c.state === 'recover') {
      if (c.stateTime >= c.stateSpan) {
        c.attack = null;
        this.afterAttack(c);
      }
      return true;
    }
    c.attack = null;
    return false;
  }

  private cancel(c: Creature): void {
    c.attack = null;
    c.lift = 0;
    c.cooldown = Math.max(c.cooldown, 1);
    c.setState('circle');
  }

  /** The active window opens: the one moment the attack can hurt. */
  private strike(c: Creature, def: AttackDef): void {
    const host = this.host;
    c.setState('active', def.active);
    if (def.shape === 'projectile') {
      this.throwBoulder(c);
      return;
    }
    host.struck?.(c, def);
    this.land(c, def);
  }

  /** The blow lands here and now: how it looks, and whether the own hero is under it. The same on every machine. */
  land(c: Creature, def: AttackDef): void {
    const host = this.host;
    const p = c.position;
    const fx = Math.sin(c.heading);
    const fz = Math.cos(c.heading);
    if (def.id === 'roar') {
      this.puff(c, p.x + fx * 2, p.z + fz * 2, 26, 2);
      host.shake(0.8, p.x, p.z);
    } else if (def.id === 'slam' || def.id === 'leapSlam') {
      this.puff(c, p.x + fx, p.z + fz, 26, 1.8);
      host.particles(c.kind === 'yeti' ? 'iceShards' : 'rockDebris', p.x + fx, p.y + 0.3, p.z + fz, 14, 1.2);
      host.shake(0.7, p.x, p.z);
    } else if (def.id === 'fist') {
      host.particles(c.kind === 'yeti' ? 'iceShards' : 'rockDebris', p.x + fx * 1.8, p.y + 0.4, p.z + fz * 1.8, 8, 0.8);
      host.particles('dust', p.x + fx * 1.8, p.y + 0.3, p.z + fz * 1.8, 8, 1);
      host.shake(0.3, p.x, p.z);
    } else if (def.id === 'swing' || def.id === 'maul') {
      this.puff(c, p.x + fx * 1.8, p.z + fz * 1.8, 8, 1);
    } else if (c.kind === 'wraith') {
      host.particles('wraithMist', p.x + fx, p.y + 1.2, p.z + fz, 10, 1);
    }
    const hero = host.heroPosition;
    if (Math.abs(hero.y - p.y) > 2.6) return;
    const inside =
      def.shape === 'cone'
        ? inArc(p.x, p.z, fx, fz, def.reach, def.arc, hero.x, hero.z, HERO_RADIUS)
        : inRing(p.x, p.z, def.reach, hero.x, hero.z, HERO_RADIUS);
    const jumped = (def.id === 'slam' || def.id === 'leapSlam') && hero.y - host.heightAt(hero.x, hero.z) > JUMP_CLEARS;
    const braced = def.id === 'roar' && Math.hypot(host.heroVelocity.x, host.heroVelocity.z) < BRACE_SPEED;
    if (inside && !jumped && !braced && this.hitHero(c, def, p)) return;
    if (!jumped && !braced) this.judgeDodge(c, inside ? 0 : Math.max(0, Math.hypot(hero.x - p.x, hero.z - p.z) - def.reach));
  }

  /** The blow missed: was it a dodge at the last moment? */
  private judgeDodge(c: Creature, gap: number): void {
    if (this.host.heroDown || !isPerfectDodge(this.dodgedAt, this.host.now, gap)) return;
    // One dodge, one reward, however many blows it slipped.
    this.dodgedAt = -99;
    this.host.perfectDodge?.(c);
  }

  private hitHero(c: Creature, def: AttackDef, from: THREE.Vector3, dirX?: number, dirZ?: number): boolean {
    const host = this.host;
    if (host.heroDown || host.heroInvulnerable) return false;
    let kx = dirX;
    let kz = dirZ;
    if (kx === undefined || kz === undefined) {
      const dx = host.heroPosition.x - from.x;
      const dz = host.heroPosition.z - from.z;
      const d = Math.hypot(dx, dz);
      kx = d > 0.05 ? dx / d : Math.sin(c.heading);
      kz = d > 0.05 ? dz / d : Math.cos(c.heading);
    }
    host.damage(Math.round(def.damage * c.damageScale), c.kind, from);
    if (def.knock > 0) host.impulse(kx * def.knock, def.heavy ? 2.5 : 0, kz * def.knock);
    return true;
  }

  private throwBoulder(c: Creature): void {
    c.thrown++;
    const b = this.freeBoulder(c);
    if (!b) return;
    b.span = this.flightTime(Math.hypot(c.aimX - c.position.x, c.aimZ - c.position.z));
    b.fromX = c.position.x + Math.sin(c.heading) * 1.2;
    b.fromZ = c.position.z + Math.cos(c.heading) * 1.2;
    b.fromY = c.position.y + 3;
    b.toX = c.aimX;
    b.toZ = c.aimZ;
    b.toY = this.host.heightAt(c.aimX, c.aimZ);
    b.x = b.fromX;
    b.y = b.fromY;
    b.z = b.fromZ;
    this.host.threw?.(b, c);
  }

  freeBoulder(owner: Creature): Boulder | null {
    for (const b of this.boulders) {
      if (b.active) continue;
      b.active = true;
      b.owner = owner;
      b.t = 0;
      return b;
    }
    return null;
  }

  private updateBoulders(dt: number): void {
    const host = this.host;
    for (const b of this.boulders) {
      if (!b.active) continue;
      b.t += dt;
      const t = Math.min(1, b.t / b.span);
      b.x = b.fromX + (b.toX - b.fromX) * t;
      b.z = b.fromZ + (b.toZ - b.fromZ) * t;
      const arc = 1.6 + Math.hypot(b.toX - b.fromX, b.toZ - b.fromZ) * 0.12;
      b.y = b.fromY + (b.toY - b.fromY) * t + Math.sin(Math.PI * t) * arc;
      if (t < 1) continue;
      b.active = false;
      host.particles('iceShards', b.toX, b.toY + 0.4, b.toZ, 22, 1.4);
      host.particles('snowPuff', b.toX, b.toY + 0.2, b.toZ, 14, 1.3);
      host.shake(0.4, b.toX, b.toZ);
      const c = b.owner;
      b.owner = null;
      if (!c) continue;
      const def = c.def.attacks[c.phase > 0 && c.lastAttack === 'volley' ? 'volley' : 'boulder'];
      const hero = host.heroPosition;
      if (Math.abs(hero.y - b.toY) < 2.4 && inRing(b.toX, b.toZ, def.reach, hero.x, hero.z, HERO_RADIUS)) {
        const dx = hero.x - b.toX;
        const dz = hero.z - b.toZ;
        const d = Math.hypot(dx, dz);
        const hit = this.hitHero(c, def, c.position, d > 0.1 ? dx / d : Math.sin(c.heading), d > 0.1 ? dz / d : Math.cos(c.heading));
        if (!hit) this.judgeDodge(c, 0);
      } else this.judgeDodge(c, Math.hypot(hero.x - b.toX, hero.z - b.toZ) - def.reach);
    }
  }

  private afterAttack(c: Creature): void {
    if (c.kind === 'wolf') {
      if (this.wolfTurn[c.target] === c.id) this.wolfTurn[c.target] = 0;
      c.setState('retreat', c.rng.range(0.9, 1.4));
    } else if (c.kind === 'leopard') {
      c.side = -c.side;
      c.timer = c.rng.range(4, 6.5) * c.cadence;
      c.setState('retreat', 2.2);
    } else if (c.kind === 'wraith') c.setState('retreat', 1);
    else if (c.kind === 'crawler') c.setState('retreat', c.rng.range(0.4, 0.8));
    else c.setState('chase');
  }

  // ------------------------------------------------------------ per-kind decisions

  private notice(c: Creature): void {
    if (c.kind !== 'bear' && c.kind !== 'yak') c.alerted = true;
    if (c.noticed) return;
    c.noticed = true;
    this.host.emit('alert', c, 0);
  }

  private senses(c: Creature): boolean {
    const front = c.toHeroX * Math.sin(c.heading) + c.toHeroZ * Math.cos(c.heading);
    let range = c.def.sense * (front > -0.2 ? 1 : 0.55);
    if (this.hero.sprinting) range *= 1.25;
    return c.distance < range;
  }

  private think(c: Creature, dt: number): void {
    // Lost interest: the hero is long gone.
    if (c.alerted && c.distance > c.def.giveUp && !(c.kind === 'yak')) {
      c.alerted = false;
      c.setState(c.kind === 'guardian' ? 'dormant' : 'idle');
      c.timer = 2;
      return;
    }
    if (this.waitForBridge(c)) return;
    switch (c.kind) {
      case 'wolf':
        return this.thinkWolf(c);
      case 'crawler':
        return this.thinkCrawler(c);
      case 'leopard':
        return this.thinkLeopard(c);
      case 'wraith':
        return this.thinkWraith(c);
      case 'guardian':
        return this.thinkGuardian(c);
      case 'bear':
        return this.thinkBear(c);
      case 'yak':
        return this.thinkYak(c, dt);
      case 'yeti':
        return this.thinkYeti(c);
    }
  }

  /** Idle and patrol near home. Returns true once the creature notices the hero. */
  private wander(c: Creature, radius: number): boolean {
    if (c.state !== 'idle' && c.state !== 'patrol') c.setState('idle');
    if (this.senses(c)) return true;
    if (c.state === 'patrol') {
      const dx = c.goalX - c.position.x;
      const dz = c.goalZ - c.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.6 || c.timer <= 0) {
        c.setState('idle');
        c.timer = c.rng.range(2, 6);
      } else this.go(c, dx / d, dz / d, c.def.walk);
    } else if (c.timer <= 0) {
      const angle = c.rng.range(-Math.PI, Math.PI);
      const r = c.rng.range(0.3, 1) * radius;
      c.goalX = c.home.x + Math.sin(angle) * r;
      c.goalZ = c.home.z + Math.cos(angle) * r;
      c.timer = 9;
      c.setState('patrol');
    }
    return false;
  }

  private go(c: Creature, x: number, z: number, speed: number): void {
    c.wantX = x;
    c.wantZ = z;
    c.wantSpeed = speed;
  }

  /** Is the hero running away from this creature? Then it gives chase instead of circling. */
  private runsAway(c: Creature): boolean {
    const v = this.hero.velocity;
    return v.x * c.toHeroX + v.z * c.toHeroZ > RUNS_AWAY;
  }

  /** Wolves and leopards run their prey down. */
  private pursues(c: Creature): boolean {
    return (c.kind === 'wolf' || c.kind === 'leopard') && this.runsAway(c);
  }

  private approach(c: Creature, speed: number): void {
    this.go(c, c.toHeroX, c.toHeroZ, speed);
  }

  /** Orbits the hero at a radius; `side` picks the direction. */
  private orbit(c: Creature, radius: number, speed: number): void {
    const error = Math.max(-1, Math.min(1, (c.distance - radius) / 2.5));
    let x = c.toHeroZ * c.side + c.toHeroX * error * 1.4;
    let z = -c.toHeroX * c.side + c.toHeroZ * error * 1.4;
    const d = Math.hypot(x, z) || 1;
    x /= d;
    z /= d;
    this.go(c, x, z, speed * (0.75 + 0.25 * Math.abs(error)));
  }

  private thinkWolf(c: Creature): void {
    const now = this.host.now;
    const { slot } = this.hero;
    const turn = this.wolfTurn[slot] ?? 0;
    const turnOver = now > (this.wolfTurnUntil[slot] ?? 0);
    switch (c.state) {
      case 'idle':
      case 'patrol':
        if (this.wander(c, 6)) {
          this.notice(c);
          c.setState('alert', 0.7);
          for (const other of this.live) {
            // The pack answers the first howl.
            if (other.kind === 'wolf' && !other.alerted && (other.state === 'idle' || other.state === 'patrol')) {
              if (Math.hypot(other.position.x - c.position.x, other.position.z - c.position.z) < 22) {
                this.notice(other);
                other.setState('alert', other.rng.range(0.4, 1));
              }
            }
          }
        }
        return;
      case 'alert':
        c.faceHero = true;
        if (c.stateTime >= c.stateSpan) {
          c.alerted = true;
          c.cooldown = Math.max(c.cooldown, c.rng.range(0.6, 2.2));
          c.setState('circle');
        }
        return;
      case 'retreat':
        this.orbit(c, 8, c.def.run * 0.8);
        if (c.stateTime >= c.stateSpan) c.setState('circle');
        return;
      case 'chase': {
        // This wolf holds the turn and darts in.
        if (turn !== c.id || turnOver) {
          if (turn === c.id) this.wolfTurn[slot] = 0;
          c.cooldown = Math.max(c.cooldown, 0.8);
          c.setState('circle');
          return;
        }
        const lunge = c.def.attacks.lunge;
        // Closer behind a runner, who is a few steps further on when it lands.
        if (c.distance <= lunge.maxRange * (this.runsAway(c) ? 0.8 : 1)) {
          if (this.mayAttack(c)) this.beginAttack(c, lunge);
          else c.faceHero = true;
        } else this.approach(c, c.def.run);
        return;
      }
      default: {
        if (c.state !== 'circle') c.setState('circle');
        c.alerted = true;
        if (c.distance > (this.runsAway(c) ? 5 : 10.5)) this.approach(c, c.def.run);
        else this.orbit(c, 5.6 + (c.id % 3) * 0.6, 4.2);
        if (c.stateTime > 3 + (c.id % 4)) {
          c.stateTime = 0;
          if (c.rng.chance(0.4)) c.side = -c.side;
        }
        const free = turn === 0 || turnOver;
        if (free && c.distance < 9.5 && this.mayAttack(c)) {
          this.wolfTurn[slot] = c.id;
          this.wolfTurnUntil[slot] = now + 2.6;
          c.setState('chase');
        }
      }
    }
  }

  private thinkCrawler(c: Creature): void {
    const leap = c.def.attacks.leap;
    switch (c.state) {
      case 'idle':
      case 'patrol':
        if (this.wander(c, 3)) {
          this.notice(c);
          c.setState('alert', c.rng.range(0.25, 0.7));
          for (const other of this.live) {
            if (other.kind === 'crawler' && !other.alerted && (other.state === 'idle' || other.state === 'patrol')) {
              if (Math.hypot(other.position.x - c.position.x, other.position.z - c.position.z) < 12) {
                this.notice(other);
                other.setState('alert', other.rng.range(0.2, 0.9));
              }
            }
          }
        }
        return;
      case 'alert':
        c.faceHero = true;
        if (c.stateTime >= c.stateSpan) {
          c.alerted = true;
          c.setState('chase');
        }
        return;
      case 'retreat':
        c.faceHero = true;
        this.go(c, -c.toHeroX, -c.toHeroZ, 2.4);
        if (c.stateTime >= c.stateSpan) c.setState('chase');
        return;
      default: {
        if (c.state !== 'chase') c.setState('chase');
        c.alerted = true;
        if (c.distance <= leap.maxRange && this.mayAttack(c)) {
          this.beginAttack(c, leap);
          return;
        }
        if (c.distance < 4 && c.cooldown > 0) {
          this.orbit(c, 3.8, 2.8);
          return;
        }
        // Skitter: quick zigzags broken by moments of stillness.
        if (c.timer <= 0) {
          c.side = -c.side;
          c.mark = c.rng.chance(0.25) ? 1 : 0;
          c.timer = c.mark ? c.rng.range(0.15, 0.35) : c.rng.range(0.35, 0.8);
        }
        if (c.mark) {
          c.faceHero = true;
          return;
        }
        const s = 0.55 * c.side;
        const x = c.toHeroX + c.toHeroZ * s;
        const z = c.toHeroZ - c.toHeroX * s;
        const d = Math.hypot(x, z);
        this.go(c, x / d, z / d, c.def.run);
      }
    }
  }

  private thinkLeopard(c: Creature): void {
    const pounce = c.def.attacks.pounce;
    switch (c.state) {
      case 'idle':
      case 'patrol':
        if (this.wander(c, 7)) {
          this.notice(c);
          c.timer = c.rng.range(2.5, 4.5) * c.cadence;
          c.setState('stalk');
        }
        return;
      case 'chase':
        // Commits to the run-up for the pounce.
        if (c.distance >= pounce.minRange && c.distance <= (this.runsAway(c) ? 4 : pounce.maxRange - 0.6) && this.mayAttack(c)) {
          this.beginAttack(c, pounce);
          return;
        }
        if (c.distance < pounce.minRange) this.go(c, -c.toHeroX, -c.toHeroZ, c.def.run * 0.7);
        else this.approach(c, c.def.run * (this.runsAway(c) ? 1 : 0.75));
        if (c.stateTime > 5) {
          c.timer = 2;
          c.setState('stalk');
        }
        return;
      case 'retreat':
        this.go(c, -c.toHeroX * 0.85 + c.toHeroZ * c.side * 0.5, -c.toHeroZ * 0.85 - c.toHeroX * c.side * 0.5, c.def.run);
        if (c.stateTime >= c.stateSpan || c.distance > 16) c.setState('stalk');
        return;
      case 'alert':
        c.faceHero = true;
        if (c.stateTime >= c.stateSpan) {
          c.timer = 3;
          c.setState('stalk');
        }
        return;
      default:
        // Stalk: low and slow at the edge of sight, drifting round behind the hero.
        if (c.state !== 'stalk') c.setState('stalk');
        c.alerted = true;
        if (c.distance > 9 && this.runsAway(c)) this.approach(c, c.def.run * 0.85);
        else if (c.distance > 17) this.approach(c, c.distance > 26 ? c.def.run * 0.7 : 3.6);
        else this.orbit(c, 13, 2.1);
        if (c.timer <= 0 && c.cooldown <= 0) c.setState('chase');
    }
  }

  private thinkWraith(c: Creature): void {
    const lunge = c.def.attacks.lunge;
    if (c.state === 'idle' || c.state === 'patrol') {
      if (this.wander(c, 8)) {
        this.notice(c);
        c.setState('alert', 0.8);
      }
      return;
    }
    if (c.state === 'alert') {
      c.faceHero = true;
      if (c.stateTime >= c.stateSpan) {
        c.cooldown = Math.max(c.cooldown, 0.6);
        c.setState('circle');
      }
      return;
    }
    c.alerted = true;
    const hold = this.hero.light;
    if (hold > 0 && c.distance < hold) {
      // Caught inside the light: driven out fast.
      if (c.state !== 'circle') c.setState('circle');
      this.go(c, -c.toHeroX, -c.toHeroZ, c.def.run * 1.3);
      c.faceHero = true;
      return;
    }
    if (c.state === 'retreat') {
      c.faceHero = true;
      this.go(c, -c.toHeroX * 0.8 + c.toHeroZ * c.side * 0.6, -c.toHeroZ * 0.8 - c.toHeroX * c.side * 0.6, 4.5);
      if (c.stateTime >= c.stateSpan) c.setState('circle');
      return;
    }
    // A lunge that would have to enter the light is not started.
    const reachable = hold <= 1;
    if (c.state === 'chase') {
      if (!reachable) {
        c.setState('circle');
        return;
      }
      if (c.distance <= lunge.maxRange && this.mayAttack(c)) this.beginAttack(c, lunge);
      else if (c.distance > lunge.maxRange * 0.8) this.approach(c, c.def.run);
      else c.faceHero = true;
      return;
    }
    if (c.state !== 'circle') c.setState('circle');
    c.faceHero = true;
    const radius = Math.max(6.5, hold + 0.9);
    if (c.distance > radius + 5) this.approach(c, c.def.run);
    else this.orbit(c, radius, 3.4);
    if (reachable && c.cooldown <= 0 && c.stateTime > 0.5) c.setState('chase');
  }

  private thinkGuardian(c: Creature): void {
    if (c.state === 'dormant') {
      if (c.distance < c.def.sense) this.wake(c);
      return;
    }
    if (c.state === 'waking') {
      if (c.stateTime >= c.stateSpan) c.setState('chase');
      return;
    }
    if (c.state !== 'chase') c.setState('chase');
    c.alerted = true;
    const fist = c.def.attacks.fist;
    const facing = c.toHeroX * Math.sin(c.heading) + c.toHeroZ * Math.cos(c.heading);
    if (c.distance <= fist.maxRange && facing > 0.5 && this.mayAttack(c)) this.beginAttack(c, fist);
    else if (c.distance > 1.9) this.approach(c, c.def.run);
    else c.faceHero = true;
  }

  private thinkBear(c: Creature): void {
    const maul = c.def.attacks.maul;
    switch (c.state) {
      case 'idle':
      case 'patrol':
        // The territory is a plain circle: a bear hears someone behind it as well.
        this.wander(c, 6);
        if (c.distance < c.def.sense && c.cooldown <= 0) {
          this.notice(c);
          c.mark = c.distance;
          c.setState('warn');
        }
        return;
      case 'warn':
        c.faceHero = true;
        c.alerted = false;
        if (c.distance > c.def.sense + 2.5) {
          // The hero backed off: no harm done.
          c.setState('idle');
          c.timer = 1.5;
        } else if (c.stateTime > 1.1 && (c.distance < 6.5 || c.distance < c.mark - 2.8)) {
          c.alerted = true;
          c.setState('chase');
        } else if (c.stateTime > 4.5) {
          // Stand-off: drop down, keep watching, warn again later.
          c.setState('alert', 2);
        }
        return;
      case 'alert':
        c.faceHero = true;
        if (c.distance > c.def.sense + 2.5) c.setState('idle');
        else if (c.distance < 6.5) {
          c.alerted = true;
          c.setState('chase');
        } else if (c.stateTime >= c.stateSpan) {
          c.mark = Math.min(c.mark, c.distance + 1.5);
          c.setState('warn');
        }
        return;
      default: {
        if (c.state !== 'chase') c.setState('chase');
        c.alerted = true;
        const fromHome = Math.hypot(c.position.x - c.home.x, c.position.z - c.home.z);
        if (c.distance > 20 || (fromHome > 36 && c.distance > 7)) {
          c.alerted = false;
          c.cooldown = 2;
          c.setState('idle');
          return;
        }
        if (c.distance <= maul.maxRange && this.mayAttack(c)) this.beginAttack(c, maul);
        else if (c.distance > 2) this.approach(c, c.def.run);
        else c.faceHero = true;
      }
    }
  }

  private thinkYak(c: Creature, dt: number): void {
    const host = this.host;
    if (c.state !== 'stampede') {
      c.alerted = false;
      if (this.hero.sprinting && c.distance < c.def.sense) {
        this.spook(c, this.hero.position.x, this.hero.position.z, 0);
        return;
      }
      if (c.state !== 'idle' && c.state !== 'patrol') c.setState('idle');
      if (c.state === 'patrol') {
        const dx = c.goalX - c.position.x;
        const dz = c.goalZ - c.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.8 || c.timer <= 0) {
          c.setState('idle');
          c.timer = c.rng.range(5, 12);
        } else this.go(c, dx / d, dz / d, c.def.walk);
      } else if (c.timer <= 0 && c.delay <= 0) {
        c.goalX = c.home.x + c.rng.range(-5, 5);
        c.goalZ = c.home.z + c.rng.range(-5, 5);
        c.timer = 10;
        c.setState('patrol');
      }
      return;
    }
    // Bolting along the trail, keeping its lane beside the centre line. The threat arrow follows it.
    c.alerted = true;
    const ahead = c.position.z + c.side * 9;
    const lane = host.pathCenterX(c.position.z) - c.position.x;
    const drift = Math.sign(lane) * Math.max(0, Math.abs(lane) - 4) * 0.5;
    const dx = host.pathCenterX(ahead) - host.pathCenterX(c.position.z) + drift;
    const d = Math.hypot(dx, 9);
    this.go(c, dx / d, (c.side * 9) / d, c.def.run * (c.driven ? DRIVEN : 1));
    if (c.position.z < host.minZ + 3) c.side = 1;
    if (c.position.z > host.maxZ - 12) c.side = -1;
    if (c.stateTime % 0.4 < dt) this.puff(c, c.position.x, c.position.z, 4, 0.9);

    this.trample(c);
    if (c.stateTime >= c.stateSpan) {
      c.alerted = false;
      c.home.copy(c.position);
      c.timer = c.rng.range(4, 9);
      c.setState('idle');
    }
  }

  /** A bolting yak throws whoever is in its way. Every machine looks after its own hero. */
  trample(c: Creature): void {
    const host = this.host;
    const def = c.def.attacks.stampede;
    if (c.special <= 0 && c.speed > 3 && Math.abs(host.heroPosition.y - c.position.y) < 1.6) {
      const fx = Math.sin(c.heading);
      const fz = Math.cos(c.heading);
      if (inArc(c.position.x, c.position.z, fx, fz, def.reach, def.arc, host.heroPosition.x, host.heroPosition.z, HERO_RADIUS)) {
        // Thrown to whichever side the hero is on, not dragged along in front.
        const own = this.hero === this.own;
        const x = own ? c.toHeroX : host.heroPosition.x - c.position.x;
        const z = own ? c.toHeroZ : host.heroPosition.z - c.position.z;
        const across = x * fz - z * fx;
        const s = across >= 0 ? 1 : -1;
        const hit = this.hitHero(c, def, c.position, fz * s * 0.85 + fx * 0.5, -fx * s * 0.85 + fz * 0.5);
        c.special = hit ? def.cooldown : 0.45;
        if (!hit) this.judgeDodge(c, 0);
      }
    }
  }

  private thinkYeti(c: Creature): void {
    const { swing, slam } = c.def.attacks;
    if (c.state === 'idle' || c.state === 'patrol') {
      if (this.wander(c, c.boss ? 2 : 6)) {
        this.notice(c);
        // Rises and roars before it comes.
        const intro = c.boss && !this.introduced && this.host.bossMoment !== undefined;
        c.setState('alert', intro ? INTRO_SECONDS + 0.4 : c.boss ? 1.5 : 0.9);
        if (intro) {
          this.introduced = true;
          this.truceUntil = this.host.now + INTRO_SECONDS;
          this.host.bossMoment?.('bossIntro', c, INTRO_SECONDS);
        }
        if (c.boss) this.host.shake(0.3, c.position.x, c.position.z);
      }
      return;
    }
    if (c.state === 'alert') {
      c.faceHero = true;
      if (c.stateTime >= c.stateSpan) {
        c.special = Math.max(c.special, 1.5);
        c.setState('chase');
        this.open(c);
      }
      return;
    }
    if (c.state !== 'chase') c.setState('chase');
    c.alerted = true;
    const facing = c.toHeroX * Math.sin(c.heading) + c.toHeroZ * Math.cos(c.heading);
    if (this.mayAttack(c)) {
      if (this.open(c)) return;
      if (c.boss) {
        const choice = this.choice;
        choice.phase = c.phase;
        choice.distance = c.distance;
        choice.facing = facing;
        choice.specialReady = c.special <= 0;
        choice.closing = c.stateTime;
        choice.previous = c.lastAttack;
        choice.roll = c.rng.next();
        const id = chooseBossAttack(choice);
        if (id) {
          if (id === 'slam' || id === 'leapSlam' || id === 'roar') c.special = (c.enraged ? 4.5 : 6.5) * c.cadence;
          this.beginAttack(c, c.def.attacks[id]);
          return;
        }
      } else if (c.distance < slam.maxRange && c.special <= 0) {
        c.special = 8 * c.cadence;
        this.beginAttack(c, slam);
        return;
      } else if (c.distance < swing.maxRange && facing > 0.4) {
        this.beginAttack(c, swing);
        return;
      }
    }
    // The guard of the pass bounds after anyone who tries to run past; nobody outruns it.
    const bounding = c.boss && this.hero.sprinting && c.distance > 4.5;
    const pace = bounding ? 2.5 : (c.boss ? 1.15 : 1) * (c.enraged ? 1.4 : 1);
    if (c.distance > 2.4) this.approach(c, c.def.run * pace);
    else c.faceHero = true;
  }

  /** Shows the attack a new phase brings, once, however the hero interrupted it before. */
  private open(c: Creature): boolean {
    if (!c.opener) return false;
    const def = c.def.attacks[c.opener];
    c.opener = '';
    c.special = 4.5 * c.cadence;
    this.beginAttack(c, def);
    return true;
  }

  // ------------------------------------------------------------ movement

  private turn(c: Creature, heading: number, dt: number, boost = 1): void {
    const delta = wrapAngle(heading - c.heading);
    const max = c.def.turn * boost * (c.enraged ? 1.3 : 1) * dt;
    c.heading = wrapAngle(c.heading + Math.max(-max, Math.min(max, delta)));
  }

  groundAt(c: Creature, x: number, z: number): number {
    const ground = this.host.heightAt(x, z);
    return c.kind === 'wraith' ? ground + Math.max(0, this.host.waterDepthAt(x, z)) : ground;
  }

  private puff(c: Creature, x: number, z: number, count: number, scale: number): void {
    const snowy = c.kind === 'yeti' || c.kind === 'crawler' || c.kind === 'leopard';
    this.host.particles(snowy ? 'snowPuff' : 'dust', x, c.position.y + 0.15, z, count, scale);
  }

  private blocked(c: Creature, x: number, z: number): boolean {
    if (this.host.onBridge?.(x, z)) return true;
    return c.kind !== 'wraith' && this.host.waterDepthAt(x, z) > MAX_WADE;
  }

  /** True when scenery stands right in front, in the direction it wants to go. */
  private walled(c: Creature, x: number, z: number): boolean {
    const p = c.position;
    const keepX = p.x;
    const keepY = p.y;
    const keepZ = p.z;
    p.x += x * 0.9;
    p.z += z * 0.9;
    const hit = this.host.resolveCollision(p, c.def.radius);
    p.set(keepX, keepY, keepZ);
    return hit;
  }

  private move(c: Creature, dt: number): void {
    const p = c.position;
    if (c.state === 'dormant' || c.state === 'waking') {
      c.speed = 0;
      return;
    }
    const startX = p.x;
    const startZ = p.z;
    let want = c.wantSpeed;
    let wx = c.wantX;
    let wz = c.wantZ;
    if (want > 0.01) {
      if (c.detour > 0) {
        // Slide around whatever is in the way.
        c.detour -= dt;
        // Keep going round until the way to the hero is open, or give this side up.
        if (c.detour <= 0 && this.host.now - c.detourAt < DETOUR_LIMIT && this.walled(c, wx, wz)) c.detour = 0.25;
        wx = c.detourX;
        wz = c.detourZ;
      }
      if (this.blocked(c, p.x + wx * 1.6, p.z + wz * 1.6)) {
        const lx = wx * 0.5 + wz * 0.87;
        const lz = wz * 0.5 - wx * 0.87;
        const rx = wx * 0.5 - wz * 0.87;
        const rz = wz * 0.5 + wx * 0.87;
        if (!this.blocked(c, p.x + lx * 1.6, p.z + lz * 1.6)) {
          wx = lx;
          wz = lz;
        } else if (!this.blocked(c, p.x + rx * 1.6, p.z + rz * 1.6)) {
          wx = rx;
          wz = rz;
        } else want = 0;
      }
    }
    const drifting = c.kind === 'wraith' || c.faceHero;
    if (c.faceHero && c.state !== 'travel') this.turn(c, Math.atan2(c.toHeroX, c.toHeroZ), dt);
    else if (want > 0.01) this.turn(c, Math.atan2(wx, wz), dt);

    let vx = 0;
    let vz = 0;
    if (want > 0.01) {
      if (drifting) {
        vx = wx * want;
        vz = wz * want;
      } else {
        // Walk where the body points; slow down in tight turns so it arcs instead of sliding.
        const hx = Math.sin(c.heading);
        const hz = Math.cos(c.heading);
        const align = Math.max(0.12, hx * wx + hz * wz);
        vx = hx * want * align;
        vz = hz * want * align;
      }
      // Ease in from the current speed.
      const target = Math.hypot(vx, vz);
      const eased = Math.min(target, c.speed + c.def.accel * dt);
      if (target > 1e-4) {
        vx *= eased / target;
        vz *= eased / target;
      }
    }
    vx += c.pushX;
    vz += c.pushZ;
    const fade = Math.exp(-7 * dt);
    c.pushX *= fade;
    c.pushZ *= fade;

    if (vx !== 0 || vz !== 0) {
      const nx = p.x + vx * dt;
      const nz = p.z + vz * dt;
      if (!this.blocked(c, nx, nz) || this.blocked(c, p.x, p.z)) {
        p.x = nx;
        p.z = nz;
      }
    }
    // Where it already stands, the ground and the scenery are known.
    if (c.state !== 'travel') {
      if (p.x !== c.settledX || p.z !== c.settledZ) this.settle(c);
    } else p.y = this.groundAt(c, p.x, p.z);

    if (c.kind === 'wraith' && !c.busy) this.holdAtLight(c, startX, startZ);

    const moved = Math.hypot(p.x - startX, p.z - startZ) / Math.max(dt, 1e-4);
    c.speed = moved;
    if (want > 1 && moved < want * 0.25 && c.detour <= 0) {
      c.stuck += dt;
      if (c.stuck > 0.45) {
        c.stuck = 0;
        // Stuck again soon after a detour: that side was no good, so try the other.
        if (this.host.now - c.detourAt < DETOUR_LIMIT + 3) c.detourSide = -c.detourSide;
        else c.detourSide = c.rng.chance(0.5) ? 1 : -1;
        c.detourAt = this.host.now;
        c.detour = 0.8;
        // Sideways, leaning a little towards the hero.
        c.detourX = c.wantX * 0.2 + c.wantZ * 0.98 * c.detourSide;
        c.detourZ = c.wantZ * 0.2 - c.wantX * 0.98 * c.detourSide;
      }
    } else c.stuck = 0;
  }

  /** Scenery, trail bounds and ground height. */
  private settle(c: Creature): void {
    const host = this.host;
    const p = c.position;
    host.resolveCollision(p, c.def.radius);
    const centre = host.pathCenterX(p.z);
    p.x = Math.max(centre - host.halfWidth, Math.min(centre + host.halfWidth, p.x));
    p.z = Math.max(host.minZ, Math.min(host.maxZ, p.z));
    p.y = this.groundAt(c, p.x, p.z);
    c.settledX = p.x;
    c.settledZ = p.z;
  }

  /** A wraith that was outside the light may not step into it. */
  private holdAtLight(c: Creature, startX: number, startZ: number): void {
    for (let i = 0; i < this.heroes.length; i++) {
      const radius = this.heroes[i].light;
      if (radius <= 0) continue;
      const hero = this.heroes[i].position;
      const before = Math.hypot(startX - hero.x, startZ - hero.z);
      const after = Math.hypot(c.position.x - hero.x, c.position.z - hero.z);
      if (before < radius || after >= radius || after <= 1e-3) continue;
      const k = radius / after;
      c.position.x = hero.x + (c.position.x - hero.x) * k;
      c.position.z = hero.z + (c.position.z - hero.z) * k;
      c.position.y = this.groundAt(c, c.position.x, c.position.z);
    }
  }

  /** Cheap pairwise separation so bodies do not merge. */
  private separate(dt: number): void {
    const list = this.live;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.distance > THINK_FAR + 5 || a.hold) continue;
      const aFixed = a.state === 'dormant' || a.state === 'waking' || a.state === 'travel';
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.distance > THINK_FAR + 5 || b.hold) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const spread = a.kind === 'wolf' && b.kind === 'wolf' && !a.busy && !b.busy ? 1.6 : 0.15;
        const min = a.def.radius + b.def.radius + spread;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        const nx = d > 1e-3 ? dx / d : 1;
        const nz = d > 1e-3 ? dz / d : 0;
        const push = Math.min((min - d) * 0.5, 2.5 * dt);
        const bFixed = b.state === 'dormant' || b.state === 'waking' || b.state === 'travel';
        if (!aFixed && !this.blocked(a, a.position.x - nx * push, a.position.z - nz * push)) {
          a.position.x -= nx * push;
          a.position.z -= nz * push;
        }
        if (!bFixed && !this.blocked(b, b.position.x + nx * push, b.position.z + nz * push)) {
          b.position.x += nx * push;
          b.position.z += nz * push;
        }
      }
    }
  }
}
