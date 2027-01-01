/** Obstacles that open under the hero: crevasse, thin ice and the rope bridge. */
import * as THREE from 'three';
import { clamp, lerp } from '../../core/noise';
import { MIN_WARNING, VITALS } from '../balance';
import { BRIDGE } from '../setPieces/plan';
import type { HazardPlacement } from '../layout';
import { hideInstance, mergeParts, setColor } from '../visuals';
import { Hazard, type HazardWorld } from './hazard';

const colour = new THREE.Color();
/** No camera looks at this layer. */
const HIDDEN_LAYER = 31;

/** Collects quads with colours, then becomes one geometry. */
class QuadBuilder {
  private readonly p: number[] = [];
  private readonly c: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], ca: number, cb = ca, cc = cb, cd = ca): void {
    for (const [v, col] of [[a, ca], [b, cb], [c, cc], [a, ca], [c, cc], [d, cd]] as [number[], number][]) {
      this.p.push(v[0], v[1], v[2]);
      colour.set(col);
      this.c.push(colour.r, colour.g, colour.b);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeVertexNormals();
    return g;
  }
}

/** A long crack across the trail: outline along local X, crossing along local Z. */
class Crack {
  readonly n: number;
  readonly along: number[] = [];
  readonly offset: number[] = [];
  readonly half: number[] = [];
  readonly cos: number;
  readonly sin: number;

  constructor(private readonly h: Hazard, readonly length: number, width: number, ragged: number, blunt: boolean) {
    this.n = Math.max(6, Math.round(length / 0.9));
    this.cos = Math.cos(h.place.heading);
    this.sin = Math.sin(h.place.heading);
    for (let i = 0; i <= this.n; i++) {
      const t = i / this.n;
      this.along.push((t - 0.5) * length);
      this.offset.push(h.rng.range(-ragged, ragged));
      const taper = blunt ? Math.min(1, 6 * Math.min(t, 1 - t) + 0.35) : Math.sin(Math.PI * clamp(t, 0.02, 0.98)) ** 0.6;
      this.half.push((width / 2) * taper * h.rng.range(0.88, 1.12));
    }
    if (!blunt) this.half[0] = this.half[this.n] = 0.05;
  }

  /** Local (along, across) to a point relative to the group, on the ground plus `lift`. */
  at(u: number, v: number, lift: number): number[] {
    const x = u * this.cos + v * this.sin;
    const z = -u * this.sin + v * this.cos;
    const { position } = this.h;
    return [x, this.h['ctx'].world.heightAt(position.x + x, position.z + z) - position.y + lift, z];
  }

  local(x: number, z: number, out: { u: number; v: number }): void {
    const dx = x - this.h.position.x;
    const dz = z - this.h.position.z;
    out.u = dx * this.cos - dz * this.sin;
    out.v = dx * this.sin + dz * this.cos;
  }

  /** How far inside the crack a local point is, in metres; negative outside. */
  inside(u: number, v: number): number {
    const t = ((u + this.length / 2) / this.length) * this.n;
    if (t < 0 || t > this.n) return -Math.abs(v) - 0.01;
    const i = Math.min(this.n - 1, Math.floor(t));
    const f = t - i;
    return lerp(this.half[i], this.half[i + 1], f) - Math.abs(v - lerp(this.offset[i], this.offset[i + 1], f));
  }

  /** The opening, for the chasm material, which shades what lies below it. */
  opening(wall: number): THREE.BufferGeometry {
    const b = new QuadBuilder();
    const data: number[] = [];
    const heading = this.h.place.heading;
    for (let i = 0; i < this.n; i++) {
      const [l0, r0, r1, l1] = this.lips(i, 0.03, 0);
      b.quad(l0, r0, r1, l1, wall);
      const h0 = this.half[i];
      const h1 = this.half[i + 1];
      const a = [this.along[i], -h0, h0, heading];
      const e = [this.along[i], h0, h0, heading];
      const c = [this.along[i + 1], h1, h1, heading];
      const d = [this.along[i + 1], -h1, h1, heading];
      data.push(...a, ...e, ...c, ...a, ...c, ...d);
    }
    const g = b.build();
    // Quads run left, right along the crack; light them as if they faced up.
    const normal = g.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
    g.setAttribute('crack', new THREE.Float32BufferAttribute(data, 4));
    return g;
  }

  lips(i: number, lift: number, grow: number): [number[], number[], number[], number[]] {
    const a = this.along, o = this.offset, h = this.half;
    return [
      this.at(a[i], o[i] - h[i] - grow, lift), this.at(a[i], o[i] + h[i] + grow, lift),
      this.at(a[i + 1], o[i + 1] + h[i + 1] + grow, lift), this.at(a[i + 1], o[i + 1] - h[i + 1] - grow, lift),
    ];
  }

  /** A raised, broken rim on both sides. */
  rim(width: number, lift: number, inner: number, outer: number): THREE.BufferGeometry {
    const b = new QuadBuilder();
    // Broken, not laid: every stretch stands a little higher or lower, wider or narrower, darker or lighter.
    const wide = this.along.map(() => width * this.h.rng.range(0.45, 1.3));
    const wide2 = this.along.map(() => width * this.h.rng.range(0.45, 1.3));
    const high = this.along.map(() => lift * this.h.rng.range(0.2, 1.5));
    const shade = (c: number, k: number) => colour.set(c).multiplyScalar(k).getHex();
    for (let i = 0; i < this.n; i++) {
      const j = i + 1;
      const { along: a, offset: o, half: h } = this;
      const l0 = this.at(a[i], o[i] - h[i], high[i]), l1 = this.at(a[j], o[j] - h[j], high[j]);
      const r0 = this.at(a[i], o[i] + h[i], high[j]), r1 = this.at(a[j], o[j] + h[j], high[(j + 1) % high.length]);
      const ol0 = this.at(a[i], o[i] - h[i] - wide[i], -0.03), ol1 = this.at(a[j], o[j] - h[j] - wide[j], -0.03);
      const or0 = this.at(a[i], o[i] + h[i] + wide2[i], -0.03), or1 = this.at(a[j], o[j] + h[j] + wide2[j], -0.03);
      const k = this.h.rng.range(0.82, 1);
      const q = this.h.rng.range(0.82, 1);
      b.quad(l0, l1, ol1, ol0, shade(inner, k), shade(inner, k), shade(outer, k), shade(outer, k));
      b.quad(r0, r1, or1, or0, shade(inner, q), shade(inner, q), shade(outer, q), shade(outer, q));
    }
    return b.build();
  }

  /** A sheet closing the opening. */
  cover(lift: number, colourA: number, colourB: number): THREE.BufferGeometry {
    const b = new QuadBuilder();
    for (let i = 0; i < this.n; i++) {
      const [l0, r0, r1, l1] = this.lips(i, lift, 0.12);
      const c0 = this.at(this.along[i], this.offset[i], lift - 0.1);
      const c1 = this.at(this.along[i + 1], this.offset[i + 1], lift - 0.1);
      b.quad(l0, l1, c1, c0, colourA, colourA, colourB, colourB);
      b.quad(c0, c1, r1, r0, colourB, colourB, colourA, colourA);
    }
    return b.build();
  }
}

function addMesh(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, order = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = order;
  mesh.receiveShadow = order === 0;
  group.add(mesh);
  return mesh;
}

/** Opens in snow. Some are plain to see; some lie under a snow cover that sags, then breaks. */
export class Crevasse extends Hazard {
  private readonly crack: Crack;
  private readonly coverMesh: THREE.Mesh | null = null;
  private readonly p = { u: 0, v: 0 };
  private readonly exit = new THREE.Vector3();
  private side = -1;
  private covered: boolean;
  private rest = 0;

  override spring(): void {
    this.warn();
  }

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const v = world.visuals;
    this.crack = new Crack(this, place.size * 2, this.rng.range(2.1, 2.7), 0.28, false);
    // In the ruins and the valley the ground itself has split: bare earth and paving, not snow.
    const biome = this.ctx.world.biomeAt(place.x, place.z);
    const icy = biome === 'glacier';
    addMesh(this.group, this.own(this.crack.opening(icy ? 0x2f86b8 : 0x6e6456)), v.chasm, 1);
    addMesh(this.group, this.own(this.crack.rim(0.5, 0.09, icy ? 0xe6eef6 : 0x8d8577, icy ? 0xc6d6e4 : 0x6f685c)), v.ground, 3);
    this.covered = place.hidden;
    if (place.hidden) this.coverMesh = addMesh(this.group, this.own(this.crack.cover(0.09, icy ? 0xe2ebf4 : 0x968d7e, icy ? 0xb4cadd : 0x6b6357)), v.cover, 4);
  }

  update(dt: number): void {
    const hero = this.ctx.player.position;
    this.rest -= dt;
    this.warnedFor += dt;
    this.crack.local(hero.x, hero.z, this.p);
    const depth = this.crack.inside(this.p.u, this.p.v);
    if (depth < -0.2) this.side = this.p.v >= 0 ? 1 : -1;
    const active = this.world.heroActive;
    if (this.phase === 'idle') {
      if (!active) return;
      const reach = this.covered ? 4.2 : 7;
      if (Math.abs(this.p.v) < reach && Math.abs(this.p.u) < this.crack.length / 2 + 0.5) {
        this.warn();
        // Under snow it opens for everyone; an open one is plain to see anyway.
        if (this.covered) this.world.sprung?.(this, hero.x, hero.z);
        this.puff('snowPuff', hero.x + this.crack.sin * -this.p.v, this.position.y + 0.1, hero.z + this.crack.cos * -this.p.v, 6, 0.6);
      }
      return;
    }
    if (this.covered && this.coverMesh) {
      const t = this.warnedFor / 0.9;
      this.coverMesh.position.y = -0.22 * t * t - 0.03 * Math.abs(Math.sin(t * 22));
      if (t < 1) return;
      this.covered = false;
      this.coverMesh.visible = false;
      this.phase = 'active';
      this.ctx.render.addCameraShake(0.3);
      for (let i = 1; i < this.crack.n; i += 2) {
        const at = this.crack.at(this.crack.along[i], 0, 0);
        this.puff('snowPuff', this.position.x + at[0], this.position.y + at[1], this.position.z + at[2], 5, 1.1);
      }
    }
    if (active && this.rest <= 0 && depth > 0.22 && this.ctx.player.grounded && this.warnedFor >= MIN_WARNING) {
      this.phase = 'active';
      this.rest = 2;
      const at = this.crack.at(clamp(this.p.u, -this.crack.length / 2, this.crack.length / 2), this.side * 2.5, 0);
      this.exit.set(this.position.x + at[0], this.position.y + at[1], this.position.z + at[2]);
      this.puff('snowPuff', hero.x, hero.y, hero.z, 14, 1.2);
      this.puff('iceShards', hero.x, hero.y, hero.z, 8);
      this.world.fallIn(this.damage, 'crevasse', this.exit);
    }
  }
}

/** Frozen water that cracks under the hero, then gives way. */
export class ThinIce extends Hazard {
  private readonly radius: number;
  private readonly cracks: THREE.Mesh;
  private readonly water: THREE.Mesh;
  private readonly shards: THREE.InstancedMesh;
  private readonly crackCount: number;
  private readonly exit = new THREE.Vector3();
  private readonly holeAt = new THREE.Vector3();
  private progress = 0;
  private stage = 0;
  private static readonly m = new THREE.Matrix4();
  private static readonly q = new THREE.Quaternion();
  private static readonly s = new THREE.Vector3();
  private static readonly p = new THREE.Vector3();
  private static readonly e = new THREE.Euler();

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const v = world.visuals;
    this.radius = place.size;
    addMesh(this.group, this.own(this.patch()), v.lakeIce, 1);

    // Radial cracks with branches, ordered from the middle outwards so a draw range grows them.
    const b = new QuadBuilder();
    const rays = 9;
    const rings = 7;
    const heading = Array.from({ length: rays }, (_, i) => (i / rays) * Math.PI * 2 + this.rng.range(-0.25, 0.25));
    const from = heading.map(() => [0, 0]);
    for (let r = 1; r <= rings; r++) {
      for (let i = 0; i < rays; i++) {
        heading[i] += this.rng.range(-0.3, 0.3);
        const step = 0.42 + r * 0.03;
        const [x0, z0] = from[i];
        const x1 = x0 + Math.cos(heading[i]) * step;
        const z1 = z0 + Math.sin(heading[i]) * step;
        const w = 0.05 * (1 - r / (rings + 2));
        const nx = -Math.sin(heading[i]) * w;
        const nz = Math.cos(heading[i]) * w;
        b.quad([x0 - nx, 0, z0 - nz], [x0 + nx, 0, z0 + nz], [x1 + nx, 0, z1 + nz], [x1 - nx, 0, z1 - nz], 0xffffff);
        const j = (i + 1) % rays;
        if (r % 2 === 0) b.quad([x1, 0, z1 - w], [x1, 0, z1 + w], [from[j][0], 0, from[j][1] + w], [from[j][0], 0, from[j][1] - w], 0xffffff);
        from[i] = [x1, z1];
      }
    }
    const lines = this.own(b.build());
    this.crackCount = lines.attributes.position.count;
    this.cracks = addMesh(this.group, lines, v.crackLines, 2);
    this.cracks.visible = false;

    const disc = new QuadBuilder();
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2;
      const a1 = ((i + 1) / 12) * Math.PI * 2;
      const r0 = 1.5 + 0.3 * Math.sin(i * 2.3);
      const r1 = 1.5 + 0.3 * Math.sin(((i + 1) % 12) * 2.3);
      disc.quad([0, 0, 0], [Math.cos(a0) * r0, 0, Math.sin(a0) * r0], [Math.cos(a1) * r1, 0, Math.sin(a1) * r1], [0, 0, 0], 0x03141f, 0x0b3348, 0x0b3348, 0x03141f);
    }
    this.water = addMesh(this.group, this.own(disc.build()), v.glaze, 3);
    this.water.visible = false;
    this.shards = this.instanced(v.plank, this.ctx.render.materials.ice(), 7, false);
    this.shards.visible = false;
  }

  /** Darker, clearer ice towards the weak middle; the material adds frost, old cracks and the frayed rim. */
  private patch(): THREE.BufferGeometry {
    const b = new QuadBuilder();
    const segments = 26;
    const tints = [0x1d4a5e, 0x39738a, 0x6fa3b6, 0xb9d3de];
    const rims: number[] = [];
    const edge = Array.from({ length: segments }, () => this.rng.range(0.86, 1.08));
    const at = (r: number, i: number) => {
      const k = i % segments;
      const a = (k / segments) * Math.PI * 2;
      const rr = r * this.radius * lerp(1, edge[k], r);
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      return [x, this.ground(this.position.x + x, this.position.z + z) - this.position.y + 0.03, z];
    };
    const radii = [0, 0.4, 0.72, 1.12];
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < segments; i++) {
        b.quad(at(radii[r], i), at(radii[r + 1], i), at(radii[r + 1], i + 1), at(radii[r], i + 1), tints[r], tints[r + 1], tints[r + 1], tints[r]);
        rims.push(radii[r], radii[r + 1], radii[r + 1], radii[r], radii[r + 1], radii[r]);
      }
    }
    const g = b.build();
    g.setAttribute('rim', new THREE.Float32BufferAttribute(rims, 1));
    return g;
  }

  update(dt: number): void {
    if (this.phase === 'spent') return;
    const hero = this.ctx.player.position;
    const on = this.heroDistance(this.position.x, this.position.z) < this.radius * 0.86 && this.ctx.player.grounded;
    this.warnedFor += dt;
    if (!on || !this.world.heroActive) {
      this.progress = Math.max(0, this.progress - dt * 0.15);
      return;
    }
    if (this.phase === 'idle') {
      this.warn(hero);
      this.cracks.visible = true;
      this.cracks.position.set(hero.x - this.position.x, hero.y - this.position.y + 0.04, hero.z - this.position.z);
      this.ctx.world.normalAt(hero.x, hero.z, this.exit);
      this.cracks.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.exit);
    }
    this.progress += dt / 1.35;
    // The cracks follow the hero: the weak spot is wherever the weight is.
    this.cracks.position.x = hero.x - this.position.x;
    this.cracks.position.z = hero.z - this.position.z;
    this.cracks.position.y = hero.y - this.position.y + 0.04;
    this.cracks.geometry.setDrawRange(0, Math.floor((this.crackCount * clamp(this.progress, 0.08, 1)) / 6) * 6);
    const stage = Math.floor(this.progress * 4);
    if (stage > this.stage) {
      this.stage = stage;
      this.puff('iceShards', hero.x, hero.y + 0.05, hero.z, 4, 0.6);
      this.ctx.render.addCameraShake(0.08);
    }
    if (this.progress >= 1 && this.warnedFor >= MIN_WARNING) this.giveWay(hero);
  }

  private giveWay(hero: THREE.Vector3): void {
    this.phase = 'spent';
    this.holeAt.copy(hero);
    this.water.visible = true;
    this.water.position.copy(this.cracks.position);
    this.water.quaternion.copy(this.cracks.quaternion);
    this.shards.visible = true;
    const { m, q, s, p, e } = ThinIce;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + this.rng.next();
      q.setFromEuler(e.set(this.rng.range(-0.35, 0.35), this.rng.range(0, 3), this.rng.range(-0.35, 0.35)));
      p.set(Math.cos(a) * 1.35, 0.08, Math.sin(a) * 1.35).add(this.water.position);
      m.compose(p, q, s.set(this.rng.range(0.4, 0.9), 1.4, this.rng.range(0.3, 0.7)));
      this.shards.setMatrixAt(i, m);
    }
    this.shards.instanceMatrix.needsUpdate = true;
    this.puff('splash', hero.x, hero.y + 0.2, hero.z, 26, 1.3);
    this.puff('iceShards', hero.x, hero.y + 0.2, hero.z, 14);
    // Out towards the trail side of the patch, clear of the ice.
    const v = this.ctx.player.velocity;
    let dx = hero.x - this.position.x + v.x * 0.4;
    let dz = hero.z - this.position.z + v.z * 0.4 + 0.5;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    const r = this.radius + 0.9;
    this.exit.set(this.position.x + dx * r, 0, this.position.z + dz * r);
    this.exit.y = this.ground(this.exit.x, this.exit.z);
    this.world.chill(VITALS.thinIceChill);
    this.world.fallIn(this.damage, 'thinIce', this.exit);
  }
}

/** How hard the hand ropes push back, in m/s per second. */
const ROPE_PUSH = 30;

/** Planks over a gorge that fall away behind whoever crosses. */
export class RopeBridge extends Hazard {
  private readonly gorge: Crack | null = null;
  private readonly planks: THREE.InstancedMesh;
  private readonly timers: Float32Array;
  private readonly rests: Float32Array;
  private readonly slopes: Float32Array;
  private readonly count: number;
  private readonly half: number;
  private readonly board: number;
  private readonly width: number;
  private readonly cos: number;
  private readonly sin: number;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly exit = new THREE.Vector3();
  /** The world's own planks, hidden while this obstacle draws ones that can fall. */
  private worldPlanks: THREE.Object3D | null = null;
  private sway = 0;
  private rest = 0;
  private gorgeWarn = 0;
  /** Seconds since the whole bridge began to fail, or -1. */
  private failing = -1;
  private failed = 0;
  private falls = 0;
  private along = -99;
  private aboard = false;

  constructor(world: HazardWorld, place: HazardPlacement) {
    super(world, place);
    const v = world.visuals;
    this.half = place.size;
    this.cos = Math.cos(place.heading);
    this.sin = Math.sin(place.heading);
    if (!place.onFeature) {
      // Our own gorge. It ends a few metres either side, so the trail is never closed.
      this.gorge = new Crack(this, 13, this.half * 2 - 1.4, 0.35, true);
      addMesh(this.group, this.own(this.gorge.opening(0x574c40)), v.chasm, 1);
      this.edgeStones(this.gorge);
    }
    // On the world's bridge the posts, ropes and deck height are the world's; only the planks are ours.
    this.width = 2.8;
    this.board = place.onFeature ? 0.3 : 0.46;
    this.count = Math.max(6, Math.round((this.half * 2) / (place.onFeature ? 0.36 : 0.56)));
    this.timers = new Float32Array(this.count).fill(-1);
    // Where every plank rests: the ground under a bridge does not change, so it is measured once.
    this.rests = new Float32Array(this.count);
    this.slopes = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const z = this.plankZ(i);
      this.rests[i] = this.deck(0, z);
      this.slopes[i] = place.onFeature ? Math.atan((this.deck(0, z + 0.2) - this.deck(0, z - 0.2)) / 0.4) : 0;
    }
    this.planks = this.instanced(v.plank, place.onFeature ? this.ctx.render.materials.wood() : v.plankWood, this.count);
    this.planks.renderOrder = 4;
    if (place.onFeature) this.takeOverPlanks();
    else this.buildRopes();
    for (let i = 0; i < this.count; i++) {
      this.setPlank(i, 0, 0);
      const shade = place.onFeature ? this.rng.range(1.5, 1.95) : this.rng.range(0.6, 1.05);
      this.planks.setColorAt(i, place.onFeature ? colour.set([0x7a5a3c, 0x6b4d33, 0x86684a][i % 3]).multiplyScalar(shade) : colour.setScalar(shade));
    }
    this.planks.instanceMatrix.needsUpdate = true;
  }

  /** Broken rock along both lips, so the gorge looks torn open and not cut out. */
  private edgeStones(gorge: Crack): void {
    const count = this.low ? 28 : 64;
    const stones = this.instanced(this.world.visuals.edgeStone, this.ctx.render.materials.rock(), count);
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const t = ((i >> 1) + this.rng.range(0.1, 0.9)) / Math.ceil(count / 2);
      const k = Math.min(gorge.n - 1, Math.floor(t * gorge.n));
      const u = (t - 0.5) * gorge.length;
      // Small on the way to the planks, where boots pass; big out at the ends.
      const path = Math.abs(u) < this.width / 2 + 0.7;
      const r = path ? this.rng.range(0.12, 0.2) : this.rng.range(0.24, 0.75);
      const v = gorge.offset[k] + side * (gorge.half[k] + r * this.rng.range(0.05, 0.5));
      const [x, y, z] = gorge.at(u, v, path ? -r * 0.5 : -r * 0.25);
      this.m.compose(this.at.set(x, y, z), this.q.setFromEuler(this.e.set(this.rng.range(-0.3, 0.3), this.rng.range(0, 6), this.rng.range(-0.3, 0.3))), this.s.set(r * this.rng.range(0.9, 1.6), r * this.rng.range(0.6, 1), r));
      stones.setMatrixAt(i, this.m);
    }
    stones.instanceMatrix.needsUpdate = true;
  }

  /** Is the hero on the planks right now? */
  heroOn(): boolean {
    return this.aboard;
  }
  /** Far enough over that running on is the shorter way. */
  thirdAcross(): boolean {
    const done = (this.along * (Math.sign(this.cos) || 1) + this.half) / (this.half * 2);
    return this.aboard && this.failing < 0 && done >= BRIDGE.trigger && done < 0.6;
  }
  /** Everything goes, from the near bank on: keep running. */
  collapse(): void {
    this.failing = 0;
    this.failed = 0;
    this.sway = 1;
    this.warn();
  }

  private takeOverPlanks(): void {
    let nearest = 16;
    this.ctx.world.root?.traverse((o) => {
      if (o.name !== 'bridge-planks') return;
      const d = Math.hypot(o.position.x - this.position.x, o.position.z - this.position.z);
      if (d < nearest) {
        nearest = d;
        this.worldPlanks = o;
      }
    });
  }

  /** Exactly one of the two sets of planks shows. By layers: the world sets `visible` itself. */
  override show(on: boolean): void {
    super.show(on);
    this.worldPlanks?.layers.set(on ? HIDDEN_LAYER : 0);
  }

  override dispose(): void {
    this.worldPlanks?.layers.set(0);
    super.dispose();
  }

  private buildRopes(): void {
    const parts: THREE.BufferGeometry[] = [];
    const rope = (points: THREE.Vector3[], r: number) => {
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 10, r, 4);
      parts.push(setColor(tube, 0xb79a68));
    };
    for (const side of [-1, 1]) {
      const x = side * (this.width / 2 + 0.08);
      const top: THREE.Vector3[] = [];
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const z = lerp(-this.half - 0.3, this.half + 0.3, t);
        top.push(new THREE.Vector3(x, this.deck(x, z) + 1.15 - Math.sin(Math.PI * t) * 0.35, z));
        if (i < 4) {
          const zz = z + this.half * 0.25;
          const y = this.deck(x, zz);
          const tie = new THREE.CylinderGeometry(0.018, 0.018, 0.85, 4);
          tie.translate(x, y + 0.42, zz);
          parts.push(setColor(tie, 0xa58a5c));
        }
      }
      rope(top, 0.045);
      for (const end of [-1, 1]) {
        const z = end * (this.half + 0.35);
        const post = new THREE.CylinderGeometry(0.1, 0.13, 1.7, 6);
        post.translate(x, this.deck(x, z) + 0.7, z);
        parts.push(setColor(post, 0x5b4129));
        const flag = new THREE.BoxGeometry(0.3, 0.2, 0.02);
        flag.translate(x + side * 0.22, this.deck(x, z) + 1.4, z);
        parts.push(setColor(flag, end * side > 0 ? 0xc9402e : 0x2f77a8));
      }
    }
    const ropes = addMesh(this.group, this.own(mergeParts(parts)), this.world.visuals.painted, 4);
    ropes.rotation.y = this.place.heading;
    ropes.castShadow = this.casts;
  }

  /** Ground or deck height in bridge space, relative to the group. */
  private deck(x: number, z: number): number {
    return this.ground(this.position.x + x * this.cos + z * this.sin, this.position.z - x * this.sin + z * this.cos) - this.position.y;
  }

  private plankZ(i: number): number {
    return lerp(-this.half + 0.28, this.half - 0.28, i / (this.count - 1));
  }

  private setPlank(i: number, drop: number, tilt: number, size = 1): void {
    const z = this.plankZ(i);
    const sway = this.sway * Math.sin(this.ctx.clock.now * 7 + i * 0.6) * 0.05;
    // World planks lie with their top on the deck height; ours hug the bank.
    const lift = this.place.onFeature ? -0.05 : 0.05;
    const slope = this.slopes[i];
    this.at.set(z * this.sin + sway * this.cos, this.rests[i] + lift - drop + sway * 0.4, z * this.cos - sway * this.sin);
    this.e.set(tilt * 1.7 - slope, this.place.heading + ((i * 37) % 7 - 3) * 0.012, tilt + sway, 'YXZ');
    this.m.compose(this.at, this.q.setFromEuler(this.e), this.s.set((this.width - ((i * 13) % 5) * 0.05) * size, 1, this.board * size));
    this.planks.setMatrixAt(i, this.m);
  }

  update(dt: number): void {
    const hero = this.ctx.player.position;
    this.rest -= dt;
    this.warnedFor += dt;
    const dx = hero.x - this.position.x;
    const dz = hero.z - this.position.z;
    const u = dx * this.cos - dz * this.sin;
    const v = dx * this.sin + dz * this.cos;
    const active = this.world.heroActive && this.ctx.player.grounded;
    const onBridge = Math.abs(u) < this.width / 2 + 0.35 && Math.abs(v) < this.half;
    // The hand ropes turn a hero back who drifts against them.
    const lean = Math.abs(u) - (this.width / 2 - 0.45);
    if (active && onBridge && lean > 0 && Math.abs(v) < this.half - 0.3) {
      const push = -Math.sign(u) * Math.min(1, lean / 0.4) * ROPE_PUSH * dt;
      this.ctx.player.applyImpulse(this.at.set(push * this.cos, 0, -push * this.sin));
    }
    this.along = v;
    this.aboard = onBridge && this.world.heroActive;
    if (this.failing >= 0) {
      this.failing += dt;
      this.sway = 1;
      // The break runs along the bridge at a pace a walker who does not stop can just beat.
      const reach = ((this.failing - BRIDGE.warning) / (BRIDGE.cross * (this.half / 10))) * this.count;
      const back = this.cos < 0;
      for (; this.failed < Math.min(this.count, reach); this.failed++) {
        const k = back ? this.count - 1 - this.failed : this.failed;
        this.timers[k] = Math.max(this.timers[k], 0.9);
        if (this.failed % 4 === 0) this.ctx.render.addCameraShake(0.12);
      }
    }
    if (active && onBridge) {
      if (this.phase === 'idle') {
        this.warn();
        this.puff('dust', this.position.x, this.position.y + 0.1, this.position.z, 6, 0.6);
      }
      this.sway = Math.min(1, this.sway + dt * 2);
      const i = clamp(Math.round(((v + this.half - 0.28) / (this.half * 2 - 0.56)) * (this.count - 1)), 0, this.count - 1);
      // End planks sit on the banks and hold.
      if (i > 0 && i < this.count - 1) {
        // Boots cover more than one narrow plank.
        const reach = this.place.onFeature ? 1 : 0;
        for (let k = Math.max(1, i - reach); k <= Math.min(this.count - 2, i + reach); k++) if (this.timers[k] < 0) this.timers[k] = 0;
        if (this.timers[i] > 1.15 && this.rest <= 0) this.drop();
      }
    } else this.sway = Math.max(0, this.sway - dt * 0.6);

    if (this.gorge) {
      const depth = this.gorge.inside(u, v);
      if (Math.abs(v) < this.half + 5 && Math.abs(u) < 8) this.gorgeWarn += dt;
      if (active && !onBridge && depth > 0.25 && this.rest <= 0 && this.gorgeWarn > MIN_WARNING) this.drop();
    }

    let moved = this.sway > 0;
    for (let i = 0; i < this.count; i++) {
      if (this.timers[i] < 0) {
        if (moved) this.setPlank(i, 0, 0);
        continue;
      }
      if (this.timers[i] > 4) continue;
      moved = true;
      const before = this.timers[i];
      this.timers[i] += dt;
      const fall = this.timers[i] - 1;
      if (fall <= 0) this.setPlank(i, 0.03, 0.05 * Math.sin(this.timers[i] * 40));
      else {
        if (before < 1) {
          const z = this.plankZ(i);
          this.puff('dust', this.position.x + z * this.sin, this.position.y + this.rests[i], this.position.z + z * this.cos, 3, 0.4);
        }
        if (this.timers[i] > 4) hideInstance(this.planks, i);
        // The chasm is shaded on its opening, so depth is faked: planks shrink away into it.
        else if (this.gorge) this.setPlank(i, Math.min(0.2, fall * fall * 6), fall * 0.5, 1 / (1 + fall * fall * 9));
        else this.setPlank(i, fall * fall * 6 + 0.1, fall * 1.6);
      }
    }
    if (moved) this.planks.instanceMatrix.needsUpdate = true;
  }

  /** The hero went through. They climb out on the far bank, so a broken bridge never closes the way. */
  private drop(): void {
    this.rest = 3.5;
    this.phase = 'active';
    // Always the bank further up the trail: a second try must never carry them back.
    const side = Math.sign(this.cos) || 1;
    const z = side * (this.half + 1.4);
    this.exit.set(this.position.x + z * this.sin, 0, this.position.z + z * this.cos);
    this.exit.y = this.ground(this.exit.x, this.exit.z);
    const p = this.ctx.player.position;
    this.puff('dust', p.x, p.y, p.z, 10);
    this.puff('splash', p.x, p.y - 0.4, p.z, 10);
    // The first fall costs what a fall costs; being knocked back on to a broken bridge does not cost it again.
    this.world.fallIn(this.falls++ ? Math.round(this.damage * 0.3) : this.damage, 'ropeBridge', this.exit);
  }
}
