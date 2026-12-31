/**
 * Built things: rope bridges, gates, the pass shrine, monastery ruins, rest
 * fires, cave mouths and tents. Each builder fills a Kit (one MeshBuilder per
 * material) in local space.
 */
import { clamp } from '../../core/noise';
import { Rng } from '../../core/rng';
import type { Bridge } from '../terrain';
import type { RuinKind } from '../sites';
import { MeshBuilder, type P3 } from './builder';

export type KitMaterial = 'stone' | 'wood' | 'rock' | 'painted' | 'ice' | 'snow';

export class Kit {
  readonly parts = new Map<KitMaterial, MeshBuilder>();

  use(material: KitMaterial): MeshBuilder {
    let mb = this.parts.get(material);
    if (!mb) this.parts.set(material, (mb = new MeshBuilder()));
    return mb;
  }
}

/** Colliders in the structure's local space; the caller turns and shifts them. */
export interface LocalColliders {
  circle(x: number, z: number, r: number, top: number): void;
  wall(ax: number, az: number, bx: number, bz: number, half: number, top: number): void;
}

const STONES = [0x8f887a, 0x827b6e, 0x9a9180, 0x787164];

interface WallOptions {
  height: (t: number) => number;
  thickness?: number;
  /** Openings as [from, to, top] along 0..1. */
  openings?: readonly (readonly [number, number, number])[];
  /** How far the footing reaches below ground. */
  footing?: number;
}

/** Dry-stone wall of uneven courses with a broken top. */
function blockWall(mb: MeshBuilder, rng: Rng, a: readonly [number, number], b: readonly [number, number], options: WallOptions): void {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
  const thickness = options.thickness ?? 0.7;
  mb.at(a[0], 0, a[1], yaw);
  let y = -(options.footing ?? 0.5);
  let course = 0;
  while (y < 9) {
    const h = course === 0 ? 0.75 : rng.range(0.36, 0.5);
    let x = course % 2 ? -0.3 : 0;
    let any = false;
    while (x < length) {
      const w = Math.min(rng.range(0.75, 1.5), length - x + 0.05);
      const t = clamp((x + w / 2) / length, 0, 1);
      const inOpening = options.openings?.some(([from, to, top]) => t > from && t < to && y < top) ?? false;
      if (w > 0.2 && y + h * 0.5 < options.height(t)) {
        any = true;
        if (!inOpening) {
          mb.paint(STONES[rng.int(0, 3)], rng.range(0.88, 1.08));
          mb.box(x + w / 2, y, rng.range(-0.04, 0.04), w - 0.035, h - 0.02, thickness * rng.range(0.92, 1.08), rng, 0.022);
        }
      }
      x += w;
    }
    if (!any) break;
    y += h;
    course++;
  }
}

function pillar(mb: MeshBuilder, rng: Rng, x: number, z: number, height: number, whole: boolean): void {
  mb.at(x, 0, z, rng.range(-0.05, 0.05)).paint(STONES[1]);
  mb.box(0, -0.3, 0, 1.15, 0.55, 1.15, rng, 0.02);
  mb.paint(STONES[0]).box(0, 0.25, 0, 0.92, 0.2, 0.92, rng, 0.015);
  let y = 0.45;
  while (y < height) {
    const h = Math.min(rng.range(0.7, 0.95), height - y);
    mb.at(x + rng.range(-0.025, 0.025), y, z + rng.range(-0.025, 0.025), rng.range(-0.06, 0.06)).paint(STONES[rng.int(0, 3)]);
    mb.lathe([[0.36, 0], [0.38, 0.05], [0.37, h - 0.05], [0.35, h]], 8);
    y += h;
  }
  mb.at(x, y, z);
  if (whole) {
    mb.paint(STONES[2]).box(0, 0, 0, 0.85, 0.16, 0.85, rng, 0.015).box(0, 0.16, 0, 1.15, 0.24, 1.15, rng, 0.02);
  } else {
    mb.paint(STONES[3]).lathe([[0.35, 0], [0.2, 0.22], [0, 0.3]], 7, false);
  }
}

function rubble(mb: MeshBuilder, rng: Rng, x: number, z: number, spread: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, 6.28);
    const r = Math.sqrt(rng.next()) * spread;
    mb.at(x + Math.sin(a) * r, -0.08, z + Math.cos(a) * r, rng.range(0, 6), 1, rng.range(-0.35, 0.35), rng.range(-0.3, 0.3));
    mb.paint(STONES[rng.int(0, 3)], rng.range(0.85, 1.05));
    mb.box(0, 0, 0, rng.range(0.35, 1), rng.range(0.25, 0.45), rng.range(0.35, 0.7), rng, 0.05);
  }
}

/** A robed stone watcher, about 3 m tall on its plinth. The heads have mostly fallen. */
function statue(mb: MeshBuilder, rng: Rng, x: number, z: number, yaw: number, headless: boolean): void {
  mb.at(x, 0, z, yaw).paint(STONES[3]);
  mb.box(0, -0.3, 0, 1.5, 0.75, 1.5, rng, 0.03).box(0, 0.45, 0, 1.2, 0.2, 1.2, rng, 0.02);
  mb.paint(0x8b8578);
  mb.at(x, 0.65, z, yaw, [1, 1, 0.78]).lathe([[0.55, 0], [0.5, 0.25], [0.4, 0.95], [0.42, 1.25], [0.52, 1.62], [0.46, 1.85], [0.2, 1.98], [0.15, 2.08]], 10);
  // Folded arms and the staff they rest on.
  mb.at(x, 0.65, z, yaw);
  mb.tube([-0.5, 1.62, 0], [-0.46, 1.12, 0.3], 0.15, 0.12, 6).tube([-0.46, 1.12, 0.3], [0.02, 1.16, 0.5], 0.12, 0.1, 6, true);
  mb.tube([0.5, 1.62, 0], [0.46, 1.1, 0.3], 0.15, 0.12, 6).tube([0.46, 1.1, 0.3], [-0.02, 1.08, 0.5], 0.12, 0.1, 6, true);
  mb.tube([0, 0.05, 0.55], [0, headless ? 1.5 : 2.3, 0.52], 0.06, 0.05, 5, true);
  const head: readonly (readonly [number, number])[] = [[0.12, 0], [0.24, 0.1], [0.27, 0.26], [0.22, 0.44], [0.1, 0.55], [0, 0.66]];
  if (headless) mb.at(x + 1.1, 0.22, z + 0.8, 1.1, 1, 1.4).lathe(head, 9);
  else mb.at(x, 2.68, z, yaw).lathe(head, 9);
}

/** Whitewashed chorten with a weathered gilt spire; unit height about 3.6 m. */
export function chorten(mb: MeshBuilder, x: number, y: number, z: number, scale: number, yaw = 0): void {
  mb.at(x, y, z, yaw, scale);
  const white = 0xd9d3c4;
  mb.paint(0x9b9282).box(0, -0.6, 0, 2.3, 0.85, 2.3);
  mb.paint(white).box(0, 0.25, 0, 2.0, 0.22, 2.0).box(0, 0.47, 0, 1.75, 0.5, 1.75);
  mb.paint(0x9c3b28).box(0, 0.97, 0, 1.82, 0.09, 1.82);
  mb.paint(white).box(0, 1.06, 0, 1.55, 0.14, 1.55).box(0, 1.2, 0, 1.3, 0.12, 1.3);
  mb.lathe([[0.5, 1.32], [0.6, 1.5], [0.66, 1.8], [0.6, 2.02], [0.4, 2.16], [0.26, 2.2]], 14);
  mb.paint(0xc9a24a).box(0, 2.2, 0, 0.44, 0.2, 0.44);
  mb.lathe([[0.2, 2.4], [0.21, 2.46], [0.16, 2.5], [0.18, 2.56], [0.13, 2.6], [0.15, 2.66], [0.1, 2.7], [0.12, 2.76], [0.07, 2.8], [0.06, 2.95]], 9);
  mb.paint(0xb88a36).lathe([[0.2, 2.95], [0.24, 2.98], [0.03, 3.08], [0.09, 3.2], [0.03, 3.32], [0, 3.55]], 9);
}

/** +X points away from the trail; the open side faces it. Pad is about 20 x 18 m. */
export function ruin(kind: RuinKind, seed: number, colliders: LocalColliders): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const stone = kit.use('stone');
  const broken = (base: number, drop: number) => {
    const p = rng.range(0, 6);
    const f = rng.range(4, 7);
    return (t: number) => base - drop * (0.5 + 0.5 * Math.sin(t * f + p)) - drop * 0.35 * Math.sin(t * 17 + p * 3);
  };
  // Worn flagstones.
  for (let i = -4; i <= 4; i++) {
    for (let j = -3; j <= 3; j++) {
      if (rng.chance(0.3)) continue;
      stone.at(i * 1.8 + rng.range(-0.1, 0.1), -0.22, j * 1.9 + rng.range(-0.1, 0.1), rng.range(-0.06, 0.06), 1, rng.range(-0.02, 0.02), rng.range(-0.02, 0.02));
      stone.paint(STONES[rng.int(0, 3)], rng.range(0.75, 0.95)).box(0, 0, 0, 1.7, 0.27, 1.8, rng, 0.03);
    }
  }
  const wall = (a: readonly [number, number], b: readonly [number, number], options: WallOptions) => {
    blockWall(stone, rng, a, b, options);
    // Colliders skip the openings that reach the ground.
    let from = 0;
    const at = (t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (const [o0, o1] of options.openings ?? []) {
      colliders.wall(...at(from), ...at(Math.max(from, o0 - 0.01)), 0.35, 3);
      from = o1 + 0.01;
    }
    if (from < 1) colliders.wall(...at(from), ...at(1), 0.35, 3);
  };
  const post = (x: number, z: number, h: number, whole: boolean) => {
    pillar(stone, rng, x, z, h, whole);
    colliders.circle(x, z, 0.55, h);
  };

  if (kind === 'courtyard') {
    wall([-7.5, -7.5], [7.5, -7.5], { height: broken(3.6, 1.7), openings: [[0.42, 0.56, 2.4]] });
    wall([7.5, -7.5], [7.5, 7.5], { height: broken(4.4, 1.5) });
    wall([7.5, 7.5], [-6, 7.5], { height: broken(3.2, 2) });
    wall([-7.5, -7.5], [-7.5, -3], { height: broken(2.6, 1.2) });
    post(-2.5, -3, 3.3, true);
    post(-2.5, 3, 2.1, false);
    post(3, -3, 1.4, false);
    post(3, 3, 3.3, true);
    statue(stone, rng, 5.4, 0, -Math.PI / 2, rng.chance(0.5));
    colliders.circle(5.4, 0, 0.95, 3);
    rubble(stone, rng, 3, 5, 2, 7);
  } else if (kind === 'hall') {
    wall([7.6, -7], [7.6, 7], { height: (t) => 5.2 - 9 * Math.abs(t - 0.5) * Math.abs(t - 0.4), openings: [[0.44, 0.56, 2.7]] });
    wall([7.6, -7], [1.5, -7], { height: (t) => 4.6 - 3.4 * t });
    wall([7.6, 7], [3.5, 7], { height: (t) => 4.2 - 3 * t });
    const rows = [-6, -2.2, 1.6, 5];
    for (const x of rows) {
      for (const z of [-3.4, 3.4]) {
        const whole = rng.chance(0.55);
        post(x, z, whole ? 3.6 : rng.range(0.9, 2.6), whole);
      }
    }
    // A fallen lintel leaning on a drum.
    stone.at(-3.5, 0.1, 0.4, 0.5, 1, 0, 0.16).paint(STONES[2]).box(0, 0, 0, 3.4, 0.45, 0.6, rng, 0.03);
    rubble(stone, rng, 2.5, 0, 3, 8);
  } else if (kind === 'chortens') {
    for (let i = 0; i < 3; i++) {
      const z = (i - 1) * 4.8;
      chorten(kit.use('painted'), 3.4, 0.35, z, i === 1 ? 1.35 : 1.05);
      stone.at(3.4, 0, z).paint(STONES[1]).box(0, -0.3, 0, 3.6, 0.65, 3.6, rng, 0.03);
      colliders.circle(3.4, z, i === 1 ? 1.95 : 1.85, 4);
    }
    wall([7.8, -8], [7.8, 8], { height: broken(2.2, 0.9) });
    wall([-3, -8], [6, -8], { height: broken(1.7, 0.8) });
    // Mani wall: carved slabs propped along the approach.
    wall([-5.5, 7], [4, 7], { height: () => 1.05 });
    for (let i = 0; i < 11; i++) {
      stone.at(-5.2 + i * 0.85, 0.15, 6.5, 0, 1, -0.22).paint(STONES[i % 4], 1.12).box(0, 0, 0, 0.62, rng.range(0.6, 0.95), 0.12, rng, 0.03);
    }
    rubble(stone, rng, -1, -5, 2, 5);
  } else {
    const h = broken(7.4, 2.2);
    wall([0, -3.6], [7.2, -3.6], { height: h, openings: [[0.4, 0.6, 5.4]] });
    wall([7.2, -3.6], [7.2, 3.6], { height: (t) => 7.8 - 1.4 * Math.sin(t * 6) });
    wall([7.2, 3.6], [0, 3.6], { height: (t) => 6.8 - 4.2 * t });
    wall([0, 3.6], [0, -3.6], { height: (t) => 2.8 + 3.8 * t * t, openings: [[0.36, 0.64, 2.8]] });
    statue(stone, rng, -4.6, -3.4, -Math.PI / 2, true);
    colliders.circle(-4.6, -3.4, 0.95, 3);
    statue(stone, rng, -4.6, 3.4, -Math.PI / 2, false);
    colliders.circle(-4.6, 3.4, 0.95, 3);
    rubble(stone, rng, 2, 6, 2, 9);
  }
  return kit;
}

/** Tall gateway the trail runs through; opening 7 m wide. Local +Z is the way ahead. */
export function portal(seed: number, colliders: LocalColliders): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const stone = kit.use('stone');
  for (const side of [-1, 1]) {
    stone.at(side * 4.3, 0, 0).paint(STONES[1]).box(0, -0.8, 0, 1.7, 1.3, 1.9, rng, 0.03);
    let y = 0.5;
    while (y < 4.7) {
      const h = rng.range(0.45, 0.6);
      stone.paint(STONES[rng.int(0, 3)], rng.range(0.9, 1.05)).box(-0.33, y, 0, 0.68, h - 0.02, 1.5, rng, 0.02).box(0.36, y, 0, 0.7, h - 0.02, 1.5, rng, 0.02);
      y += h;
    }
    colliders.circle(side * 4.3, 0, 0.95, 5);
    const top = rng.range(2.2, 3.2);
    blockWall(stone, rng, [side * 5.1, 0], [side * 12.5, 0], { height: (t) => top - 2.1 * t - 0.4 * Math.sin(t * 14) });
    colliders.wall(side * 5.1, 0, side * 11.5, 0, 0.35, 2);
  }
  stone.at(0, 0, 0).paint(STONES[2]).box(0, 4.75, 0, 10.4, 0.55, 1.4, rng, 0.04, true);
  stone.paint(STONES[0]).box(-0.8, 5.3, 0, 7.4, 0.42, 1.7, rng, 0.05, true).box(-1.2, 5.72, 0, 4.6, 0.4, 1.2, rng, 0.05);
  const painted = kit.use('painted').at(0, 0, 0);
  painted.paint(0x8e3a28).box(0, 4.86, -0.71, 10, 0.3, 0.06).box(0, 4.86, 0.71, 10, 0.3, 0.06);
  painted.paint(0xb58b3e);
  for (let i = -4; i <= 4; i++) painted.box(i * 1.1, 4.92, -0.76, 0.24, 0.18, 0.04).box(i * 1.1, 4.92, 0.76, 0.24, 0.18, 0.04);
  return kit;
}

/** Timber stage gate hung with flags. Local +Z is the way ahead. */
export function gate(seed: number, colliders: LocalColliders): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const wood = kit.use('wood');
  const stone = kit.use('stone');
  const painted = kit.use('painted');
  for (const side of [-1, 1]) {
    wood.at(side * 3.5, 0, 0).paint(0x6b4a30).tube([0, -0.8, 0], [side * -0.12, 5.3, 0], 0.24, 0.19, 8, true);
    painted.at(side * 3.44, 0, 0);
    painted.paint(0x9c3626).lathe([[0.255, 2.4], [0.255, 2.75]], 8).paint(0x2f5d7c).lathe([[0.25, 2.8], [0.25, 2.95]], 8);
    painted.paint(0xc79a3f).lathe([[0.22, 5.2], [0.26, 5.35], [0.1, 5.6], [0, 5.85]], 8);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.28;
      stone.at(side * 3.5 + Math.sin(a) * 0.55, 0.12, Math.cos(a) * 0.55, a, rng.range(0.24, 0.4)).paint(STONES[i % 4]).rock(seed + i, 0, 5, 0.2, 0.8);
    }
    stone.at(side * 3.5, 0.45, 0, 1, [0.5, 0.35, 0.5]).rock(seed + 30, 1, 6, 0.2, 0.8);
    colliders.circle(side * 3.5, 0, 0.7, 5);
  }
  wood.at(0, 0, 0).paint(0x5f4129).tube([-4.4, 4.75, 0], [4.4, 4.75, 0], 0.17, 0.17, 8, true).tube([-4.1, 4.15, 0], [4.1, 4.15, 0], 0.1, 0.1, 6, true);
  for (let i = -2; i <= 2; i++) wood.tube([i * 1.1, 4.15, 0], [i * 1.1, 4.75, 0], 0.06, 0.06, 5);
  painted.at(0, 0, 0).paint(0xc79a3f).box(0, 4.24, 0, 0.7, 0.42, 0.1).paint(0x9c3626).box(0, 4.3, 0, 0.5, 0.3, 0.14);
  return kit;
}

/** The pass shrine: a great chorten on steps, with side cairns. Local +Z is the way ahead. */
export function shrine(seed: number, colliders: LocalColliders): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const stone = kit.use('stone');
  const steps = [[8.2, 0.34], [6.9, 0.32], [5.7, 0.3]] as const;
  let y = 0;
  for (const [size, h] of steps) {
    // Each step is a ring of blocks around a slab.
    const count = Math.round(size / 1.15);
    for (let i = 0; i < count; i++) {
      const p = -size / 2 + (i + 0.5) * (size / count);
      const w = size / count - 0.03;
      stone.at(0, 0, 0);
      stone.paint(STONES[rng.int(0, 3)], rng.range(0.9, 1.08)).box(p, y - (y ? 0.05 : 0.7), -size / 2 + 0.4, w, h + (y ? 0.05 : 0.7), 0.8, rng, 0.02);
      stone.paint(STONES[rng.int(0, 3)], rng.range(0.9, 1.08)).box(p, y - (y ? 0.05 : 0.7), size / 2 - 0.4, w, h + (y ? 0.05 : 0.7), 0.8, rng, 0.02);
      stone.box(-size / 2 + 0.4, y - (y ? 0.05 : 0.7), p, 0.8, h + (y ? 0.05 : 0.7), w, rng, 0.02).box(size / 2 - 0.4, y - (y ? 0.05 : 0.7), p, 0.8, h + (y ? 0.05 : 0.7), w, rng, 0.02);
    }
    stone.paint(STONES[1]).box(0, y, 0, size - 1.4, h - 0.02, size - 1.4);
    y += h;
  }
  chorten(kit.use('painted'), 0, y + 0.6, 0, 2.7);
  colliders.wall(-1.4, 0, 1.4, 0, 2.9, 10);
  const snow = kit.use('snow').paint(0xf3f7fb);
  for (const [x, z, s] of [[-3.7, 2.6, 0.9], [3.6, 3.1, 1.1], [3.9, -1.4, 0.7]] as const) snow.at(x, 0.1, z, x, [s, s * 0.4, s]).rock(seed + Math.round(x * 9), 1, 2, 0.12, 1);
  return kit;
}

export interface Tread { x: number; y: number; z: number; yaw: number }

/**
 * Stone steps laid over a ramp, with what is left of the terrace walls beside
 * them and pillars or watchers at the top. `ground` gives local heights.
 */
export function stairs(seed: number, treads: readonly Tread[], ground: (x: number, z: number) => number, colliders: LocalColliders): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const stone = kit.use('stone');
  for (const tread of treads) {
    let x = -2.7;
    while (x < 2.6) {
      const w = Math.min(rng.range(1.1, 2.1), 2.7 - x);
      if (w > 0.35 && !rng.chance(0.07)) {
        // Every stone lies on its own bit of slope, so none digs its end into the hillside.
        const cos = Math.cos(tread.yaw);
        const sin = Math.sin(tread.yaw);
        const y0 = ground(tread.x + cos * x, tread.z - sin * x);
        const y1 = ground(tread.x + cos * (x + w), tread.z - sin * (x + w));
        const mid = x + w / 2;
        stone.at(tread.x + cos * mid, (y0 + y1) / 2 + 0.05, tread.z - sin * mid, tread.yaw, 1, 0, Math.atan2(y1 - y0, w)).paint(STONES[rng.int(0, 3)], rng.range(0.86, 1.04));
        stone.box(0, -0.42 + rng.range(-0.02, 0.02), 0, w - 0.03, 0.47, 0.86, rng, 0.025);
      }
      x += w;
    }
  }
  const top = treads[treads.length - 1];
  const middle = treads[Math.floor(treads.length * 0.55)];
  for (const side of [-1, 1]) {
    // Terrace wall running off from the stair, crumbling as it goes.
    if (rng.chance(0.8)) {
      const reach = rng.range(6, 12);
      const h = rng.range(0.9, 1.7);
      let from = 3.7;
      while (from < 3.7 + reach) {
        const to = Math.min(from + 3.2, 3.7 + reach);
        const x0 = middle.x + side * from;
        const x1 = middle.x + side * to;
        const y = ground((x0 + x1) / 2, middle.z);
        const part = new MeshBuilder();
        blockWall(part, rng, [x0, middle.z], [x1, middle.z], { height: (t) => h * (1 - 0.6 * ((from - 3.7 + t * 3.2) / reach)) + 0.25 * Math.sin(t * 9 + from), footing: 1.1 });
        stone.append(part, 0, y, 0);
        colliders.wall(x0, middle.z, x1, middle.z, 0.36, y + h * 0.9);
        from = to;
      }
    }
    const x = top.x + Math.tan(top.yaw) * 1.6 + side * rng.range(4.5, 5.3);
    const z = top.z + 1.6;
    const y = ground(x, z);
    const roll = rng.next();
    if (roll > 0.8) continue;
    const part = new MeshBuilder();
    if (roll < 0.28) {
      statue(part, rng, x, z, side > 0 ? -Math.PI * 0.6 : Math.PI * 0.6, rng.chance(0.4));
      colliders.circle(x, z, 0.95, y + 3);
    } else {
      const whole = rng.chance(0.35);
      const h = whole ? 3.4 : rng.range(0.9, 2.5);
      pillar(part, rng, x, z, h, whole);
      colliders.circle(x, z, 0.6, y + h);
    }
    stone.append(part, 0, y, 0);
  }
  return kit;
}

/** Plank-and-rope footbridge. Local origin at the first end, +Z along the deck. */
/** The planks are a kit of their own: the rope-bridge obstacle takes them over and lets them fall. */
export function ropeBridge(bridge: Bridge, seed: number): { frame: Kit; planks: Kit } {
  const kit = new Kit();
  const deckKit = new Kit();
  const rng = new Rng(seed);
  const boards = deckKit.use('wood');
  const wood = kit.use('wood');
  const rope = kit.use('painted');
  const L = bridge.length;
  const rise = bridge.y1 - bridge.y0;
  const deck = (t: number) => rise * t - bridge.sag * 4 * t * (1 - t);
  const planks = Math.floor(L / 0.36);
  const w = bridge.halfWidth;
  for (let i = 0; i < planks; i++) {
    const t = (i + 0.5) / planks;
    const slope = Math.atan((deck(t + 0.02) - deck(t - 0.02)) / (0.04 * L));
    boards.at(rng.range(-0.05, 0.05), deck(t) - 0.09, t * L, rng.range(-0.025, 0.025), 1, -slope, rng.range(-0.012, 0.012));
    boards.paint([0x7a5a3c, 0x6b4d33, 0x86684a][i % 3], rng.range(0.82, 1.08)).box(0, 0, 0, w * 2 + rng.range(-0.12, 0.12), 0.085, 0.3, rng, 0.012, true);
  }
  const hand = (t: number) => rise * t + 1.35 - 0.55 * 4 * t * (1 - t);
  rope.at(0, 0, 0);
  const spans = 14;
  for (const side of [-1, 1]) {
    const x = side * (w + 0.06);
    for (let i = 0; i < spans; i++) {
      const t0 = i / spans;
      const t1 = (i + 1) / spans;
      const a: P3 = [x, hand(t0), t0 * L];
      const b: P3 = [x, hand(t1), t1 * L];
      rope.paint(0xa38c62).tube(a, b, 0.04, 0.04, 4);
      rope.paint(0x8d7852).tube([x, deck(t0) - 0.08, t0 * L], [x, deck(t1) - 0.08, t1 * L], 0.045, 0.045, 3);
      rope.paint(0x9a845c).tube([x, deck(t1) - 0.06, t1 * L], b, 0.018, 0.018, 3);
      rope.tube([x, deck(t1) - 0.06, t1 * L], a, 0.015, 0.015, 3);
    }
    for (const end of [0, 1]) {
      const z = end * L + (end ? 0.25 : -0.25);
      const y = deck(end);
      wood.at(x + side * 0.12, y, z, 0, 1, 0, side * -0.04).paint(0x5b402a).tube([0, -1.2, 0], [0, 1.85, 0], 0.16, 0.13, 7, true);
      rope.at(0, 0, 0).paint(0xa38c62).tube([x, y + 1.35, z], [x + side * 0.5, y - 0.1, z + (end ? 2.4 : -2.4)], 0.035, 0.035, 3);
    }
  }
  return { frame: kit, planks: deckKit };
}

/** Ring of stones and charred logs. Flames are drawn by the scenery module. */
export function campfire(seed: number, camp: boolean): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const rock = kit.use('rock').paint(0x6f6860);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + rng.range(-0.1, 0.1);
    rock.at(Math.sin(a) * 0.78, 0.06, Math.cos(a) * 0.78, a, [rng.range(0.19, 0.26), rng.range(0.15, 0.22), 0.18]).rock(seed + i, 1, 6, 0.2, 0.85);
  }
  const wood = kit.use('wood').at(0, 0, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    wood.paint(i % 2 ? 0x2c211b : 0x4a3526).tube([Math.sin(a) * 0.58, 0.05, Math.cos(a) * 0.58], [Math.sin(a + 0.5) * 0.05, 0.42, Math.cos(a + 0.5) * 0.05], 0.075, 0.05, 6, true);
  }
  // Seats, clear of the 2 m ring where people stand and warm their hands.
  const seats = camp ? [2.2, 4.4] : [1.2];
  for (const a of seats) {
    const x = Math.sin(a) * 2.7;
    const z = Math.cos(a) * 2.7;
    wood.at(x, 0.2, z, a + Math.PI / 2).paint(0x5f4732).tube([0, 0, -0.9], [0, 0, 0.9], 0.24, 0.21, 8, true);
    wood.paint(0xa3845c).tube([0, 0, -0.9], [0, 0, -0.93], 0.24, 0.02, 8);
  }
  return kit;
}

/** Ridge tent, 2.6 x 3.4 m, opening towards +Z. */
export function ridgeTent(mb: MeshBuilder, color: number, trim: number): void {
  const w = 1.35;
  const h = 1.75;
  const l = 1.75;
  const n = 6;
  // Fabric sags between ridge and pegs.
  const panel = (side: number, s: number, t: number): P3 => {
    const x = side * w * s;
    const y = h * (1 - s) - 0.16 * Math.sin(Math.PI * s) - 0.07 * Math.sin(Math.PI * t) * (1 - s);
    return [x, y, -l + 2 * l * t];
  };
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < 4; j++) {
        const a = panel(side, i / n, j / 4);
        const b = panel(side, (i + 1) / n, j / 4);
        const c = panel(side, (i + 1) / n, (j + 1) / 4);
        const d = panel(side, i / n, (j + 1) / 4);
        mb.paint(i === n - 1 ? trim : color, i % 2 ? 1 : 0.96);
        if (side > 0) mb.quad(a, d, c, b);
        else mb.quad(a, b, c, d);
      }
    }
  }
  // Back wall, dark doorway, parted flaps.
  mb.paint(color, 0.82).tri([-w, 0, -l], [0, h, -l], [w, 0, -l]);
  mb.paint(0x1d1713).tri([-w * 0.96, 0, l - 0.12], [w * 0.96, 0, l - 0.12], [0, h * 0.96, l - 0.12]);
  for (const side of [-1, 1]) {
    const outer: P3 = [side * w, 0, l];
    const inner: P3 = [side * w * 0.42, 0, l + 0.2];
    const top: P3 = [0, h, l];
    mb.paint(trim, 0.95);
    if (side > 0) mb.tri(outer, top, inner).tri(outer, inner, top);
    else mb.tri(outer, inner, top).tri(outer, top, inner);
  }
  mb.paint(0x4d3a2a).tube([0, 0, l + 0.02], [0, h + 0.12, l + 0.02], 0.03, 0.03, 5, true).tube([0, 0, -l - 0.02], [0, h + 0.12, -l - 0.02], 0.03, 0.03, 5, true);
  mb.paint(0xcfc6ae);
  mb.tube([0, h, l], [0, 0, l + 1.7], 0.012, 0.012, 3).tube([0, h, -l], [0, 0, -l - 1.7], 0.012, 0.012, 3);
  for (const side of [-1, 1]) for (const z of [-l * 0.8, 0, l * 0.8]) mb.tube([side * w * 0.8, 0.35, z], [side * (w + 0.7), 0, z], 0.01, 0.01, 3);
}

/** Expedition dome, 3.6 m across, door towards +Z. */
export function domeTent(mb: MeshBuilder, color: number, trim: number): void {
  const gores = 12;
  const bands = 6;
  const r = 1.8;
  const p = (i: number, j: number): P3 => {
    const t = (i / gores) * Math.PI * 2;
    const f = (j / bands) * Math.PI * 0.5;
    const seam = i % 2 === 0 ? 1.03 : 0.96;
    return [Math.sin(t) * Math.cos(f) * r * seam, Math.pow(Math.sin(f), 0.85) * 1.75, Math.cos(t) * Math.cos(f) * r * seam];
  };
  for (let i = 0; i < gores; i++) {
    for (let j = 0; j < bands; j++) {
      mb.paint(j === 0 || (i >> 1) % 3 === 0 ? trim : color, i % 2 ? 1 : 0.94);
      mb.quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
    }
  }
  mb.paint(0x201a17);
  const door: P3[] = [];
  for (let k = 0; k <= 8; k++) {
    const t = (k / 8) * Math.PI;
    const y = Math.sin(t) * 1.15;
    door.push([-Math.cos(t) * 0.62, y, Math.sqrt(Math.max(0, r * r * 1.04 - y * y * 1.02)) * 0.99 + 0.02]);
  }
  for (let k = 1; k < 8; k++) mb.tri([0, 0, r * 1.05], door[k + 1], door[k]).tri([0, 0, r * 1.05], door[k], door[k + 1]);
  mb.paint(trim, 0.8).tube([0.62, 0, r * 1.03], [0.75, 1.0, r * 0.92], 0.09, 0.07, 6, true);
}

export function crates(kit: Kit, seed: number): void {
  const rng = new Rng(seed);
  const wood = kit.use('wood');
  const painted = kit.use('painted');
  const spots = [[0, 0, 0, 0.8, 0.1], [0.95, 0, 0.1, 0.7, -0.3], [0.35, 0.62, 0.05, 0.62, 0.35], [-0.2, 0, 1.0, 0.6, 0.7]] as const;
  for (const [x, y, z, s, yaw] of spots) {
    wood.at(x, y, z, yaw).paint(0x8a6a44, rng.range(0.85, 1.1)).box(0, 0, 0, s, s * 0.76, s * 0.8);
    wood.paint(0x5f4529);
    for (const k of [-1, 1]) wood.box(k * s * 0.43, 0.01, 0, s * 0.1, s * 0.77, s * 0.84).box(0, s * (k > 0 ? 0.62 : 0.05), 0, s * 1.03, s * 0.1, s * 0.83);
  }
  // Duffels, a barrel and a coil of rope.
  painted.at(-1.1, 0.24, 0.3, 0.5).paint(0xb23b2a).tube([-0.45, 0, 0], [0.45, 0, 0], 0.25, 0.25, 9, true).tube([0.45, 0, 0], [-0.45, 0, 0], 0.25, 0.25, 9, true);
  painted.at(-1.0, 0.62, 0.35, 0.9).paint(0x2f6d8a).tube([-0.38, 0, 0], [0.38, 0, 0], 0.2, 0.2, 9, true).tube([0.38, 0, 0], [-0.38, 0, 0], 0.2, 0.2, 9, true);
  painted.at(1.9, 0, 0.5).paint(0x3f7a86).lathe([[0.27, 0], [0.31, 0.12], [0.32, 0.4], [0.31, 0.68], [0.27, 0.8], [0, 0.82]], 12);
  painted.paint(0xd8b25a);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * 6.283;
    const b = ((k + 1) / 12) * 6.283;
    for (let ring = 0; ring < 3; ring++) painted.at(1.1, 0.06 + ring * 0.08, 1.2).tube([Math.sin(a) * 0.3, 0, Math.cos(a) * 0.3], [Math.sin(b) * 0.3, 0, Math.cos(b) * 0.3], 0.045, 0.045, 4);
  }
}

/** Mouth of a cave set into a cliff; opening faces +Z. */
export function caveMouth(seed: number, ice: boolean): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const shell = kit.use(ice ? 'ice' : 'rock').paint(ice ? 0xa6d3e8 : 0x6e675f);
  const lobes = 11;
  for (let i = 0; i < lobes; i++) {
    const a = -0.25 + (i / (lobes - 1)) * (Math.PI + 0.5);
    const r = 3.95 + rng.range(-0.1, 0.35);
    const s = rng.range(0.95, 1.35);
    shell.at(-Math.cos(a) * r, Math.sin(a) * r * 1.05 - 0.2, rng.range(-0.5, 0.1), rng.range(0, 6), [s, s * 0.95, s * 1.35]).rock(seed + i, 1, 8, 0.28, 0.95);
  }
  for (const [x, y, s] of [[-5.3, 0.8, 2.3], [5.4, 1, 2.5], [-3.4, 5.1, 2.6], [3.2, 5.4, 2.7], [0, 6.6, 2.6]] as const) {
    shell.at(x, y, -2.6, x, [s, s, s * 1.1]).rock(seed + 50 + Math.round(x * 3), 2, 9, 0.3, 0.95);
  }
  // Throat: rings that fall away into the dark.
  const dark = kit.use('painted').at(0, 0, 0);
  const sides = 12;
  const tone = ice ? [0x2f5f7c, 0x12303f, 0x050c12] : [0x2c2824, 0x14110f, 0x040404];
  for (let k = 0; k < 3; k++) {
    const z0 = -k * 1.5;
    const z1 = z0 - 1.5;
    const r0 = 3.6 - k * 0.45;
    const r1 = r0 - 0.45;
    dark.paint(tone[k]);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * 6.283;
      const b = ((i + 1) / sides) * 6.283;
      const q = (t: number, r: number, z: number): P3 => [Math.cos(t) * r, Math.max(-0.4, Math.sin(t) * r), z];
      dark.quad(q(a, r0, z0), q(b, r0, z0), q(b, r1, z1), q(a, r1, z1));
      if (k === 2) dark.tri([0, 0.6, z1], q(a, r1, z1), q(b, r1, z1));
    }
  }
  if (ice) {
    for (let i = 0; i < 9; i++) {
      const x = -2.4 + i * 0.6;
      shell.at(x, Math.sqrt(Math.max(0, 12.5 - x * x)) - 0.25, 0.3).tube([0, 0, 0], [0, -rng.range(0.5, 1.3), 0], 0.13, 0, 5);
    }
  }
  return kit;
}
