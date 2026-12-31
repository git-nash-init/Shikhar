/**
 * Dresses a finished height field: every tree, stone, flag line and building,
 * with colliders, features and spawn points. Deterministic, the same on every
 * quality tier (so runs are comparable), and free of WebGL.
 */
import * as THREE from 'three';
import { CORRIDOR_HALF_WIDTH, STAGE_LENGTH } from '../core/constants';
import { clamp, smoothstep } from '../core/noise';
import { Rng, hash32 } from '../core/rng';
import type { SpawnKind, WorldFeature } from '../core/types';
import { Colliders } from './collision';
import { COLS, COLUMN_U, HALF_COLS, ROW, type TerrainField } from './terrain';
import { BENCH, TERRACE, stageIndexAt } from './sites';
import { Kit, campfire, caveMouth, chorten, crates, domeTent, gate, portal, ridgeTent, ropeBridge, ruin, shrine, stairs, type LocalColliders, type Tread } from './models/structures';

export const PROP_KINDS = [
  'deodar', 'pine', 'rhododendron', 'boulderA', 'boulderB', 'scree', 'log', 'cairn', 'chorten', 'pole', 'rope',
  'flagBlue', 'flagWhite', 'flagRed', 'flagGreen', 'flagYellow', 'serac', 'iceBlock', 'drift',
] as const;
export type PropKind = (typeof PROP_KINDS)[number];

const FLAG_ORDER: PropKind[] = ['flagBlue', 'flagWhite', 'flagRed', 'flagGreen', 'flagYellow'];

/** Instances of one prop, sorted along Z once `seal` has run. */
export class PropList {
  matrices = new Float32Array(0);
  tints = new Float32Array(0);
  /** Distance the prop reaches from its origin, for culling. */
  radii = new Float32Array(0);
  /** Outside the walkable corridor: may be thinned on weak phones. */
  outside = new Uint8Array(0);
  count = 0;
  private pending: { z: number; matrix: number[]; tint: number[]; radius: number; outside: number }[] = [];

  add(matrix: THREE.Matrix4, tint: readonly number[], radius: number, outside: boolean): void {
    this.pending.push({ z: matrix.elements[14], matrix: matrix.toArray(), tint: [...tint], radius, outside: outside ? 1 : 0 });
  }

  seal(): void {
    this.pending.sort((a, b) => a.z - b.z);
    this.count = this.pending.length;
    this.matrices = new Float32Array(this.count * 16);
    this.tints = new Float32Array(this.count * 3);
    this.radii = new Float32Array(this.count);
    this.outside = new Uint8Array(this.count);
    this.pending.forEach((item, i) => {
      this.matrices.set(item.matrix, i * 16);
      this.tints.set(item.tint, i * 3);
      this.radii[i] = item.radius;
      this.outside[i] = item.outside;
    });
    this.pending = [];
  }
}

export interface Structure {
  kit: Kit;
  position: THREE.Vector3;
  yaw: number;
  /** Rough half size, for contact shading and visibility. */
  radius: number;
  view: number;
  /** Set when another module looks the mesh up in the scene. */
  name?: string;
}

/** Name of the mesh that holds a bridge's planks. */
export const BRIDGE_PLANKS = 'bridge-planks';

export interface Layout {
  props: Record<PropKind, PropList>;
  structures: Structure[];
  features: WorldFeature[];
  colliders: Colliders;
  /** 0..255 shade baked into the terrain table: contact and canopy darkness. */
  shade: Uint8Array;
  /** Places worth hiding behind: x, z, radius triples. */
  cover: number[];
}


export class LayoutBuilder {
  readonly layout: Layout;
  private rng: Rng;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();

  constructor(private field: TerrainField) {
    this.rng = new Rng(field.spec.seed).fork('layout');
    const props = {} as Record<PropKind, PropList>;
    for (const kind of PROP_KINDS) props[kind] = new PropList();
    this.layout = {
      props, structures: [], features: [], colliders: new Colliders(),
      shade: new Uint8Array(field.rows * COLS), cover: [],
    };
  }

  /** Runs the whole layout as steps so the caller can spread the work over frames. */
  *run(): Generator<void> {
    const { field, layout } = this;
    if (field.spec.camp) this.camp();
    else yield* this.stages();
    yield;
    yield* this.scatter();
    for (const kind of PROP_KINDS) layout.props[kind].seal();
    layout.colliders.build();
  }

  // ------------------------------------------------------------------ helpers

  private feature(kind: WorldFeature['kind'], x: number, z: number, radius: number, stageIndex: number, heading?: number, y = this.field.groundAt(x, z)): void {
    this.layout.features.push({ kind, position: new THREE.Vector3(x, y, z), radius, stageIndex, heading });
  }

  /** Heading of the trail at z. */
  private headingAt(z: number): number {
    return Math.atan2(this.field.pathCenterX(z + 4) - this.field.pathCenterX(z - 4), 8);
  }

  private structure(kit: Kit, x: number, y: number, z: number, yaw: number, radius: number, view: number, name?: string): void {
    this.layout.structures.push({ kit, position: new THREE.Vector3(x, y, z), yaw, radius, view, name });
  }

  private turned(x: number, y: number, z: number, yaw: number): LocalColliders {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const { colliders } = this.layout;
    const wx = (lx: number, lz: number) => x + lx * c + lz * s;
    const wz = (lx: number, lz: number) => z - lx * s + lz * c;
    return {
      circle: (lx, lz, r, top) => {
        colliders.circle(wx(lx, lz), wz(lx, lz), r, y, y + top);
        this.darken(wx(lx, lz), wz(lx, lz), r + 0.9, 0.5);
      },
      wall: (ax, az, bx, bz, half, top) => {
        colliders.wall(wx(ax, az), wz(ax, az), wx(bx, bz), wz(bx, bz), half, y, y + top);
        const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 1.2);
        for (let i = 0; i <= n; i++) {
          const lx = ax + ((bx - ax) * i) / Math.max(1, n);
          const lz = az + ((bz - az) * i) / Math.max(1, n);
          this.darken(wx(lx, lz), wz(lx, lz), half + 1.2, 0.35);
        }
      },
    };
  }

  /** Bakes a soft dark patch into the terrain's occlusion. */
  private darken(x: number, z: number, radius: number, amount: number): void {
    const { field, layout } = this;
    const r0 = Math.max(0, Math.ceil((z - radius - field.z0) / ROW));
    const r1 = Math.min(field.rows - 1, Math.floor((z + radius - field.z0) / ROW));
    for (let r = r0; r <= r1; r++) {
      const u = x - field.pathX[r];
      const dz = field.z0 + r * ROW - z;
      let c = HALF_COLS + Math.floor(clamp(u, -23, 23));
      while (c > 0 && COLUMN_U[c] > u - radius) c--;
      while (c < COLS - 1 && COLUMN_U[c] < u - radius) c++;
      for (; c < COLS && COLUMN_U[c] <= u + radius; c++) {
        const d = Math.hypot(COLUMN_U[c] - u, dz) / radius;
        if (d >= 1) continue;
        const i = r * COLS + c;
        layout.shade[i] = Math.min(255, layout.shade[i] + amount * 255 * (1 - d * d));
      }
    }
  }

  private prop(kind: PropKind, x: number, y: number, z: number, yaw: number, scale: number | readonly [number, number, number], radius: number, tint: readonly number[] = [1, 1, 1], tiltX = 0, tiltZ = 0): void {
    if (typeof scale === 'number') this.s.setScalar(scale);
    else this.s.set(scale[0], scale[1], scale[2]);
    this.q.setFromEuler(this.e.set(tiltX, yaw, tiltZ, 'YXZ'));
    this.m.compose(this.p.set(x, y, z), this.q, this.s);
    const outside = Math.abs(x - this.field.pathCenterX(z)) > CORRIDOR_HALF_WIDTH + 3;
    this.layout.props[kind].add(this.m, tint, radius, outside);
  }

  private pole(x: number, z: number, height: number, solid = true): THREE.Vector3 {
    const y = this.field.groundAt(x, z);
    this.prop('pole', x, y, z, this.rng.range(0, 6), [1, height, 1], height, [1, 1, 1], this.rng.range(-0.04, 0.04), this.rng.range(-0.04, 0.04));
    if (solid) this.layout.colliders.circle(x, z, 0.14, y, y + height);
    return new THREE.Vector3(x, y + height - 0.12, z);
  }

  /** Prayer flags on a sagging line. */
  private flags(a: THREE.Vector3, b: THREE.Vector3, sag: number): void {
    const length = a.distanceTo(b);
    const pieces = Math.max(3, Math.round(length / 1.6));
    const point = (t: number, out: THREE.Vector3) => {
      out.lerpVectors(a, b, t);
      out.y -= sag * 4 * t * (1 - t);
      return out;
    };
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const Z = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < pieces; i++) {
      point(i / pieces, from);
      point((i + 1) / pieces, to);
      dir.subVectors(to, from);
      const len = dir.length();
      this.m.compose(from, this.q.setFromUnitVectors(Z, dir.divideScalar(len)), this.s.set(1, 1, len));
      this.layout.props.rope.add(this.m, [1, 1, 1], len, false);
    }
    const count = Math.floor((length - 0.5) / 0.46);
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
    const start = this.rng.int(0, 4);
    for (let i = 0; i < count; i++) {
      const t = (0.35 + i * 0.46) / length;
      point(t, from);
      // Slope of the line tilts each flag with it.
      point(Math.min(1, t + 0.01), to);
      const tilt = Math.atan2(to.y - from.y, Math.hypot(to.x - from.x, to.z - from.z) || 1);
      this.prop(FLAG_ORDER[(start + i) % 5], from.x, from.y, from.z, yaw, this.rng.range(0.9, 1.1), 0.5, [1, 1, 1], this.rng.range(-0.18, 0.18), tilt);
    }
  }

  // ------------------------------------------------------------------ the run

  private *stages(): Generator<void> {
    const { field, rng } = this;
    const { sites, spec } = field;
    const last = spec.stages.length - 1;

    for (const bridge of field.bridges) {
      const cx = (bridge.x0 + bridge.x1) / 2;
      const cz = (bridge.z0 + bridge.z1) / 2;
      const model = ropeBridge(bridge, hash32(spec.seed, cz | 0));
      this.structure(model.frame, bridge.x0, bridge.y0, bridge.z0, bridge.heading, 12, 170);
      this.structure(model.planks, bridge.x0, bridge.y0, bridge.z0, bridge.heading, 12, 170, BRIDGE_PLANKS);
      this.feature('bridge', cx, cz, bridge.length / 2, bridge.stage, bridge.heading, field.heightAt(cx, cz));
      // Rope rails: they stop a stroll off the edge, not a jump.
      const nx = Math.cos(bridge.heading) * (bridge.halfWidth + 0.1);
      const nz = -Math.sin(bridge.heading) * (bridge.halfWidth + 0.1);
      const low = Math.min(bridge.y0, bridge.y1) - bridge.sag;
      for (const side of [-1, 1]) {
        this.layout.colliders.wall(bridge.x0 + nx * side, bridge.z0 + nz * side, bridge.x1 + nx * side, bridge.z1 + nz * side, 0.08, low + 1.2, Math.max(bridge.y0, bridge.y1) + 0.9);
      }
      // Flags from the end posts up to poles on the banks.
      const side = rng.chance(0.5) ? 1 : -1;
      for (const end of [0, 1]) {
        const z = end ? bridge.z1 + 3 : bridge.z0 - 3;
        const x = field.pathCenterX(z);
        const p = this.pole(x + side * 4.4, z, 4.6);
        const o = this.pole(x - side * 4.6, z + (end ? 1 : -1), 4.4);
        this.flags(p, o, 0.75);
        const far = this.pole(x + side * 10.5, z + (end ? 4 : -4), 3.6);
        this.flags(p, far, 0.6);
      }
      yield;
    }
    for (const crossing of sites.crossings) {
      const x = field.pathCenterX(crossing.z);
      const r = field.rowOf(crossing.z);
      const flowTurn = Math.atan2(field.riverU[r + 2] - field.riverU[r - 2] + field.pathX[r + 2] - field.pathX[r - 2], ROW * 4);
      this.feature('river', x, crossing.z, field.riverW[r] + 1.5, crossing.stage, flowTurn);
      if (crossing.kind === 'ford') {
        // Cairns show where to wade.
        for (const end of [-1, 1]) this.cairn(field.pathCenterX(crossing.z + end * 11) + 3.7 * end, crossing.z + end * 11, 1.15);
      }
    }
    // A river stretch that never crosses the trail still counts as a crossing-free feature per stage.
    sites.lakes.forEach((lake) => this.feature('lake', field.pathCenterX(lake.z) + lake.u, lake.z, Math.min(lake.ru, lake.rz) * 0.92, lake.stage));

    for (const cliff of sites.cliffs) {
      const u = cliff.side * (cliff.u0 - 1.5);
      this.feature('cliff', field.pathCenterX(cliff.z) + u, cliff.z, cliff.halfLen, cliff.stage, (-cliff.side * Math.PI) / 2);
      const n = Math.round(cliff.halfLen / 2.2);
      for (let i = 0; i < n; i++) {
        const z = cliff.z + rng.range(-cliff.halfLen, cliff.halfLen);
        const a = cliff.u0 - rng.range(-1.5, 5);
        const x = field.pathCenterX(z) + cliff.side * a;
        if (sites.caves.some((c) => Math.abs(z - c.z) < 7)) continue;
        this.prop('scree', x, field.groundAt(x, z), z, rng.range(0, 6), rng.range(0.9, 1.7), 2);
        if (i % 3 === 0) this.boulder(x, z + 2, rng.range(0.9, 1.9));
      }
    }

    for (const cave of sites.caves) {
      const x = field.pathCenterX(cave.z) + cave.u;
      const y = field.trailAt(cave.z) + 0.75;
      const yaw = (-cave.side * Math.PI) / 2;
      this.structure(caveMouth(hash32(spec.seed, cave.z | 0, 5), cave.ice), x, y, cave.z, yaw, 6, 190);
      const local = this.turned(x, y, cave.z, yaw);
      local.wall(-6.5, -1.2, -4.1, -0.2, 1.4, 6);
      local.wall(6.5, -1.2, 4.1, -0.2, 1.4, 6);
      local.wall(-3.5, -4, 3.5, -4, 0.8, 6);
      this.feature('cave', x - cave.side * 2.5, cave.z, 4, cave.stage, yaw);
    }
    yield;

    for (const fire of sites.fires) this.fire(fire.u + field.pathCenterX(fire.z), fire.z, fire.stage, false);

    for (const pad of sites.pads) {
      const side = pad.u < 0 ? -1 : 1;
      const x = field.pathCenterX(pad.z) + pad.u;
      const y = field.trailAt(pad.z);
      const yaw = side > 0 ? 0 : Math.PI;
      this.structure(ruin(pad.kind, hash32(spec.seed, pad.z | 0, 9), this.turned(x, y, pad.z, yaw)), x, y, pad.z, yaw, 11, 240);
      this.feature('ruin', x, pad.z, 9, pad.stage, (-side * Math.PI) / 2, y);
      // A tattered line of flags over each court.
      const inner = x - side * 8.8;
      const a = this.pole(inner, pad.z - 8.3, 4.6);
      const b = this.pole(inner, pad.z + 8.3, 4.2);
      this.flags(a, b, 0.9);
      yield;
    }
    for (const p of sites.portals) {
      const x = field.pathCenterX(p.z);
      const y = field.trailAt(p.z);
      const yaw = this.headingAt(p.z);
      this.structure(portal(hash32(spec.seed, p.z | 0, 3), this.turned(x, y, p.z, yaw)), x, y, p.z, yaw, 13, 260);
    }
    for (const stage of spec.stages) {
      if (stage.biome !== 'ruins') continue;
      for (let bench = 0; bench < STAGE_LENGTH / TERRACE - 1; bench++) {
        const treads: Tread[] = [];
        const z0 = stage.zStart + bench * TERRACE + BENCH + 0.5;
        const ox = field.pathCenterX(z0);
        const oy = field.trailAt(z0);
        for (let z = z0; z < z0 + TERRACE - BENCH - 0.6; z += 0.82) treads.push({ x: field.pathCenterX(z) - ox, y: field.trailAt(z) - oy + 0.05, z: z - z0, yaw: this.headingAt(z) });
        const ground = (x: number, z: number) => field.groundAt(ox + x, z0 + z) - oy;
        this.structure(stairs(hash32(spec.seed, z0 | 0, 1), treads, ground, this.turned(ox, oy, z0, 0)), ox, oy, z0, 0, 14, 150);
      }
      yield;
    }

    for (const stage of spec.stages) {
      if (stage.index === last) {
        const z = stage.zEnd - 13;
        const x = field.pathCenterX(z);
        this.feature('shrine', x, z, 5, stage.index, this.headingAt(z));
        const sz = stage.zEnd - 3.5;
        const sx = field.pathCenterX(sz);
        const y = field.trailAt(sz);
        const yaw = this.headingAt(sz);
        this.structure(shrine(hash32(spec.seed, 77), this.turned(sx, y, sz, yaw)), sx, y, sz, yaw, 6, 420);
        const top = new THREE.Vector3(sx, y + 10.7, sz);
        for (const [dx, dz] of [[-13, -9], [13, -9], [-15, 4], [15, 4], [-8, 13], [8, 13]]) {
          this.flags(top, this.pole(sx + dx, sz + dz, 3.4), 1.5);
        }
        for (const [dx, dz] of [[-6.5, -8], [6.5, -8], [-7.2, 0], [7.2, 0]]) this.cairn(sx + dx, sz + dz, 1.5);
      } else {
        const z = stage.zEnd - 8;
        const x = field.pathCenterX(z);
        const y = field.groundAt(x, z);
        const yaw = this.headingAt(z);
        this.structure(gate(hash32(spec.seed, z | 0, 2), this.turned(x, y, z, yaw)), x, y, z, yaw, 5, 260);
        this.feature('gate', x, z, 4, stage.index, yaw, y);
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        for (const side of [-1, 1]) {
          const top = new THREE.Vector3(x + side * 4.3 * cos, y + 4.75, z - side * 4.3 * sin);
          this.flags(top, this.pole(x + side * 11, z - 5, 2.6), 0.8);
          this.flags(top, this.pole(x + side * 10, z + 6, 3), 0.8);
        }
        this.flags(new THREE.Vector3(x - 3.4 * cos, y + 5.1, z + 3.4 * sin), new THREE.Vector3(x + 3.4 * cos, y + 5.1, z - 3.4 * sin), 0.55);
      }
      // Waymarks, and a flag line or two across the valley.
      for (let i = 0; i < 4; i++) {
        const z = stage.zStart + 40 + i * 95 + rng.range(-12, 12);
        const side = rng.chance(0.5) ? 1 : -1;
        const x = field.pathCenterX(z) + side * rng.range(3.6, 4.6);
        if (this.open(x, z, 0.8)) this.cairn(x, z, rng.range(0.8, 1.3));
        if (i % 2 === 1) continue;
        const fx = field.pathCenterX(z + 14);
        if (this.open(fx - 7, z + 14, 0.6) && this.open(fx + 7.5, z + 18, 0.6)) this.flags(this.pole(fx - 7, z + 14, 5), this.pole(fx + 7.5, z + 18, 5), 0.9);
      }
      if (stage.biome === 'valley' || stage.biome === 'forest') {
        const z = stage.zStart + (stage.biome === 'valley' ? 160 : 60) + rng.range(-10, 10);
        const x = field.pathCenterX(z) + (rng.chance(0.5) ? 7 : -7);
        if (this.open(x, z, 2.2)) {
          const y = field.groundAt(x, z);
          this.prop('chorten', x, y + 0.2, z, rng.range(-0.3, 0.3), 1.15, 5);
          this.layout.colliders.circle(x, z, 1.5, y, y + 4);
          this.darken(x, z, 3, 0.5);
        }
      }
    }
  }

  private cairn(x: number, z: number, scale: number): void {
    const y = this.field.groundAt(x, z);
    this.prop('cairn', x, y, z, this.rng.range(0, 6), scale, 1.6 * scale);
    this.layout.colliders.circle(x, z, 0.55 * scale, y, y + 1.4 * scale);
    this.darken(x, z, 1.5 * scale, 0.45);
  }

  private boulder(x: number, z: number, size: number, tint: readonly number[] = [1, 1, 1]): void {
    const { rng, field, layout } = this;
    const y = field.groundAt(x, z);
    const s: [number, number, number] = [size * rng.range(0.85, 1.25), size * rng.range(0.75, 1.1), size * rng.range(0.85, 1.2)];
    this.prop(rng.chance(0.5) ? 'boulderA' : 'boulderB', x, y + s[1] * 0.18, z, rng.range(0, 6), s, size * 1.3, tint, rng.range(-0.25, 0.25), rng.range(-0.2, 0.2));
    layout.colliders.circle(x, z, size * 0.88, y - 1, y + s[1] * 0.85);
    this.darken(x, z, size * 1.9, 0.55);
    if (size > 0.9) layout.cover.push(x, z, size);
  }

  private fire(x: number, z: number, stage: number, camp: boolean): void {
    const y = this.field.groundAt(x, z);
    const yaw = camp ? 0 : this.rng.range(0, 6);
    this.structure(campfire(hash32(this.field.spec.seed, z | 0, 8), camp), x, y, z, yaw, 3, 120);
    this.layout.colliders.circle(x, z, 0.8, y - 1, y + 0.7);
    this.darken(x, z, 1.7, 0.4);
    this.feature('campfire', x, z, 3.2, stage, undefined, y);
    if (camp) return;
    // A bivouac tent for company.
    const side = x < this.field.pathCenterX(z) ? -1 : 1;
    const kit = new Kit();
    ridgeTent(kit.use('painted').at(0, 0, 0), 0xc9762c, 0x7a3b22);
    const tx = x + side * 4.6;
    const tz = z + 1.6;
    const ty = this.field.groundAt(tx, tz);
    const tentYaw = Math.atan2(x - tx, z - tz);
    this.structure(kit, tx, ty, tz, tentYaw, 2.5, 140);
    const local = this.turned(tx, ty, tz, tentYaw);
    local.wall(0, -1.2, 0, 1.2, 0.95, 1.6);
    this.feature('tent', tx, tz, 2.2, stage, tentYaw, ty);
  }

  // ------------------------------------------------------------------ the camp

  private camp(): void {
    const { field, layout } = this;
    this.fire(0, 0, 0, true);
    const tents: [number, number, 'ridge' | 'dome', number, number][] = [
      [-6.4, 6.6, 'ridge', 0xd2792b, 0x8a3a1e],
      [6.9, 6.0, 'dome', 0xe0a92f, 0x2f5f78],
      [-8.6, -3.4, 'ridge', 0x2f6f86, 0xd9c48a],
      [8.8, -3.8, 'ridge', 0xb8432b, 0xe2cf9a],
    ];
    for (const [x, z, shape, color, trim] of tents) {
      const kit = new Kit();
      const y = field.groundAt(x, z);
      const yaw = Math.atan2(-x, -z);
      const mb = kit.use('painted').at(0, 0, 0, 0, shape === 'dome' ? 1 : 1.12);
      if (shape === 'dome') domeTent(mb, color, trim);
      else ridgeTent(mb, color, trim);
      this.structure(kit, x, y, z, yaw, 3, 200);
      const local = this.turned(x, y, z, yaw);
      if (shape === 'dome') local.circle(0, 0, 1.75, 1.8);
      else local.wall(0, -1.3, 0, 1.3, 1.1, 1.9);
      this.feature('tent', x, z, 2.4, 0, yaw, y);
    }
    const kit = new Kit();
    crates(kit, 4);
    this.structure(kit, 1.6, field.groundAt(1.6, 8.4), 8.4, 2.6, 2, 160);
    layout.colliders.circle(1.6, 8.4, 1.3, field.groundAt(1.6, 8.4), field.groundAt(1.6, 8.4) + 1);
    this.darken(1.6, 8.4, 2.4, 0.5);

    const mast = this.pole(-1.5, -8.2, 6.2);
    for (const [x, z] of [[-9.6, -7.4], [8.2, -8.2], [-10.6, 1.4]]) this.flags(mast, this.pole(x, z, 3.2), 1.0);
    const north = this.pole(3.6, 9.8, 5);
    this.flags(north, this.pole(10.6, 1.6, 3.2), 0.9);
    this.flags(north, this.pole(-2.6, 10.2, 4.2), 0.7);
    this.cairn(-3.6, 12.4, 1.3);
    this.cairn(4.9, 15.5, 1.1);
    const stupa = new Kit();
    chorten(stupa.use('painted'), 0, 0, 0, 1.7);
    this.structure(stupa, 13, field.groundAt(13, 21), 21, -0.5, 3, 220);
    layout.colliders.circle(13, 21, 2.1, field.groundAt(13, 21), field.groundAt(13, 21) + 6);
    this.darken(13, 21, 4, 0.5);
    this.flags(new THREE.Vector3(13, field.groundAt(13, 21) + 5.6, 21), this.pole(3.5, 23, 3.4), 1);
    this.flags(new THREE.Vector3(13, field.groundAt(13, 21) + 5.6, 21), this.pole(21, 15, 3.2), 1);
    const r = field.rowOf(20);
    this.feature('river', field.pathX[r] + field.riverU[r], 20, field.riverW[r], 0);
  }

  // ------------------------------------------------------------------ scatter

  /** Clear of the trail, water, buildings and gathering places. */
  open(x: number, z: number, radius: number): boolean {
    const { field } = this;
    const { sites, spec } = field;
    const u = x - field.pathCenterX(z);
    if (Math.abs(u) < 3 + radius) return false;
    if (field.riverDistance(x, z) < 0.9 + radius) return false;
    if (spec.camp) return Math.hypot(x, z) > 17.5 + radius;
    for (const pad of sites.pads) if (Math.abs(u - pad.u) < pad.hu + radius && Math.abs(z - pad.z) < pad.hz + radius) return false;
    for (const lake of sites.lakes) if (Math.hypot((u - lake.u) / (lake.ru + radius), (z - lake.z) / (lake.rz + radius)) < 1.12) return false;
    for (const fire of sites.fires) if (Math.hypot(u - fire.u, z - fire.z) < 7.5 + radius) return false;
    for (const cave of sites.caves) if (Math.hypot(u - (cave.u - cave.side * 3), z - cave.z) < 8 + radius) return false;
    for (const p of sites.portals) if (Math.abs(z - p.z) < 3 + radius && Math.abs(u) < 13) return false;
    for (const b of field.bridges) if (Math.abs(z - (b.z0 + b.z1) / 2) < 20 && Math.abs(u) < 7 + radius) return false;
    const local = z / STAGE_LENGTH;
    const edge = Math.round(local) * STAGE_LENGTH;
    if (edge > 0 && edge < spec.length && z > edge - 16 && z < edge + 1 && Math.abs(u) < 12 + radius) return false;
    if (z > spec.length - 24 && z < spec.length + 12 && Math.abs(u) < 17 + radius) return false;
    return true;
  }

  private *scatter(): Generator<void> {
    const { field, layout, rng } = this;
    const { noise, weights } = field;
    const cell = 4.6;
    const rows = Math.floor((field.z1 - field.z0) / cell);
    const half = Math.ceil(150 / cell);
    const { colliders } = layout;
    const W = { v: 0, f: 0, r: 0, g: 0, c: 0 };
    for (let j = 0; j < rows; j++) {
      const zc = field.z0 + (j + 0.5) * cell;
      const row = field.rowOf(zc);
      W.v = weights.valley[row]; W.f = weights.forest[row]; W.r = weights.ruins[row]; W.g = weights.glacier[row]; W.c = weights.camp[row];
      if (j % 24 === 0) yield;
      for (let i = -half; i <= half; i++) {
        const z = zc + rng.range(-0.34, 0.34) * cell;
        const x = field.pathCenterX(z) + (i + rng.range(-0.34, 0.34)) * cell;
        const roll = rng.next();
        const size = rng.next();
        const a = Math.abs(x - field.pathCenterX(z));
        const clump = noise.fbm(x * 0.017 + 9, z * 0.017, 2) * 0.5 + 0.5;
        const near = a < CORRIDOR_HALF_WIDTH + 3;
        const calm = near ? 0.35 + 0.65 * smoothstep(5, 22, a) : 1;
        const line = field.groundAt(x, z) - field.trail[row];

        // Trees: dense in the forest, groves elsewhere, none on the ice or above the tree line.
        let tree =
          W.f * (0.34 + 0.34 * clump) + W.v * smoothstep(0.5, 0.78, clump) * (near ? 0.3 : 0.6) +
          W.r * smoothstep(0.62, 0.85, clump) * 0.22 + W.c * smoothstep(0.42, 0.7, clump) * (near ? 0.42 : 0.7);
        tree *= calm * (1 - smoothstep(48, 82, line + 14 * noise.get(x * 0.03, z * 0.03)));
        if (roll < tree) {
          if (line < 84 && field.slopeAt(x, z) < 1.25 && a > 5.4 && this.open(x, z, 0.7)) this.tree(x, z, size, W.g);
          continue;
        }
        const pick = (roll - tree) / (1 - tree);
        if (a > 105) continue;

        // Shrubs, stones, ice.
        const shrub = (W.f * 0.09 + W.v * 0.045 + W.c * 0.05 + W.r * 0.02) * (0.4 + 1.2 * clump);
        const stone = (W.v * 0.035 + W.f * 0.016 + W.r * 0.022 + W.c * 0.022 + W.g * 0.018) * (field.riverDistance(x, z) < 6 ? 3.2 : 1);
        const loose = W.v * 0.02 + W.r * 0.03 + W.c * 0.012 + W.f * 0.008;
        const ice = W.g * 0.035 * (a > 9 ? 1 : 0.3);
        const drift = W.g * 0.05;
        const log = W.f * 0.009;
        let t = pick;
        if ((t -= shrub) < 0) {
          if (near && this.open(x, z, 1.2)) {
            const s = 0.7 + size * 0.75;
            this.prop('rhododendron', x, field.groundAt(x, z) - 0.1, z, rng.range(0, 6), [s, s * rng.range(0.8, 1.1), s], 1.8 * s, [rng.range(0.85, 1.15), rng.range(0.9, 1.1), 1]);
            this.darken(x, z, 1.8 * s, 0.5);
          }
        } else if ((t -= stone) < 0) {
          const s = 0.45 + 1.5 * size * size * (near ? 1 : 1.8);
          if (this.open(x, z, s)) this.boulder(x, z, s, W.g > 0.5 ? [1.25, 1.3, 1.4] : [1, 1, 1]);
        } else if ((t -= loose) < 0) {
          if (this.open(x, z, 1)) this.prop('scree', x, field.groundAt(x, z) - 0.03, z, rng.range(0, 6), 0.6 + size * 0.8, 1.6);
        } else if ((t -= ice) < 0) {
          const field2 = noise.get(x * 0.02 + 70, z * 0.02) * 0.5 + 0.5;
          if (size > 0.42 && a > 11 && a < 64 && field2 > 0.45 && field.slopeAt(x, z) < 0.55) {
            const s = 0.55 + (size - 0.42) * 1.3;
            if (this.open(x, z, 2.6 * s)) {
              const y = field.groundAt(x, z);
              this.prop('serac', x, y - 0.3, z, rng.range(0, 6), s, 7 * s);
              colliders.circle(x, z, 2.1 * s, y - 2, y + 5 * s);
              layout.cover.push(x, z, 2.1 * s);
              this.darken(x, z, 4 * s, 0.45);
            }
          } else {
            const s = 0.35 + size * 0.9;
            if (this.open(x, z, s)) {
              const y = field.groundAt(x, z);
              this.prop('iceBlock', x, y + s * 0.25, z, rng.range(0, 6), [s, s * rng.range(0.7, 1.3), s], s * 1.5, [1, 1, 1], rng.range(-0.3, 0.3), rng.range(-0.3, 0.3));
              colliders.circle(x, z, s * 0.85, y - 1, y + s);
              this.darken(x, z, s * 1.8, 0.35);
              if (s > 0.8) layout.cover.push(x, z, s);
            }
          }
        } else if ((t -= drift) < 0) {
          if (field.slopeAt(x, z) < 0.4 && this.open(x, z, 1.5)) this.prop('drift', x, field.groundAt(x, z), z, rng.range(-0.4, 0.4) + 0.4, [0.8 + size, 0.6 + size * 0.8, 0.8 + size * 0.7], 3.6);
        } else if ((t -= log) < 0) {
          if (this.open(x, z, 3)) {
            const yaw = rng.range(0, 6.28);
            const y = field.groundAt(x, z);
            const c = Math.cos(yaw) * 2.5;
            const s = -Math.sin(yaw) * 2.5;
            const tilt = Math.atan2(field.groundAt(x + c, z + s) - field.groundAt(x - c, z - s), 5);
            this.prop('log', x, y, z, yaw, 1, 3, [1, 1, 1], 0, tilt);
            colliders.wall(x - c, z - s, x + c, z + s, 0.32, y - 2, y + 0.75);
            this.darken(x, z, 1.8, 0.4);
          }
        }
      }
    }
  }

  private tree(x: number, z: number, size: number, glacier: number): void {
    const { rng, field, layout } = this;
    const y = field.groundAt(x, z);
    const s = 0.55 + size * 0.65;
    const pine = field.noise.get(x * 0.012, z * 0.012 + 88) > 0.1;
    // Frosted near the snow line, otherwise small shifts of hue.
    const frost = Math.max(glacier, smoothstep(40, 80, y - field.trailAt(z)) * 0.5) * 2.2;
    const warm = rng.range(-0.16, 0.16);
    const light = rng.range(0.82, 1.18);
    this.prop(pine ? 'pine' : 'deodar', x, y, z, rng.range(0, 6.28), [s * rng.range(0.92, 1.12), s, s * rng.range(0.92, 1.12)], 7 * s, [light * (1 + warm) + frost, light + frost, light * (1 - warm * 0.6) + frost * 1.1], rng.range(-0.035, 0.035), rng.range(-0.035, 0.035));
    if (Math.abs(x - field.pathCenterX(z)) < CORRIDOR_HALF_WIDTH + 6) {
      layout.colliders.circle(x, z, 0.36 * s + 0.08, y - 2, y + 9 * s);
      layout.cover.push(x, z, 0.5);
    }
    this.darken(x, z, 3.1 * s, 0.42);
  }
}

// -------------------------------------------------------------------- spawns

const scratchSpacing: readonly number[] = [12, 8, 5, 3, 1.5, 0];

export function findSpawnPoints(field: TerrainField, layout: Layout, kind: SpawnKind, stageIndex: number, count: number): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  const { spec, sites } = field;
  if (spec.camp || !spec.stages.length || count <= 0) return points;
  const index = clamp(stageIndex, 0, spec.stages.length - 1);
  const stage = spec.stages[index];
  const rng = new Rng(hash32(spec.seed, 0x5ba7)).fork(`${kind}:${index}`);
  const zMin = stage.zStart + (index === 0 ? 34 : 14);
  const zMax = stage.zEnd - (index === spec.stages.length - 1 ? 26 : 16);
  const inStage = <T extends { stage: number }>(items: readonly T[]) => items.filter((item) => item.stage === index);
  const at = (u: number, z: number): [number, number] => [field.pathCenterX(z) + u, z];

  const ok = (x: number, z: number, room: number, maxSlope: number) => {
    if (z < zMin || z > zMax) return false;
    if (Math.abs(x - field.pathCenterX(z)) > CORRIDOR_HALF_WIDTH - 4) return false;
    if (field.waterDepthAt(x, z) > 0.35 || field.riverDistance(x, z) < -0.3) return false;
    for (const b of field.bridges) if (z > b.z0 - 2 && z < b.z1 + 2 && Math.abs(x - field.pathCenterX(z)) < 4) return false;
    return field.slopeAt(x, z) < maxSlope && layout.colliders.isFree(x, z, room);
  };
  const collect = (candidate: (k: number) => [number, number] | null, room: number, maxSlope: number, tries: number) => {
    for (const spacing of scratchSpacing) {
      for (let k = 0; k < tries && points.length < count; k++) {
        const c = candidate(k);
        if (!c || !ok(c[0], c[1], room, maxSlope)) continue;
        if (points.some((p) => Math.hypot(p.x - c[0], p.z - c[1]) < Math.max(spacing, 1.2))) continue;
        points.push(new THREE.Vector3(c[0], field.groundAt(c[0], c[1]), c[1]));
      }
      if (points.length >= count) return;
    }
  };
  const tries = Math.max(60, count * 14);
  // Even spread along the stage, so early and late parts both get their share.
  let slot = rng.int(0, 999);
  const spread = () => zMin + ((slot++ * 0.61803 + rng.next() * 0.04) % 1) * (zMax - zMin);
  const either = () => (rng.chance(0.5) ? 1 : -1);

  switch (kind) {
    case 'onPath':
      collect(() => at(rng.range(-1.8, 1.8), spread()), 1, 0.7, tries);
      break;
    case 'offPath':
      collect(() => at(either() * rng.range(8.5, 30), spread()), 1, 0.9, tries);
      break;
    case 'ambush': {
      const cover: number[] = [];
      for (let i = 0; i < layout.cover.length; i += 3) {
        const z = layout.cover[i + 1];
        const a = Math.abs(layout.cover[i] - field.pathCenterX(z));
        if (z > zMin && z < zMax && a > 5 && a < 24) cover.push(i);
      }
      if (cover.length) {
        collect(() => {
          const i = cover[rng.int(0, cover.length - 1)];
          const x = layout.cover[i];
          const z = layout.cover[i + 1];
          const side = x < field.pathCenterX(z) ? -1 : 1;
          return [x + side * (layout.cover[i + 2] + 1.3), z + rng.range(-0.8, 0.8)];
        }, 0.7, 0.9, tries);
      }
      break;
    }
    case 'ruin': {
      const pads = inStage(sites.pads);
      if (pads.length) collect((k) => {
        const pad = pads[k % pads.length];
        return at(pad.u + rng.range(-pad.hu + 1.5, pad.hu - 2.5), pad.z + rng.range(-pad.hz + 1.5, pad.hz - 1.5));
      }, 0.8, 0.6, tries * 2);
      break;
    }
    case 'ice': {
      const lakes = inStage(sites.lakes);
      if (lakes.length) collect((k) => {
        if (k % 4 === 3) return at(either() * rng.range(5, 24), spread());
        const lake = lakes[k % lakes.length];
        const t = rng.range(0, Math.PI * 2);
        const r = Math.sqrt(rng.next()) * 0.8;
        return at(lake.u + Math.sin(t) * r * lake.ru, lake.z + Math.cos(t) * r * lake.rz);
      }, 1, 0.7, tries);
      break;
    }
    case 'ledge': {
      const cliffs = inStage(sites.cliffs);
      if (cliffs.length) collect((k) => {
        const cliff = cliffs[k % cliffs.length];
        return at(cliff.side * (cliff.u0 - rng.range(1.5, 7)), cliff.z + rng.range(-cliff.halfLen, cliff.halfLen));
      }, 0.6, 1.2, tries);
      break;
    }
    case 'cave': {
      const caves = inStage(sites.caves);
      if (caves.length) collect((k) => {
        const cave = caves[k % caves.length];
        // Around the mouth first, then the broken ice nearby.
        const reach = k < tries / 3 ? 6 : 26;
        return at(cave.u - cave.side * rng.range(2, reach), cave.z + rng.range(-reach * 0.6, reach * 0.6));
      }, 0.7, 0.9, tries);
      break;
    }
  }
  // No natural place left: beside the trail is always a fair answer.
  if (points.length < count) collect(() => at(either() * rng.range(3.6, 14), spread()), 0.8, 0.9, tries * 3);
  if (points.length < count) collect(() => at(rng.range(-2.5, 2.5), spread()), 0.5, 1, tries * 3);
  return points;
}

export function stageOf(field: TerrainField, z: number): number {
  return stageIndexAt(Math.max(1, field.spec.stages.length), z);
}

