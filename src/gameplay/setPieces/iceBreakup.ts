/** The lake ice gives way behind the hero, plate by plate, and has already split in places ahead. */
import * as THREE from 'three';
import { clamp } from '../../core/noise';
import { hideInstance, mergeParts } from '../visuals';
import { ICE } from './plan';
import { SetPiece } from './piece';

const COLUMNS = 7;
const WIDTH = 2.5;
const SLUSH = new THREE.Color(0x9fd4e4);
const colour = new THREE.Color();

export class IceBreakup extends SetPiece {
  override readonly sources = ['thinIce'] as const;
  private plates!: THREE.InstancedMesh;
  private water!: THREE.Mesh;
  private rows = 0;
  private readonly broken: number[] = [];
  private gaps: number[] = [];
  private gapWater!: THREE.Mesh;
  private front = 0;
  private hold = 0;
  private crackIn = 0;
  private readonly exit = new THREE.Vector3();

  override build(): void {
    const { plan } = this;
    const { visuals } = this.world;
    this.rows = Math.ceil((plan.end - plan.z) / ICE.row);
    const n = this.rows * COLUMNS;
    this.plates = this.instanced(visuals.plate, this.ctx.render.materials.ice(), n);
    for (let i = 0; i < n; i++) hideInstance(this.plates, i);
    this.broken.length = 0;
    for (let r = 0; r < this.rows; r++) this.broken.push(-1);
    const span = plan.end - plan.z;
    this.gaps = (plan.difficulty > 0.5 ? [0.36, 0.58, 0.8] : [0.45, 0.76]).map((t) => plan.z + span * t);
    // Open water, revealed row by row as the ice goes.
    this.water = this.sheet(Array.from({ length: this.rows }, (_, r) => ({ z: plan.z + (r + 0.5) * ICE.row, half: ICE.row / 2 + 0.02 })), (COLUMNS * WIDTH) / 2);
    this.water.geometry.setDrawRange(0, 0);
    this.gapWater = this.sheet(this.gaps.map((z) => ({ z, half: ICE.gapHalf })), 9, 0.3);
    this.gapWater.visible = this.water.visible = false;
  }

  /** Dark water lying on the lake, one ragged strip per row. */
  private sheet(rows: { z: number; half: number }[], halfWidth: number, ragged = 0): THREE.Mesh {
    const parts: THREE.BufferGeometry[] = [];
    for (const row of rows) {
      const g = new THREE.PlaneGeometry(halfWidth * 2, row.half * 2, 14, ragged ? 4 : 1);
      g.rotateX(-Math.PI / 2);
      const p = g.attributes.position;
      const cx = this.centre(row.z);
      const colours = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const end = Math.abs(p.getX(i)) / halfWidth;
        const x = cx + p.getX(i) * (end > 0.95 ? 0.9 + 0.12 * Math.sin(row.z * 3.1 + p.getX(i)) : 1);
        const edge = p.getZ(i) / row.half;
        const taper = 1 - (Math.abs(p.getX(i)) / halfWidth) ** 4 * (ragged ? 0.9 : 0);
        const z = row.z + edge * (row.half * taper + ragged * Math.sin(x * 2.3 + edge) * 0.35);
        // Slush at the rim, black depth in the middle.
        colour.set(ragged ? 0x0a3547 : 0x06222e).lerp(SLUSH, ragged ? Math.abs(edge) ** 6 * 0.75 : end > 0.95 ? 0.5 : 0);
        colours.set([colour.r, colour.g, colour.b], i * 3);
        p.setXYZ(i, x, this.ground(x, z) + 0.05, z);
      }
      g.computeVertexNormals();
      g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
      parts.push(g);
    }
    const mesh = new THREE.Mesh(this.own(mergeParts(parts)), this.world.visuals.glaze);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    this.group.add(mesh);
    return mesh;
  }

  start(): void {
    const hero = this.ctx.player.position;
    this.front = hero.z - ICE.behind;
    this.gapWater.visible = this.water.visible = true;
    for (const z of this.gaps) {
      const x = this.centre(z);
      this.puff('iceShards', x, this.ground(x, z) + 0.2, z, 16, 1.2);
      this.puff('splash', x, this.ground(x, z) + 0.1, z, 12);
      this.world.marks.add(x, this.ground(x, z), z, 1.5, 6);
    }
    this.ctx.events.emit('hazard:triggered', { kind: 'thinIce', position: hero.clone() });
    this.ctx.render.addCameraShake(0.45);
  }

  step(dt: number): boolean {
    this.time += dt;
    this.hold -= dt;
    const { plan } = this;
    const hero = this.ctx.player.position;
    if (this.time > ICE.warning && this.hold <= 0) this.front += ICE.speed * dt;
    this.crackIn -= dt;
    let shown = 0;
    for (let r = 0; r < this.rows; r++) {
      const z = plan.z + (r + 0.5) * ICE.row;
      if (this.front < z + ICE.row / 2) break;
      shown = r + 1;
      const first = this.broken[r] < 0;
      if (first) {
        this.broken[r] = this.time;
        const x = this.centre(z) + this.rng.range(-5, 5);
        this.puff('iceShards', x, this.ground(x, z) + 0.2, z, 12, 1.1);
        this.puff('splash', x, this.ground(x, z) + 0.1, z, 10);
        this.ctx.render.addCameraShake(0.2 * clamp(1 - (hero.z - z) / 25, 0.2, 1));
      }
      const age = this.time - this.broken[r];
      if (age > 7 && !first) continue;
      for (let c = 0; c < COLUMNS; c++) {
        const i = r * COLUMNS + c;
        const k = i * 1.93;
        const x = this.centre(z) + (c - (COLUMNS - 1) / 2) * WIDTH + Math.sin(k) * 0.25;
        const tilt = Math.min(1, age * 1.4) * (0.22 + 0.2 * Math.sin(k * 3));
        const sink = Math.max(0, age - 1.2 - (c % 3) * 0.5) * 0.12;
        this.q.setFromEuler(this.e.set(Math.sin(this.time * 1.6 + k) * 0.1 + tilt * Math.cos(k), Math.sin(k) * 0.35, tilt * Math.sin(k * 1.3)));
        this.m.compose(this.p.set(x, this.ground(x, z) + 0.12 - sink, z + Math.cos(k) * 0.2), this.q, this.s.set(1.45, 3.2, 1.38));
        if (sink > 0.7) hideInstance(this.plates, i);
        else this.plates.setMatrixAt(i, this.m);
      }
    }
    this.plates.instanceMatrix.needsUpdate = true;
    this.water.geometry.setDrawRange(0, shown * 14 * 2 * 3);
    if (this.crackIn <= 0) {
      this.crackIn = 0.3;
      const x = hero.x + this.rng.range(-3, 3);
      this.puff('iceShards', x, this.ground(x, hero.z - 2) + 0.1, hero.z - 2, 4, 0.5);
    }
    const gap = hero.z - this.front;
    this.danger = clamp(1 - gap / 12, 0.25, 0.9);
    const beside = Math.abs(hero.x - this.centre(hero.z));
    if (this.world.heroActive && this.ctx.player.grounded && this.hold <= 0 && beside < (COLUMNS * WIDTH) / 2) {
      for (const z of this.gaps) {
        const off = Math.abs(hero.z - z);
        if (off < ICE.gapHalf - 0.15 && beside < 8 && this.time > 1) return this.plunge(z + ICE.gapHalf + 1.3);
      }
      if (gap < -0.3 && gap > -14) return this.plunge(Math.min(this.front + 9, plan.end + 1));
    }
    return hero.z > plan.end || beside > 18 || this.time > 40;
  }

  /** Into the water and out again further on: it costs health and warmth, never the way forward. */
  private plunge(z: number): boolean {
    const hero = this.ctx.player.position;
    this.caught = true;
    // Never out of one hole into the next.
    for (const g of this.gaps) if (Math.abs(g - z) < ICE.gapHalf + 1) z = g + ICE.gapHalf + 1.3;
    this.exit.set(this.centre(z), 0, z);
    this.exit.y = this.ground(this.exit.x, z);
    this.puff('splash', hero.x, hero.y + 0.2, hero.z, 28, 1.4);
    this.puff('iceShards', hero.x, hero.y + 0.3, hero.z, 14);
    this.hold = 2.2;
    this.world.chill(20);
    this.world.fallIn(ICE.damage, 'thinIce', this.exit);
    return false;
  }
}
