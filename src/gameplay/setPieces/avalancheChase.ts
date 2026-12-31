/** The slope lets go behind the hero: a wall of snow comes down the valley, and the only cover is ahead. */
import * as THREE from 'three';
import { clamp } from '../../core/noise';
import { hideInstance, mergeParts, setColor, snowyRock } from '../visuals';
import { AVALANCHE } from './plan';
import { SetPiece } from './piece';

const FLAGS = [0x2f6fae, 0xf2efe6, 0xc9402e, 0x3f8f4e, 0xe0b02c];

export class AvalancheChase extends SetPiece {
  override readonly sources = ['avalanche'] as const;
  private snow!: THREE.InstancedMesh;
  private powder!: THREE.InstancedMesh;
  private debris!: THREE.InstancedMesh;
  private beacon!: THREE.InstancedMesh;
  private lumps: { u: number; lag: number; r: number; k: number; wide: number; x: number; y: number }[] = [];
  private rocks: { x: number; z: number; r: number }[] = [];
  private boulders: { x: number; z: number; y: number; vy: number; v: number; r: number; at: number; angle: number }[] = [];
  private beat = 0;
  private originZ = 0;
  private puffIn = 0;
  private passed = false;
  private marked = 0;

  override build(): void {
    const { visuals } = this.world;
    const { low } = this;
    const { safeX, safeZ } = this.plan;
    const natural = this.plan.natural === true;
    const rock = natural ? null : this.instanced(low ? visuals.cragPlain : visuals.crag, snowyRock(this.ctx.render.materials.rock()), 6);
    const lay = (i: number, x: number, z: number, r: number, tall: number) => {
      this.q.setFromEuler(this.e.set(this.rng.range(-0.2, 0.2), this.rng.range(0, 6), this.rng.range(-0.15, 0.15)));
      this.m.compose(this.p.set(x, this.ground(x, z) + r * 0.35, z), this.q, this.s.set(r, r * tall, r * 0.9));
      rock?.setMatrixAt(i, this.m);
    };
    // Two leaning outcrops with a gap to run through, and smaller ones at their feet.
    if (!natural) [-1, 1].forEach((side, i) => {
      const x = safeX + side * 3.9;
      const r = 2.45 + this.rng.range(-0.1, 0.15);
      this.rocks.push({ x, z: safeZ, r });
      lay(i, x, safeZ, r, 1.5);
      lay(2 + i, x + side * 2.4, safeZ + 0.6, 1.5, 1.1);
      lay(4 + i, x + side * 0.6, safeZ - 2.3, 0.75, 0.9);
    });
    // Prayer flags strung over the gap: the one bright thing on the slope.
    const parts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const pole = new THREE.CylinderGeometry(0.05, 0.07, 5.4, 6);
      pole.translate(side * 1.75, 2.6, -0.4);
      parts.push(setColor(pole, 0x5a4634));
    }
    for (let i = 0; i < 9; i++) {
      const t = (i + 0.5) / 9;
      const flag = new THREE.BoxGeometry(0.3, 0.36, 0.02);
      flag.rotateY(((i * 37) % 5) * 0.12 - 0.25);
      flag.translate((t - 0.5) * 3.5, 5.0 - Math.sin(Math.PI * t) * 0.6, -0.4);
      parts.push(setColor(flag, FLAGS[i % 5]));
    }
    const gate = new THREE.Mesh(this.own(mergeParts(parts)), visuals.painted);
    // Beside the world's rock the flags stand on the trail side of it.
    const gateX = natural ? safeX - this.plan.side * 3.4 : safeX;
    gate.position.set(gateX, this.ground(gateX, safeZ), safeZ);
    gate.castShadow = !low;
    this.group.add(gate);
    this.beacon = this.instanced(visuals.quad, visuals.halo, 2, false);
    for (let i = 0; i < 2; i++) this.beacon.setColorAt(i, new THREE.Color(i ? 0xffa64a : 0x7a4a18));
    this.beacon.visible = false;

    const count = low ? 40 : 84;
    this.snow = this.instanced(visuals.boulder, this.ctx.render.materials.snow(), count);
    // Every other lump is part of the rolling wall: broad, low masses that overlap from side to side.
    const wall = Math.floor(count / 2);
    for (let i = 0; i < wall; i++) {
      this.lumps.push({ u: ((i + this.rng.range(0.2, 0.8)) / wall) * 2 - 1, lag: this.rng.range(1.8, 5.5), r: this.rng.range(1.3, 2.3), k: this.rng.range(1.1, 2.2), wide: this.rng.range(1.5, 2.2), x: 0, y: 0 });
    }
    for (let i = wall; i < count; i++) {
      this.lumps.push({
        u: ((i - wall + this.rng.next()) / (count - wall)) * 2 - 1,
        lag: this.rng.next() ** 1.5 * 4 - 0.6,
        r: 0.14 + this.rng.next() ** 2 * 0.5,
        k: this.rng.range(2.5, 5),
        wide: 0,
        x: 0,
        y: 0,
      });
    }
    this.powder = this.instanced(visuals.quad, visuals.powder, low ? 9 : 26, false);
    this.powder.renderOrder = 7;
    this.debris = this.instanced(low ? visuals.pebble : visuals.boulder, this.ctx.render.materials.rock(), 7);
    for (let i = 0; i < 7; i++) {
      this.boulders.push({ x: 0, z: 0, y: 0, vy: 0, v: 0, r: this.rng.range(0.35, 0.85), at: AVALANCHE.warning + 0.5 + i * 0.85, angle: 0 });
      hideInstance(this.debris, i);
    }
    this.snow.visible = this.powder.visible = this.debris.visible = false;
  }

  start(): void {
    const hero = this.ctx.player.position;
    this.originZ = hero.z;
    this.snow.visible = this.powder.visible = this.debris.visible = this.beacon.visible = true;
    const z = hero.z - AVALANCHE.behind;
    const target = new THREE.Vector3(this.centre(z), this.ground(this.centre(z), z) + 5, z);
    this.ctx.events.emit('hazard:triggered', { kind: 'avalanche', position: target.clone() });
    this.ctx.events.emit('thrill:cinematic', { kind: 'setPiece', target, seconds: AVALANCHE.look });
    this.ctx.render.addCameraShake(0.55);
  }

  override idle(): void {
    for (const r of this.rocks) this.solid(r.x, r.z, r.r * 0.86 + 0.4);
  }

  /** Behind the outcrops, on the side away from the wall. */
  sheltered(x: number, z: number): boolean {
    const { safeX, safeZ } = this.plan;
    return z > safeZ - 0.6 && z < safeZ + 8 && Math.abs(x - safeX) < (this.plan.natural ? 5.4 : 6.6);
  }

  private frontAt(t: number): number {
    const from = this.originZ - AVALANCHE.behind;
    return t < AVALANCHE.warning ? from + 3 * (t / AVALANCHE.warning) ** 2 : from + 3 + (t - AVALANCHE.warning) * AVALANCHE.speed;
  }

  step(dt: number): boolean {
    this.time += dt;
    const hero = this.ctx.player.position;
    const front = this.frontAt(this.time);
    const gap = hero.z - front;
    const { safeX, safeZ } = this.plan;
    const over = clamp((safeZ + 46 - front) / 16, 0, 1);
    this.danger = this.passed ? this.danger * 0.96 : clamp(1 - gap / 60, 0.35, 1);
    this.ctx.render.addCameraShake((this.passed ? 0.03 : 0.035 + 0.09 * clamp(1 - gap / 45, 0, 1)) * Math.min(1, dt * 60) * over);

    this.beat++;
    const swell = clamp(this.time / AVALANCHE.warning, 0.2, 1);
    for (let i = 0; i < this.lumps.length; i++) {
      const l = this.lumps[i];
      const z = front - l.lag;
      // The ground under each is looked up every third frame: the wall moves a metre in that time.
      if ((i + this.beat) % 3 === 0 || this.beat < 2) {
        l.x = this.centre(z) + l.u * AVALANCHE.halfWidth;
        // The wall parts round the outcrops.
        if (Math.abs(z - safeZ - 3) < 7 && Math.abs(l.x - safeX) < 7) l.x = safeX + Math.sign(l.x - safeX || 1) * 7.4;
        l.y = this.ground(l.x, z);
      }
      const { x, y } = l;
      const churn = Math.sin(this.time * l.k + i * 1.7);
      const r = l.r * swell * over * (1 + churn * 0.16);
      const size = Math.max(0.001, r);
      if (l.wide) {
        // The masses heave and lean forward; the small stuff tumbles down their face.
        this.q.setFromEuler(this.e.set(0.35 + churn * 0.25, i * 2.4, 0));
        this.m.compose(this.p.set(x, y + r * 0.25, z), this.q, this.s.set(size * l.wide, size, size * l.wide));
      } else {
        this.q.setFromEuler(this.e.set(this.time * l.k, i, this.time * 0.6));
        this.m.compose(this.p.set(x, y + r * 0.5 + Math.max(0, churn) * 1.5, z), this.q, this.s.setScalar(size));
      }
      this.snow.setMatrixAt(i, this.m);
    }
    this.snow.instanceMatrix.needsUpdate = true;
    const clouds = this.powder.count;
    for (let i = 0; i < clouds; i++) {
      const u = ((i * 0.618) % 1) * 2 - 1;
      const tier = i % 3;
      const z = front + 2.4 - ((i * 5) % 9) - tier * 1.5;
      let x = this.centre(z) + u * AVALANCHE.halfWidth;
      if (this.sheltered(hero.x, hero.z) && Math.abs(x - hero.x) < 5) x += x < hero.x ? -5 : 5;
      const size = (7 + tier * 2.5 + 3 * Math.sin(this.time * (1.1 + (i % 5) * 0.13) + i * 2.1)) * swell * over;
      this.m.compose(this.p.set(x, this.ground(x, z) + size * (0.26 + tier * 0.27), z), this.turned(i, 0.25), this.s.setScalar(Math.max(0.001, size)));
      this.powder.setMatrixAt(i, this.m);
    }
    this.powder.instanceMatrix.needsUpdate = true;
    this.throwDebris(dt, front);
    this.showBeacon();

    this.puffIn -= dt;
    if (this.puffIn <= 0 && over > 0.2) {
      // The front boils: a cloud and flying lumps at a new place along it each time.
      this.puffIn = 0.16;
      const at = front + this.rng.range(0, 3);
      const along = this.centre(at) + this.rng.range(-0.8, 0.8) * AVALANCHE.halfWidth;
      if (!this.sheltered(hero.x, hero.z) || Math.abs(along - hero.x) > 5) {
        this.puff('avalanchePowder', along, this.ground(along, at) + 1.5, at, this.low ? 5 : 9, 4.4 * swell);
        if (this.rng.chance(0.4)) this.puff('avalancheDebris', along, this.ground(along, at) + 1, at, 6, 1.6);
      }
      if (this.time < AVALANCHE.warning) return front > safeZ + 46;
      // Spindrift blown ahead of the wall whips past the hero.
      const x = hero.x + this.rng.range(-7, 7);
      const z = Math.min(front + 6, hero.z + 4);
      this.puff('snowPuff', x, this.ground(x, z) + this.rng.range(0.5, 2.5), z, 4, 2);
    }

    if (!this.passed && front >= hero.z - 0.5) {
      this.passed = true;
      if (this.world.heroActive && !this.sheltered(hero.x, hero.z)) this.sweep();
      else if (this.sheltered(hero.x, hero.z)) this.world.brush('avalanche', this.p.set(hero.x, hero.y + 1, hero.z - 2));
    }
    return front > safeZ + 46;
  }

  /** Caught: thrown along with the snow and put down past the outcrops, never killed outright. */
  private sweep(): void {
    const hero = this.ctx.player.position;
    this.caught = true;
    const z = Math.max(hero.z + 16, this.plan.safeZ + 9);
    const to = new THREE.Vector3(this.centre(z), 0, z);
    to.y = this.ground(to.x, z);
    this.ctx.render.addCameraShake(1);
    this.puff('snowPuff', hero.x, hero.y + 1, hero.z, 30, 2.4);
    this.world.chill(18);
    this.world.fallIn(Math.min(AVALANCHE.damage, this.ctx.vitals.maxHealth * AVALANCHE.share), 'avalanche', to, clamp((z - hero.z) / 16, 1, 2.6));
  }

  /** Boulders overtake on both sides. They keep a lane beside the hero: all noise and no blame. */
  private throwDebris(dt: number, front: number): void {
    const hero = this.ctx.player.position;
    for (let i = 0; i < this.boulders.length; i++) {
      const b = this.boulders[i];
      if (this.time < b.at || b.r <= 0) continue;
      if (b.v === 0) {
        b.v = AVALANCHE.speed + this.rng.range(3, 6);
        b.z = Math.max(front, hero.z - 26);
        b.x = hero.x + (i % 2 ? 1 : -1) * this.rng.range(2.1, 4.8);
        b.y = this.ground(b.x, b.z) + 2;
      }
      b.z += b.v * dt;
      b.vy -= 20 * dt;
      b.y += b.vy * dt;
      b.angle += dt * 7;
      const side = Math.sign(b.x - hero.x) || 1;
      const room = b.r + 1.1;
      if (Math.abs(b.z - hero.z) < 5 && Math.abs(b.x - hero.x) < room) b.x = hero.x + side * room;
      const floor = this.ground(b.x, b.z) + b.r * 0.8;
      if (b.y < floor) {
        b.y = floor;
        b.vy = this.rng.range(3, 7);
        this.puff('snowPuff', b.x, floor, b.z, 6, 1.2);
      }
      if (b.z > hero.z + 45) {
        b.r = 0;
        hideInstance(this.debris, i);
        continue;
      }
      this.q.setFromEuler(this.e.set(b.angle, i, 0));
      this.m.compose(this.p.set(b.x, b.y, b.z), this.q, this.s.setScalar(b.r));
      this.debris.setMatrixAt(i, this.m);
    }
    this.debris.instanceMatrix.needsUpdate = true;
  }

  private showBeacon(): void {
    const { safeX, safeZ } = this.plan;
    const y = this.ground(safeX, safeZ);
    const beat = 1 + 0.2 * Math.sin(this.time * 6);
    for (let i = 0; i < 2; i++) {
      this.m.compose(this.p.set(safeX, y + (i ? 5 : 3.2), safeZ - 0.6), this.ctx.render.camera.quaternion, this.s.setScalar(this.passed ? 0.001 : (i ? 2.2 : 9) * beat));
      this.beacon.setMatrixAt(i, this.m);
    }
    this.beacon.instanceMatrix.needsUpdate = true;
    if (this.time > this.marked && !this.passed) {
      this.marked = this.time + 1.5;
      this.world.marks.add(safeX, this.ground(safeX, safeZ + 3), safeZ + 3, 2.2, 1.6, true);
    }
  }
}
