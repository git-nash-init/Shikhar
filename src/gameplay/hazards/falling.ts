/** Obstacles that come from above or from the side: rockfall, avalanche, icicles. */
import * as THREE from 'three';
import { clamp, lerp } from '../../core/noise';
import type { HazardPlacement } from '../layout';
import { hideInstance, mergeParts, setColor, snowyRock } from '../visuals';
import { isNearMiss } from '../thrill';
import { Hazard, type HazardWorld } from './hazard';

const GRAVITY = 20;

interface Boulder { x: number; y: number; z: number; vx: number; vy: number; vz: number; r: number; spin: number; angle: number; start: number; live: boolean; near: boolean }

/** Pebbles and dust trickle down a scar in the slope, then boulders bounce across the trail. */
export class Rockfall extends Hazard {
  private static readonly WARNING = 1.15;
  private readonly boulders: Boulder[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly pebbles = 8;
  private readonly rubble = 9;
  private readonly source: { x: number; y: number; z: number };
  private time = 0;
  private trickle = 0;
  private struck = false;
  private readonly reach: number;
  /** Rocks off a wall further away come faster, and set off sooner. */
  private readonly haste: number;

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const count = 3 + Math.round(place.difficulty * 3);
    this.reach = place.reach ?? 23;
    this.haste = 0.55 + (0.45 * this.reach) / 23;
    const sx = this.position.x + place.side * this.reach;
    this.source = { x: sx, y: this.ground(sx, place.z), z: place.z };
    this.mesh = this.instanced(world.visuals.boulder, this.ctx.render.materials.rock(), count + this.pebbles + this.rubble);
    for (let i = 0; i < count; i++) {
      this.boulders.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: this.rng.range(0.5, 0.95), spin: this.rng.range(2, 5), angle: 0,
        start: Rockfall.WARNING + i * this.rng.range(0.28, 0.5), live: false, near: false,
      });
    }
    for (let i = 0; i < count + this.pebbles; i++) hideInstance(this.mesh, i);
    // Old debris at the foot of the scar tells a careful player where to look.
    for (let i = 0; i < this.rubble; i++) {
      const x = this.position.x + place.side * this.rng.range(7.5, 14);
      const z = place.z + this.rng.range(-6, 6);
      const r = this.rng.range(0.16, 0.5);
      this.q.setFromAxisAngle(this.axis.set(this.rng.next(), 1, this.rng.next()).normalize(), this.rng.range(0, 6));
      this.m.compose(this.p.set(x, this.ground(x, z) + r * 0.3, z).sub(this.position), this.q, this.s.set(r * 1.2, r * 0.8, r));
      this.mesh.setMatrixAt(count + this.pebbles + i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    if (this.phase === 'spent') return;
    const hero = this.ctx.player.position;
    if (this.phase === 'idle') {
      // Early enough that someone running arrives with the rocks and someone alert does not.
      if (!this.world.heroActive || this.place.z - hero.z > 20 * ((1.15 + (2.1 * this.reach) / 23 / this.haste) / 3.25) || this.place.z - hero.z < -4 || Math.abs(hero.x - this.position.x) > 22) return;
      const { sprung } = this.world;
      if (sprung) {
        // Together the rocks are aimed at one point that everyone is told, where this hero is about to be.
        const z = hero.z + this.ctx.player.velocity.z * (Rockfall.WARNING + this.reach / (11 * this.haste));
        this.spring(hero.x, z);
        sprung(this, hero.x, z);
      } else this.release(null);
      return;
    }
    this.roll(dt);
  }

  override spring(_x: number, z: number): void {
    this.reseed();
    this.release(z);
  }

  /** `aim`: where a runner will cross; null works it out for each rock from the own hero. */
  private release(aim: number | null): void {
    const hero = this.ctx.player.position;
    this.warn(this.from.set(this.source.x, this.source.y, this.source.z));
    const { side } = this.place;
    for (let i = 0; i < this.boulders.length; i++) {
      const b = this.boulders[i];
      b.x = this.source.x + this.rng.range(-2, 2);
      b.z = this.source.z + this.rng.range(-3, 3);
      b.y = this.ground(b.x, b.z) + 1.5 + b.r;
      b.vx = -side * this.rng.range(9.5, 12.5) * this.haste;
      b.vz = this.rng.range(-1.6, 1.6);
      b.vy = this.rng.range(0, 3);
      const mark = this.position.x + this.rng.range(-3, 3);
      const travel = Math.abs(b.x - mark) / Math.abs(b.vx);
      if (i < 2) {
        // The first two are aimed at where a steady runner will be when they cross.
        const meet = clamp((aim ?? hero.z + this.ctx.player.velocity.z * (b.start + travel)) + this.rng.range(-0.6, 0.6), this.place.z - 7, this.place.z + 7);
        b.vz = clamp((meet - b.z) / travel, -5.3, 5.3);
      }
      const z = b.z + b.vz * travel;
      this.world.marks.add(mark, this.ground(mark, z), z, b.r + 0.9, b.start + travel);
    }
  }

  private roll(dt: number): void {
    const hero = this.ctx.player.position;
    this.time += dt;
    this.trickle -= dt;
    if (this.time < Rockfall.WARNING + 0.3 && this.trickle <= 0) {
      this.trickle = 0.18;
      this.puff('dust', this.source.x - this.place.side * this.time * 5, this.source.y + 0.6 - this.time * 1.5, this.source.z + this.rng.range(-3, 3), 5, 1.2);
    }
    const count = this.boulders.length;
    for (let i = 0; i < this.pebbles; i++) {
      const t = this.time - i * 0.12;
      if (t < 0 || t > 1.9) {
        hideInstance(this.mesh, count + i);
        continue;
      }
      const x = this.source.x - this.place.side * t * (6 + (i % 3)) * this.haste;
      const z = this.source.z + ((i * 1.7) % 6) - 3;
      const hop = Math.abs(Math.sin(t * (7 + (i % 4)))) * 0.5 * (1.9 - t);
      this.q.setFromAxisAngle(this.axis.set(0, 0, 1), t * 11);
      const r = 0.09 + (i % 3) * 0.05;
      this.m.compose(this.p.set(x, this.ground(x, z) + hop + r, z).sub(this.position), this.q, this.s.set(r, r, r));
      this.mesh.setMatrixAt(count + i, this.m);
    }
    let left = 0;
    for (let i = 0; i < count; i++) {
      const b = this.boulders[i];
      if (this.time < b.start) {
        left++;
        continue;
      }
      if (b.r <= 0) continue;
      left++;
      if (!b.live) {
        b.live = true;
        this.phase = 'active';
        if (i === 0) this.ctx.render.addCameraShake(0.25);
      }
      b.vy -= GRAVITY * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      b.angle += b.spin * dt * 1.6;
      const floor = this.ground(b.x, b.z) + b.r * 0.85;
      if (b.y < floor) {
        b.y = floor;
        if (b.vy < -3.5) this.puff('dust', b.x, floor - b.r, b.z, 4, 0.9);
        b.vy = Math.max(2.4, -b.vy * 0.45);
      }
      // Keeps its speed on the way to the trail, then tires on the far side.
      if ((b.x - this.position.x) * this.place.side < -4) b.vx *= Math.exp(-0.9 * dt);
      const travelled = (this.source.x - b.x) * this.place.side;
      if (travelled > this.reach + 17 || Math.abs(b.vx) < 2.5) {
        this.puff('rockDebris', b.x, b.y, b.z, 6);
        b.r = 0;
        hideInstance(this.mesh, i);
        continue;
      }
      if (!this.struck && this.world.heroActive) {
        const dy = hero.y + 0.9 - b.y;
        const flat = Math.hypot(hero.x - b.x, hero.z - b.z);
        if (flat < b.r + 0.42 && Math.abs(dy) < b.r + 0.9 && this.world.hurt(this.damage, 'rockfall', this.from.set(b.x, b.y, b.z)) > 0) {
          this.struck = true;
          this.world.knock(Math.sign(b.vx) * 6.5, 3, b.vz);
          this.puff('rockDebris', b.x, b.y, b.z, 12);
          this.puff('hit', hero.x, hero.y + 1, hero.z, 8);
          this.ctx.render.addCameraShake(0.5);
        } else if (Math.abs(dy) < b.r + 1.2 && isNearMiss(flat, b.r + 0.42)) b.near = true;
        else if (b.near && flat > b.r + 1.6) {
          b.near = false;
          this.world.brush('rockfall', this.from.set(b.x, b.y, b.z));
        }
      }
      this.q.setFromAxisAngle(this.axis.set(0.25, 0.1, 1).normalize(), -b.angle * Math.sign(b.vx));
      this.m.compose(this.p.set(b.x, b.y, b.z).sub(this.position), this.q, this.s.setScalar(b.r));
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (left === 0 && this.time > 3) this.phase = 'spent';
  }
}

/** A marked stretch of slope. Snow lets go above it and sweeps across; boulders give shelter. */
export class Avalanche extends Hazard {
  private static readonly WARNING = 2.4;
  private static readonly SPEED = 16;
  private static readonly START = 34;
  private readonly snow: THREE.InstancedMesh;
  private readonly count: number;
  private readonly clouds: number;
  private readonly powder: THREE.InstancedMesh;
  private readonly lumps: { lag: number; z: number; r: number; k: number }[] = [];
  private readonly shelters: { x: number; z: number; r: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private time = 0;
  private puffIn = 0;
  private struck = false;
  private passed = false;

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const v = world.visuals;
    this.count = this.low ? 32 : 56;
    this.clouds = this.low ? 6 : 12;
    this.snow = this.instanced(v.snowLump, this.ctx.render.materials.snow(), this.count);
    this.snow.visible = false;
    this.powder = this.instanced(v.quad, v.powder, this.clouds, false);
    this.powder.renderOrder = 7;
    this.powder.visible = false;
    for (let i = 0; i < this.count; i++) {
      this.lumps.push({
        lag: this.rng.range(0, 1) ** 1.6 * 9,
        z: (((i + this.rng.next()) / this.count) * 2 - 1) * place.size,
        r: this.rng.range(0.6, 1.9),
        k: this.rng.range(3, 6),
      });
    }
    const rocks = this.instanced(this.low ? v.cragPlain : v.crag, snowyRock(this.ctx.render.materials.rock()), 3);
    for (let i = 0; i < 3; i++) {
      const z = place.z + (i - 1) * place.size * 0.62 + this.rng.range(-2, 2);
      const x = this.ctx.world.pathCenterX(z) + (i % 2 ? 1 : -1) * this.rng.range(2.6, 4.2);
      const r = this.rng.range(1.35, 1.7);
      this.shelters.push({ x, z, r });
      this.q.setFromEuler(this.e.set(this.rng.range(-0.3, 0.3), this.rng.range(0, 6), 0));
      this.m.compose(this.p.set(x, this.ground(x, z) + r * 0.4, z).sub(this.position), this.q, this.s.set(r * 1.15, r * 1.35, r * 1.1));
      rocks.setMatrixAt(i, this.m);
    }
    // Slope-warning poles with a red band at both ends of the zone.
    const parts: THREE.BufferGeometry[] = [];
    for (const end of [-1, 1]) {
      const z = place.z + end * place.size;
      for (const dx of [-5.5, 5.5]) {
        const x = this.ctx.world.pathCenterX(z) + dx;
        const y = this.ground(x, z) - this.position.y;
        const pole = new THREE.CylinderGeometry(0.05, 0.06, 2.6, 6);
        pole.translate(x - this.position.x, y + 1.2, z - this.position.z);
        parts.push(setColor(pole, 0x4a4038));
        const band = new THREE.CylinderGeometry(0.085, 0.085, 0.4, 6);
        band.translate(x - this.position.x, y + 2.1, z - this.position.z);
        parts.push(setColor(band, 0xe0361f));
        const flag = new THREE.BoxGeometry(0.62, 0.36, 0.02);
        flag.translate(x - this.position.x + 0.34, y + 2.32, z - this.position.z);
        parts.push(setColor(flag, 0xf0641e));
      }
    }
    const poles = new THREE.Mesh(this.own(mergeParts(parts)), v.painted);
    poles.castShadow = this.casts;
    this.group.add(poles);
  }

  override spring(): void {
    this.warn(this.p.set(this.position.x + this.place.side * Avalanche.START, this.position.y + 12, this.position.z));
    this.snow.visible = true;
    this.powder.visible = true;
  }

  /** Behind a boulder, on the side away from the slope. */
  private sheltered(x: number, z: number): boolean {
    for (const b of this.shelters) {
      const lee = (b.x - x) * this.place.side;
      if (lee > -0.4 && lee < 4 && Math.abs(z - b.z) < b.r + 0.35) return true;
    }
    return false;
  }

  update(dt: number): void {
    const hero = this.ctx.player.position;
    for (const b of this.shelters) {
      const dx = hero.x - b.x;
      const dz = hero.z - b.z;
      const d = Math.hypot(dx, dz);
      const min = b.r * 0.85 + 0.4;
      if (d < min && d > 0.001) {
        hero.x = b.x + (dx / d) * min;
        hero.z = b.z + (dz / d) * min;
      }
    }
    if (this.phase === 'spent') return;
    if (this.phase === 'idle') {
      if (!this.world.heroActive || Math.abs(hero.z - this.place.z) > this.place.size - 5 || Math.abs(hero.x - this.position.x) > 20) return;
      this.spring();
      this.world.sprung?.(this, hero.x, hero.z);
    }
    this.time += dt;
    this.puffIn -= dt;
    const { side } = this.place;
    const warning = Avalanche.WARNING;
    this.ctx.render.addCameraShake(this.time < warning ? 0.02 + 0.05 * (this.time / warning) : 0.07);
    // The slab creeps while it rumbles, then lets go.
    const front =
      this.time < warning
        ? Avalanche.START - 3 * (this.time / warning) ** 2
        : Avalanche.START - 3 - (this.time - warning) * Avalanche.SPEED;
    const fade = clamp((front + 34) / 10, 0, 1);
    const swell = clamp(this.time / warning, 0.15, 1);
    for (let i = 0; i < this.count; i++) {
      const l = this.lumps[i];
      const x = this.position.x + side * (front + l.lag);
      const z = this.position.z + l.z + Math.sin(this.time * 2 + i) * 0.4;
      const churn = Math.sin(this.time * l.k + i * 1.7);
      const r = l.r * swell * fade * (1 + churn * 0.14) * (1 - l.lag * 0.035);
      this.q.setFromEuler(this.e.set(this.time * l.k * 0.5, i, side * this.time * l.k));
      this.m.compose(this.p.set(x, this.ground(x, z) + r * 0.45 + Math.max(0, churn) * 0.5, z).sub(this.position), this.q, this.s.setScalar(Math.max(0.001, r)));
      this.snow.setMatrixAt(i, this.m);
    }
    this.snow.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < this.clouds; i++) {
      const x = this.position.x + side * (front + ((i * 5) % 7));
      const z = this.position.z + ((i + 0.5) / this.clouds - 0.5) * 2 * this.place.size;
      const size = (5 + 2.5 * Math.sin(this.time * 1.7 + i * 2.1)) * swell * fade;
      this.p.set(x, this.ground(x, z) + size * 0.32, z).sub(this.position);
      this.m.compose(this.p, this.ctx.render.camera.quaternion, this.s.setScalar(Math.max(0.001, size)));
      this.powder.setMatrixAt(i, this.m);
    }
    this.powder.instanceMatrix.needsUpdate = true;
    if (this.puffIn <= 0) {
      this.puffIn = 0.12;
      const across = this.position.z + this.rng.range(-0.8, 0.8) * this.place.size;
      this.puff('avalanchePowder', this.position.x + side * (front + 1), this.ground(this.position.x + side * front, across) + 1.4, across, 4, 3.2 * swell);
      const x = this.position.x + side * front;
      const z = clamp(hero.z + this.rng.range(-9, 9), this.position.z - this.place.size, this.position.z + this.place.size);
      this.puff('avalancheDebris', x, this.ground(x, z) + 0.8, z, 5, 1.3);
    }
    if (this.time >= warning) {
      this.phase = 'active';
      if (!this.struck && this.world.heroActive && Math.abs(hero.z - this.position.z) < this.place.size) {
        const gap = (hero.x - (this.position.x + side * front)) * side;
        if (gap > -0.5 && gap < 4.5 && !this.sheltered(hero.x, hero.z)) {
          if (this.world.hurt(this.damage, 'avalanche', this.p.set(hero.x + side * 2, hero.y + 1, hero.z)) > 0) {
            this.struck = true;
            this.world.chill(12);
            this.world.knock(-side * 8, 3.5, 0);
            this.ctx.render.addCameraShake(0.7);
          }
        }
      }
      if (!this.passed && (hero.x - (this.position.x + side * front)) * side > 3) {
        // The slab has gone by: right past the edge of it, or over the rock the hero hid behind.
        this.passed = true;
        const edge = Math.abs(hero.z - this.position.z) - this.place.size;
        if (!this.struck && this.world.heroActive && Math.abs(hero.x - this.position.x) < 20 && edge < 3 && (edge > 0 || this.sheltered(hero.x, hero.z))) {
          this.world.brush('avalanche', this.p.set(hero.x, hero.y + 1, hero.z - Math.sign(hero.z - this.position.z)));
        }
      }
      if (front < -34) {
        this.phase = 'spent';
        this.snow.visible = false;
        this.powder.visible = false;
      }
    }
  }
}

/** Hanging ice under a frozen arch: it shivers, then drops on whoever is about to pass. */
export class Icicles extends Hazard {
  private static readonly SHIVER = 0.9;
  private readonly mesh: THREE.InstancedMesh;
  private readonly ice: { x: number; z: number; y: number; floor: number; r: number; t: number; fall: number; state: 0 | 1 | 2 | 3 }[] = [];
  private readonly legs: { x: number; z: number; r: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private gap = 0;

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const cos = Math.cos(place.heading);
    const sin = Math.sin(place.heading);
    const span = 5.6;
    const top = 5.4;
    const base = [-1, 1].map((e) => this.ground(this.position.x + e * span * cos, this.position.z - e * span * sin) - this.position.y);
    const arch = new THREE.Mesh(this.own(this.archGeometry(span, top, base[0], base[1])), world.visuals.painted);
    arch.castShadow = this.casts;
    arch.receiveShadow = true;
    this.group.add(arch);
    for (const e of [-1, 1]) this.legs.push({ x: this.position.x + e * span * cos, z: this.position.z - e * span * sin, r: 1.7 });

    const count = 9 + Math.round(place.difficulty * 6);
    this.mesh = this.instanced(world.visuals.icicle, this.ctx.render.materials.ice(), count);
    for (let i = 0; i < count; i++) {
      const u = lerp(-3.7, 3.7, count > 1 ? i / (count - 1) : 0.5) + this.rng.range(-0.25, 0.25);
      const v = this.rng.range(-1.1, 1.1);
      const x = this.position.x + u * cos + v * sin;
      const z = this.position.z - u * sin + v * cos;
      const arc = Math.sin(Math.acos(clamp(-u / span, -1, 1))) ** 0.7 * top;
      this.ice.push({ x, z, y: this.position.y + arc - 0.7, floor: this.ground(x, z), r: this.rng.range(0.85, 1.6), t: 0, fall: 0, state: 0 });
      this.write(i, 0);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** One bowed mass of ice, thick at the feet, with snow lying on top. */
  private archGeometry(span: number, top: number, left: number, right: number): THREE.BufferGeometry {
    const rings = 22;
    const sides = 10;
    const positions: number[] = [];
    const index: number[] = [];
    const wobble = Array.from({ length: 6 }, () => ({ a: this.rng.range(0.6, 2.4), b: this.rng.int(1, 4), p: this.rng.range(0, 6), h: this.rng.range(0.05, 0.13) }));
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const a = Math.PI * t;
      const u = -Math.cos(a) * span;
      const y = Math.sin(a) ** 0.7 * top + lerp(left, right, t) * (1 - Math.sin(a)) - (i === 0 || i === rings ? 0.8 : 0);
      const thick = lerp(1.75, 0.75, Math.sin(a) ** 0.8);
      for (let k = 0; k < sides; k++) {
        const b = (k / sides) * Math.PI * 2;
        let r = thick;
        for (const w of wobble) r += thick * w.h * Math.sin(i * w.a + b * w.b + w.p);
        // Out from the arch and up; flatter underneath where the icicles hang.
        const out = Math.cos(b) * r;
        positions.push(u - Math.cos(a) * out * 0.9, y + Math.sin(a) * out, Math.sin(b) * r * 1.35);
        if (i < rings) {
          const n = (k + 1) % sides;
          const p0 = i * sides + k;
          const p1 = i * sides + n;
          index.push(p0, p1, p0 + sides, p1, p1 + sides, p0 + sides);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const normal = g.attributes.normal;
    const colours = new Float32Array(normal.count * 3);
    const ice = new THREE.Color(0x7fb8d2);
    const snow = new THREE.Color(0xf4f9ff);
    const c = new THREE.Color();
    for (let i = 0; i < normal.count; i++) {
      c.copy(ice).multiplyScalar(0.8 + 0.2 * Math.sin(i * 1.9)).lerp(snow, clamp(normal.getY(i) * 1.6 - 0.1, 0, 1));
      colours.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    g.rotateY(this.place.heading);
    return g;
  }

  private write(i: number, tremble: number): void {
    const c = this.ice[i];
    this.q.setFromEuler(this.e.set(tremble, i, tremble * 0.7));
    this.m.compose(this.p.set(c.x, c.y, c.z).sub(this.position), this.q, this.s.set(c.r, c.r, c.r));
    this.mesh.setMatrixAt(i, this.m);
  }

  update(dt: number): void {
    const hero = this.ctx.player.position;
    const velocity = this.ctx.player.velocity;
    for (const leg of this.legs) {
      const dx = hero.x - leg.x;
      const dz = hero.z - leg.z;
      const d = Math.hypot(dx, dz);
      const min = leg.r + 0.35;
      if (d < min && d > 0.001) {
        hero.x = leg.x + (dx / d) * min;
        hero.z = leg.z + (dz / d) * min;
      }
    }
    if (this.phase === 'spent') return;
    this.gap -= dt;
    const active = this.world.heroActive;
    // Aims where the hero will be, so a steady runner has to react to the shiver.
    const aimX = hero.x + clamp(velocity.x, -9, 9) * Icicles.SHIVER;
    const aimZ = hero.z + clamp(velocity.z, -9, 9) * Icicles.SHIVER;
    let changed = false;
    let hanging = 0;
    for (let i = 0; i < this.ice.length; i++) {
      const c = this.ice[i];
      if (c.state === 3) continue;
      if (c.state === 0) {
        hanging++;
        if (active && this.gap <= 0 && (Math.hypot(aimX - c.x, aimZ - c.z) < 1.1 || Math.hypot(hero.x - c.x, hero.z - c.z) < 0.9)) {
          c.state = 1;
          this.gap = 0.16;
          this.warn(this.p.set(c.x, c.y, c.z));
          this.world.marks.add(c.x, c.floor, c.z, 0.85, Icicles.SHIVER + 0.5);
          this.puff('snowPuff', c.x, c.y, c.z, 3, 0.4);
        }
        continue;
      }
      changed = true;
      if (c.state === 1) {
        c.t += dt;
        this.write(i, Math.sin(c.t * 60) * 0.09);
        if (c.t >= Icicles.SHIVER) {
          c.state = 2;
          this.phase = 'active';
        }
        continue;
      }
      c.fall += GRAVITY * dt;
      c.y -= c.fall * dt;
      const tip = c.y - 1.3 * c.r;
      if (active && tip < hero.y + 1.6 && c.y > hero.y && Math.hypot(hero.x - c.x, hero.z - c.z) < 0.62) {
        if (this.world.hurt(this.damage, 'icicles', this.p.set(c.x, c.y, c.z)) > 0) {
          this.shatter(i, hero.y + 1.4);
          this.ctx.render.addCameraShake(0.35);
          continue;
        }
      }
      if (tip <= c.floor) {
        this.shatter(i, c.floor + 0.1);
        if (active && isNearMiss(Math.hypot(hero.x - c.x, hero.z - c.z), 0.62, 0.7)) this.world.brush('icicles', this.p.set(c.x, c.floor + 0.6, c.z));
      }
      else this.write(i, 0);
    }
    if (changed) this.mesh.instanceMatrix.needsUpdate = true;
    if (hanging === 0 && !changed) this.phase = 'spent';
  }

  private shatter(i: number, y: number): void {
    const c = this.ice[i];
    c.state = 3;
    hideInstance(this.mesh, i);
    this.puff('iceShards', c.x, y, c.z, 9, c.r * 0.8);
  }
}
