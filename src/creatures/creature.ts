import * as THREE from 'three';
import type { CreatureInfo, CreatureKind } from '../core/types';
import { Rng, hash32, hashString } from '../core/rng';
import { bossHealth, KINDS, cadenceScale, powerScale, type AttackDef, type KindDef } from './kinds';

export type StateName =
  | 'dormant'
  | 'waking'
  | 'idle'
  | 'patrol'
  | 'stalk'
  | 'alert'
  | 'warn'
  | 'chase'
  | 'circle'
  | 'windup'
  | 'travel'
  | 'active'
  | 'recover'
  | 'retreat'
  | 'stampede'
  | 'stagger'
  | 'flee'
  | 'dead';

/** One live creature: plain data that the behaviour code advances and the figures read. */
export class Creature implements CreatureInfo {
  readonly def: KindDef;
  /** On the ground (or the water surface); visual lift is separate. */
  readonly position: THREE.Vector3;
  readonly home: THREE.Vector3;
  readonly rng: Rng;
  health: number;
  maxHealth: number;
  alerted = false;

  state: StateName = 'idle';
  stateTime = 0;
  /** Length of the current timed state, when it has one. */
  stateSpan = 0;
  age = 0;

  heading = 0;
  /** Actual ground speed after collisions, m/s; drives the gait. */
  speed = 0;
  /** Height above the ground during a leap. */
  lift = 0;
  wantX = 0;
  wantZ = 0;
  wantSpeed = 0;
  /** Turn to the hero instead of the direction of travel. */
  faceHero = false;
  pushX = 0;
  pushZ = 0;

  attack: AttackDef | null = null;
  /** Counts attacks; figures use it to alternate sides. */
  attackSeq = 0;
  attackLocked = false;
  cooldown = 0;
  /** Second cooldown for special attacks (slam, boulder) and stampede contact. */
  special = 0;
  aimX = 0;
  aimZ = 0;
  fromX = 0;
  fromZ = 0;

  scaredUntil = -1;
  scareX = 0;
  scareZ = 0;
  poiseLost = 0;
  staggerGuard = 0;
  enraged = false;
  /** Boss only: how far the fight has turned, 0..2. */
  phase: 0 | 1 | 2 = 0;
  /** Projectiles thrown so far in this attack. */
  thrown = 0;
  lastAttack = '';
  /** How long the next bolt lasts at least, for herds driven along the trail. */
  boltFor = 0;
  driven = false;
  noticed = false;
  /** Free-use timer and values for the per-kind behaviour. */
  timer = 0;
  mark = 0;
  side = 1;
  goalX = 0;
  goalZ = 0;
  delay = 0;
  stuck = 0;
  detour = 0;
  detourSide = 1;
  /** When it last began to go round something. */
  detourAt = -99;
  /** The way it goes, fixed at the start so that it keeps to the obstacle's side. */
  detourX = 0;
  detourZ = 0;

  /** 1 right after being hit, fades quickly. */
  flash = 0;
  /** The boss's new attack that is still to be shown after a turn of the fight. */
  opener = '';
  /** To the hero it goes for. */
  distance = 999;
  /** To the hero in front of this screen: how it is drawn. The same one when alone. */
  viewDistance = 999;
  /** The seat of the hero it goes for, and how long it stays with them. */
  target = 0;
  targetUntil = -99;
  toHeroX = 0;
  toHeroZ = 1;
  /** Time saved up for the next thought, for creatures far from the hero. */
  lodTime = 0;
  /** Where scenery and ground were last checked. */
  settledX = NaN;
  settledZ = NaN;
  /** Debug tools hold a creature in one pose. */
  hold = false;
  removed = false;

  readonly damageScale: number;
  readonly cadence: number;

  constructor(
    readonly id: number,
    readonly kind: CreatureKind,
    at: THREE.Vector3,
    seed: number,
    readonly difficulty: number,
    readonly boss: boolean,
    healthScale = 1,
  ) {
    this.def = KINDS[kind];
    this.position = new THREE.Vector3().copy(at);
    this.home = new THREE.Vector3().copy(at);
    this.rng = new Rng(hash32(seed, id, hashString(kind)));
    this.damageScale = boss ? 1 + 0.45 * (powerScale(difficulty) - 1) : powerScale(difficulty);
    this.cadence = cadenceScale(difficulty);
    this.maxHealth = boss ? bossHealth(difficulty) : Math.round(this.def.health * this.damageScale);
    if (healthScale !== 1) this.maxHealth = Math.round(this.maxHealth * healthScale);
    this.health = this.maxHealth;
    this.heading = this.rng.range(-Math.PI, Math.PI);
    this.side = this.rng.chance(0.5) ? 1 : -1;
    this.timer = this.rng.range(0.5, 4);
    this.age = this.rng.range(0, 20);
    // Far creatures do not all think in the same frame.
    this.lodTime = (id % 3) * 0.033;
    if (kind === 'guardian') this.state = 'dormant';
  }

  setState(state: StateName, span = 0): void {
    this.state = state;
    this.stateTime = 0;
    this.stateSpan = span;
  }

  get busy(): boolean {
    const s = this.state;
    return s === 'windup' || s === 'travel' || s === 'active';
  }
}
