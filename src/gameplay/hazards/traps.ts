/** Spike plates in the ruins and fast water at the fords. */
import * as THREE from 'three';
import { clamp } from '../../core/noise';
import type { GameContext } from '../../core/types';
import { VITALS } from '../balance';
import type { HazardPlacement } from '../layout';
import { hideInstance } from '../visuals';
import { Hazard, type HazardWorld } from './hazard';

/** Loose plates across the trail: a click, a pause, then spikes. They reset. */
export class SpikeTrap extends Hazard {
  private static readonly DELAY = 0.85;
  private static readonly OUT = 1.1;
  private readonly plates: { x: number; z: number; y: number; t: number; hit: boolean; turn: number }[] = [];
  private readonly plateMesh: THREE.InstancedMesh;
  private readonly spikeMesh: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const cos = Math.cos(place.heading);
    const sin = Math.sin(place.heading);
    const rows = 2 + (place.difficulty > 0.55 ? 1 : 0);
    const columns = 4;
    for (let r = 0; r < rows; r++) {
      // At least one lane in each row is plain ground.
      const open = this.rng.int(0, columns - 1);
      for (let c = 0; c < columns; c++) {
        if (c === open || (rows === 2 && this.rng.chance(0.15))) continue;
        const u = (c - (columns - 1) / 2) * 1.75;
        const v = (r - (rows - 1) / 2) * 2.5;
        const x = this.position.x + u * cos + v * sin;
        const z = this.position.z - u * sin + v * cos;
        this.plates.push({ x, z, y: this.ground(x, z), t: -1, hit: false, turn: place.heading + this.rng.range(-0.05, 0.05) });
      }
    }
    this.plateMesh = this.instanced(world.visuals.plate, this.ctx.render.materials.stone(), this.plates.length);
    this.spikeMesh = this.instanced(world.visuals.spikes, world.visuals.painted, this.plates.length);
    for (let i = 0; i < this.plates.length; i++) this.write(i);
    this.flag();
  }

  private flag(): void {
    this.plateMesh.instanceMatrix.needsUpdate = true;
    this.spikeMesh.instanceMatrix.needsUpdate = true;
  }

  private write(i: number): void {
    const plate = this.plates[i];
    this.ctx.world.normalAt(plate.x, plate.z, this.p);
    this.tilt.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.p);
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, plate.turn).premultiply(this.tilt);
    const t = plate.t;
    const pressed = t >= 0 ? 0.06 : 0;
    this.m.compose(this.p.set(plate.x, plate.y + 0.09 - pressed, plate.z).sub(this.position), this.q, this.s.set(1, 1, 1));
    this.plateMesh.setMatrixAt(i, this.m);
    // Tips show slightly while it is about to fire, then the spikes shoot out.
    let up = 0;
    if (t >= 0) {
      const after = t - SpikeTrap.DELAY;
      if (after < 0) up = 0.1 * clamp(t / 0.3, 0, 1);
      else if (after < SpikeTrap.OUT) up = clamp(after / 0.07, 0, 1);
      else up = clamp(1 - (after - SpikeTrap.OUT) / 0.5, 0, 1);
    }
    this.s.set(1, Math.max(0.001, up), 1);
    this.m.compose(this.p.set(plate.x, plate.y + 0.06, plate.z).sub(this.position), this.q, this.s);
    this.spikeMesh.setMatrixAt(i, this.m);
    this.s.set(1, 1, 1);
  }

  update(dt: number): void {
    const hero = this.ctx.player.position;
    let changed = false;
    for (let i = 0; i < this.plates.length; i++) {
      const plate = this.plates[i];
      const over = Math.abs(hero.x - plate.x) < 0.8 && Math.abs(hero.z - plate.z) < 0.8 && Math.abs(hero.y - plate.y) < 0.9;
      if (plate.t < 0) {
        if (over && this.world.heroActive && this.ctx.player.grounded) {
          plate.t = 0;
          plate.hit = false;
          this.warn(this.p.set(plate.x, plate.y, plate.z));
          this.world.marks.add(plate.x, plate.y + 0.1, plate.z, 1.25, SpikeTrap.DELAY);
          this.puff('dust', plate.x, plate.y + 0.1, plate.z, 4, 0.5);
          changed = true;
        }
        continue;
      }
      changed = true;
      const before = plate.t;
      plate.t += dt;
      const after = plate.t - SpikeTrap.DELAY;
      if (after >= 0 && before < SpikeTrap.DELAY) {
        this.phase = 'active';
        this.puff('sparks', plate.x, plate.y + 0.3, plate.z, 6);
      }
      if (after >= 0 && after < SpikeTrap.OUT && over && !plate.hit && this.world.heroActive) {
        if (this.world.hurt(this.damage, 'spikeTrap', this.p.set(plate.x, plate.y, plate.z)) > 0) {
          plate.hit = true;
          const v = this.ctx.player.velocity;
          const d = Math.hypot(v.x, v.z) || 1;
          this.world.knock((v.x / d) * 5, 4, (v.z / d) * 5 || 4);
          this.ctx.render.addCameraShake(0.4);
          this.puff('hit', hero.x, hero.y + 0.6, hero.z, 8);
        }
      }
      if (after > SpikeTrap.OUT + 1.2) {
        plate.t = -1;
        this.phase = 'idle';
      }
      this.write(i);
    }
    if (changed) this.flag();
  }
}

/** Points along a course at which the water level is measured. */
const LEVELS = 6;

/** Fast water. The patches of foam show where it pulls and which way. */
export class RiverCurrent extends Hazard {
  /** Metres a second. Well under wading speed, so a ford never closes the trail. */
  static readonly DRIFT = 1.1;
  private readonly lines: THREE.InstancedMesh;
  private readonly count: number;
  private readonly seeds: { x: number; z: number; phase: number; speed: number; length: number; width: number; level: Float32Array }[] = [];
  private readonly flow = new THREE.Vector2();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private inside = 0;
  private quiet = 0;
  private bite = 0;
  private spray = 0;

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    this.count = this.low ? 9 : 14;
    this.lines = this.instanced(world.visuals.streak, world.visuals.foam, this.count, false);
    this.lines.renderOrder = 6;
    downstream(this.ctx, place.x, place.z, this.flow);
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(this.flow.x, this.flow.y));
    for (let i = 0; i < this.count; i++) {
      // Spread evenly across, each on a course whose water level is measured once.
      const across = (((i + this.rng.next()) / this.count) * 2 - 1) * place.size * 0.85;
      const x = -this.flow.y * across;
      const z = this.flow.x * across;
      const level = new Float32Array(LEVELS);
      for (let k = 0; k < LEVELS; k++) {
        const along = ((k / (LEVELS - 1)) * 2 - 1) * place.size;
        const wx = this.position.x + x + this.flow.x * along;
        const wz = this.position.z + z + this.flow.y * along;
        const depth = this.ctx.world.waterDepthAt(wx, wz);
        level[k] = depth < 0.08 ? NaN : this.ground(wx, wz) + depth - this.position.y + 0.04;
      }
      this.seeds.push({ x, z, phase: this.rng.next(), speed: this.rng.range(2.6, 4.2), length: this.rng.range(1.6, 3.4), width: this.rng.range(0.35, 0.8), level });
      hideInstance(this.lines, i);
    }
  }

  update(dt: number): void {
    const now = this.ctx.clock.now;
    const { size } = this.place;
    for (let i = 0; i < this.count; i++) {
      const s = this.seeds[i];
      const t = (s.phase + (now * s.speed) / (size * 2)) % 1;
      const k = Math.min(LEVELS - 2, Math.floor(t * (LEVELS - 1)));
      const y = s.level[k] + (s.level[k + 1] - s.level[k]) * (t * (LEVELS - 1) - k);
      if (!(y === y)) {
        hideInstance(this.lines, i);
        continue;
      }
      const along = (t * 2 - 1) * size;
      const fade = Math.sin(Math.PI * t);
      this.m.compose(this.p.set(s.x + this.flow.x * along, y, s.z + this.flow.y * along), this.q, this.s.set(s.width * (0.5 + 0.5 * fade), 1, s.length * fade + 0.01));
      this.lines.setMatrixAt(i, this.m);
    }
    this.lines.instanceMatrix.needsUpdate = true;

    const player = this.ctx.player;
    const hero = player.position;
    this.quiet -= dt;
    this.spray -= dt;
    const wet = this.heroDistance(this.position.x, this.position.z) < size && this.ctx.world.waterDepthAt(hero.x, hero.z) > 0.3;
    if (!wet || !this.world.heroActive) {
      this.inside = 0;
      if (this.phase !== 'idle' && this.quiet <= 0) this.phase = 'idle';
      return;
    }
    if (this.phase === 'idle') this.warn(hero);
    this.quiet = 5;
    this.inside += dt;
    // The pull builds over the warning time, so there is time to turn back.
    const pull = clamp(this.inside / 0.9, 0, 1);
    // A drift on top of the hero's own steps: it pulls them off line but can always be waded against.
    hero.x += this.flow.x * RiverCurrent.DRIFT * pull * dt;
    hero.z += this.flow.y * RiverCurrent.DRIFT * pull * dt;
    if (this.inside > 0.9) {
      this.phase = 'active';
      // Beyond wading depth the run controller's deep-water rule takes over.
      const shallow = this.ctx.world.waterDepthAt(hero.x, hero.z) <= VITALS.deepWater;
      if (shallow) this.world.drain(7 * dt);
      if (shallow && this.ctx.vitals.stamina <= 0.5) {
        this.bite -= dt;
        if (this.bite <= 0) {
          this.bite = 1.2;
          this.world.hurt(this.damage, 'riverCurrent');
        }
      }
    }
    if (this.spray <= 0) {
      this.spray = 0.25;
      const depth = this.ctx.world.waterDepthAt(hero.x, hero.z);
      this.puff('splash', hero.x - this.flow.x * 0.4, hero.y + depth, hero.z - this.flow.y * 0.4, 5, 0.7);
    }
  }
}

/**
 * The run climbs towards +Z, so rivers run back down the valley. Where one
 * crosses the trail the world's 'river' feature says which way it runs.
 */
export function downstream(ctx: GameContext, _x: number, z: number, out: THREE.Vector2): THREE.Vector2 {
  let nearest = 22;
  let heading: number | undefined;
  for (const f of ctx.world.features) {
    if (f.kind !== 'river' || f.heading === undefined) continue;
    const d = Math.abs(f.position.z - z);
    if (d < nearest) {
      nearest = d;
      heading = f.heading;
    }
  }
  if (heading !== undefined) return out.set(-Math.sin(heading), -Math.cos(heading));
  out.set(ctx.world.pathCenterX(z - 3) - ctx.world.pathCenterX(z + 3), -6);
  return out.normalize();
}

const impulse = new THREE.Vector3();
/** Nudges the hero towards a drift speed along the flow, whatever drag the hero module uses. */
export function pushAlong(ctx: GameContext, flow: THREE.Vector2, speed: number, dt: number): void {
  const v = ctx.player.velocity;
  const along = v.x * flow.x + v.z * flow.y;
  if (along >= speed) return;
  const add = (speed - along) * Math.min(1, dt * 14);
  ctx.player.applyImpulse(impulse.set(flow.x * add, 0, flow.y * add));
}
