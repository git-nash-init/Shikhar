/**
 * Built things: rope bridges, gates, the pass shrine, monastery ruins, rest
 * fires, cave mouths and tents. Each builder fills a Kit (one MeshBuilder per
 * material) in local space.
 */
import { clamp } from '../../core/noise';
import { Rng } from '../../core/rng';
import type { Bridge } from '../terrain';
import type { RuinKind } from '../sites';
import { BARK_GAIN, LEFT, RIGHT, TOP, WOOD_GAIN, MeshBuilder, type P3 } from './builder';

/** `glow` is for flames in lamps and live coals. */
export type KitMaterial = 'stone' | 'wood' | 'bark' | 'rock' | 'painted' | 'ice' | 'snow' | 'glow';

const GAIN: Partial<Record<KitMaterial, P3>> = { wood: WOOD_GAIN, bark: BARK_GAIN, stone: [1.2, 1.2, 1.2], rock: [1.3, 1.3, 1.3] };

export class Kit {
  readonly parts = new Map<KitMaterial, MeshBuilder>();

  use(material: KitMaterial): MeshBuilder {
    let mb = this.parts.get(material);
    if (!mb) this.parts.set(material, (mb = new MeshBuilder(GAIN[material])));
    return mb;
  }
}

/** Colliders in the structure's local space; the caller turns and shifts them. */
export interface LocalColliders {
  circle(x: number, z: number, r: number, top: number): void;
  wall(ax: number, az: number, bx: number, bz: number, half: number, top: number): void;
}

const STONES = [0xc4baa8, 0xaea594, 0xd2c6b0, 0xa0988a];
const MORTAR = 0x6f675b;

interface WallOptions {
  height: (t: number) => number;
  thickness?: number;
  /** Openings as [from, to, top] along 0..1. */
  openings?: readonly (readonly [number, number, number])[];
  /** How far the footing reaches below ground. */
  footing?: number;
}

/** Weak phones get walls of fewer, larger stones. Only looks change: footprints and colliders do not. */
export const masonry = { size: 1 };

/** Dry-stone wall of uneven courses with a broken top. */
function blockWall(mb: MeshBuilder, source: Rng, a: readonly [number, number], b: readonly [number, number], options: WallOptions): void {
  // Stones draw from their own stream, so their number cannot shift what is built after them.
  const rng = new Rng(source.int(1, 1e9));
  const { size } = masonry;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
  const thickness = options.thickness ?? 0.7;
  mb.at(a[0], 0, a[1], yaw);
  // Rubble core: what shows between the facing stones is dark packing, not daylight.
  const bays = Math.max(1, Math.round(length / 0.9));
  mb.paint(MORTAR);
  for (let i = 0; i < bays; i++) {
    const t0 = i / bays;
    const t1 = (i + 1) / bays;
    const top = Math.min(options.height(t0 + 0.01), options.height(t1 - 0.01), options.height((t0 + t1) / 2)) - 0.3;
    const hole = options.openings?.find(([from, to]) => t1 > from && t0 < to);
    const low = hole ? hole[2] + 0.1 : -(options.footing ?? 0.5);
    if (top - low > 0.15) mb.box((t0 + t1) * 0.5 * length, low, 0, length / bays, top - low, thickness * 0.8);
  }
  let y = -(options.footing ?? 0.5);
  let course = 0;
  while (y < 9) {
    const h = course === 0 ? 0.75 : rng.range(0.24, 0.46) * size;
    let x = course % 2 ? -0.3 : 0;
    let any = false;
    while (x < length) {
      const w = Math.min(rng.range(0.4, 1.25) * size, length - x + 0.05);
      const t = clamp((x + w / 2) / length, 0, 1);
      const inOpening = options.openings?.some(([from, to, top]) => t > from && t < to && y < top) ?? false;
      if (w > 0.2 && y + h * 0.5 < options.height(t)) {
        any = true;
        if (!inOpening) {
          // Damp and soot darken the footing; the top courses are bleached.
          mb.paint(STONES[rng.int(0, 3)], rng.range(0.78, 1.08) * (0.72 + 0.28 * clamp(y / 1.6, 0, 1)));
          let hidden = 0;
          if (size > 1) {
            // Only two of a stone's five faces show where others lie beside and above it.
            const solid = (at: number, up: number) => {
              const k = at / length;
              return k > 0.002 && k < 0.998 && up < options.height(k) - 0.2 && !options.openings?.some(([from, to]) => k > from - 0.04 && k < to + 0.04);
            };
            if (solid(x - 0.25, y + h)) hidden += LEFT;
            if (solid(x + w + 0.25, y + h)) hidden += RIGHT;
            if (solid(x, y + h + 0.25) && solid(x + w / 2, y + h + 0.25) && solid(x + w, y + h + 0.25)) hidden += TOP;
          }
          mb.box(x + w / 2, y, rng.range(-0.05, 0.05), w - 0.03, h - 0.018, thickness * rng.range(0.9, 1.12), rng, 0.03, false, hidden);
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

/** Tumbled masonry: dressed blocks at all angles among broken stone. */
function rubble(mb: MeshBuilder, rng: Rng, x: number, z: number, spread: number, count: number): void {
  for (let i = 0; i < count * 2; i++) {
    const a = rng.range(0, 6.28);
    const r = Math.sqrt(rng.next()) * spread;
    const px = x + Math.sin(a) * r;
    const pz = z + Math.cos(a) * r;
    mb.paint(STONES[rng.int(0, 3)], rng.range(0.75, 1.02));
    if (i % 2) {
      const s = rng.range(0.12, 0.42) * (1.2 - (0.5 * r) / spread);
      mb.at(px, s * 0.25, pz, rng.range(0, 6), [s * 1.2, s * 0.8, s], rng.range(-0.4, 0.4), 0).rock(i % 5, masonry.size > 1.3 ? 0 : 1, 9, 0.16, 0.85, { round: 0.05 });
    } else {
      mb.at(px, -0.06, pz, rng.range(0, 6), 1, rng.range(-0.45, 0.45), rng.range(-0.4, 0.4));
      mb.box(0, 0, 0, rng.range(0.35, 0.9), rng.range(0.22, 0.42), rng.range(0.32, 0.6), rng, 0.05);
    }
  }
}

/** A column that fell and came apart, drums in a row. */
function drums(mb: MeshBuilder, rng: Rng, x: number, z: number, yaw: number, count: number): void {
  let along = 0;
  for (let i = 0; i < count; i++) {
    const l = rng.range(0.7, 0.95);
    const turn = yaw + rng.range(-0.25, 0.25) * (i ? 1 : 0);
    mb.paint(STONES[rng.int(0, 3)], rng.range(0.8, 1));
    mb.at(x + Math.sin(yaw) * along, 0.27, z + Math.cos(yaw) * along, turn, 1, Math.PI / 2 + rng.range(-0.05, 0.05));
    mb.lathe([[0, -l / 2], [0.34, -l / 2], [0.38, -l / 2 + 0.05], [0.38, l / 2 - 0.05], [0.33, l / 2], [0, l / 2]], 10);
    along += l + rng.range(0.06, 0.35);
  }
}

/** A wall niche with a pointed hood and three butter lamps burning inside. +Z is its open face. */
function lampNiche(kit: Kit, rng: Rng, x: number, y: number, z: number, yaw: number): void {
  const stone = kit.use('stone');
  stone.at(x, y, z, yaw).paint(STONES[2]);
  stone.box(-0.42, 0, 0.1, 0.16, 0.8, 0.34, rng, 0.015).box(0.42, 0, 0.1, 0.16, 0.8, 0.34, rng, 0.015).box(0, -0.16, 0.14, 1.15, 0.16, 0.48, rng, 0.015).box(0, 0.8, 0.12, 1.2, 0.17, 0.44, rng, 0.02).box(0, 0.97, 0.08, 0.8, 0.14, 0.34, rng, 0.02);
  const painted = kit.use('painted').at(x, y, z, yaw);
  painted.paint(0x1a1310).box(0, 0, -0.02, 0.7, 0.8, 0.05).paint(0xa3402c).box(0, 0.8, 0.345, 1.02, 0.05, 0.02);
  for (const [lx, s] of [[-0.2, 1], [0.02, 1.15], [0.22, 0.9]] as const) {
    painted.at(x, y, z, yaw).paint(0xb98f45);
    const c = Math.cos(yaw);
    const n = Math.sin(yaw);
    painted.at(x + lx * c + 0.14 * n, y, z - lx * n + 0.14 * c, 0, s).lathe([[0.045, 0], [0.018, 0.03], [0.02, 0.06], [0.055, 0.1], [0.05, 0.105], [0, 0.095]], 8);
    kit.use('glow').at(x + lx * c + 0.14 * n, y + 0.1 * s, z - lx * n + 0.14 * c, 0, s).paint(0xffffff).lathe([[0.006, 0], [0.017, 0.03], [0.012, 0.06], [0, 0.1]], 6);
  }
}

/** Heavy timber door frame with a carved, painted lintel, for a wall opening `w` wide. */
function doorFrame(kit: Kit, rng: Rng, x: number, z: number, yaw: number, w: number, h: number): void {
  const wood = kit.use('wood').at(x, 0, z, yaw).paint(0xa07850);
  for (const side of [-1, 1]) wood.box((side * w) / 2, -0.1, 0, 0.2, h + 0.1, 0.86, rng, 0.012);
  wood.paint(0x8c6642).box(0, h, 0, w + 0.75, 0.26, 0.96, rng, 0.015);
  const painted = kit.use('painted').at(x, 0, z, yaw);
  painted.paint(0x8f3a29).box(0, h + 0.26, 0, w + 0.95, 0.12, 1.06);
  for (let i = 0; i * 0.22 < w + 0.7; i++) painted.paint(i % 2 ? 0xb8893c : 0x37657c).box(-w / 2 - 0.35 + i * 0.22, h + 0.38, 0, 0.12, 0.13, 1.12);
}

/** A robed stone watcher, about 3 m tall on its plinth. The heads have mostly fallen. */
function statue(mb: MeshBuilder, rng: Rng, x: number, z: number, yaw: number, headless: boolean): void {
  mb.at(x, 0, z, yaw).paint(STONES[3]);
  mb.box(0, -0.3, 0, 1.5, 0.75, 1.5, rng, 0.03).box(0, 0.45, 0, 1.2, 0.2, 1.2, rng, 0.02);
  mb.paint(0xb9b0a0);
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
  // Worn flagstones: uneven slabs, some lifted by roots, some gone.
  for (let j = 0; j < 11; j++) {
    const z = -6.6 + j * 1.24;
    let x = -8.4 + rng.range(-0.4, 0.4);
    while (x < 8) {
      const w = rng.range(0.9, 1.75);
      const wear = Math.hypot(x + 2, z) / 10;
      if (!rng.chance(0.1 + 0.4 * wear)) {
        stone.at(x + w / 2, -0.23 + rng.range(-0.02, 0.025), z, rng.range(-0.05, 0.05), 1, rng.range(-0.03, 0.03), rng.range(-0.03, 0.03));
        stone.paint(STONES[rng.int(0, 3)], rng.range(0.62, 0.88)).box(0, 0, 0, w - 0.06, 0.28, 1.16, rng, 0.05);
      }
      x += w;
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
    rubble(stone, rng, -5.5, 6, 1.6, 4);
    doorFrame(kit, rng, -0.15, -7.5, 0, 2.05, 2.3);
    lampNiche(kit, rng, 7.1, 1.15, -4, -Math.PI / 2);
    lampNiche(kit, rng, 7.1, 1.15, 4, -Math.PI / 2);
    drums(stone, rng, -2.4, 4.2, 0.9, 3);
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
    doorFrame(kit, rng, 7.6, 0, Math.PI / 2, 1.75, 2.6);
    lampNiche(kit, rng, 7.2, 1.2, -4.2, -Math.PI / 2);
    drums(stone, rng, 0.4, -1.1, -0.35, 4);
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
    doorFrame(kit, rng, 0, 0, Math.PI / 2, 1.95, 2.7);
    lampNiche(kit, rng, 6.8, 1.1, 0, -Math.PI / 2);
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
    // Now and then a board has snapped short on one side or been replaced with new wood.
    const mood = rng.next();
    const snapped = mood < 0.07 && i > 2 && i < planks - 3 ? rng.range(0.18, 0.34) : 0;
    const hand = rng.next() < 0.5 ? -1 : 1;
    boards.paint(mood > 0.93 ? 0xa88a62 : [0x7a5a3c, 0x6b4d33, 0x86684a, 0x74624f][i % 4], rng.range(0.74, 1.1));
    boards.box(hand * snapped * w * 0.5, 0, 0, w * (2 - snapped) + rng.range(-0.16, 0.16), rng.range(0.07, 0.095), rng.range(0.25, 0.31), rng, 0.014, true);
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
      // Lashings where the hangers meet the hand rope, some with a frayed tail in the wind.
      rope.paint(0x7f6a46).tube([x, hand(t1) - 0.05, t1 * L], [x, hand(t1) + 0.05, t1 * L], 0.055, 0.055, 5);
      if (i < spans - 1 && rng.next() < 0.4) {
        const long = rng.range(0.16, 0.42);
        for (let s = 0; s < 3; s++) {
          const from: P3 = [x + side * 0.04, hand(t1), t1 * L];
          rope.paint(0xb8a176, rng.range(0.8, 1.1)).tube(from, [x + side * rng.range(0.05, 0.16), hand(t1) - long * rng.range(0.7, 1.1), t1 * L + rng.range(-0.08, 0.08)], 0.012, 0.003, 3);
        }
      }
    }
    for (const end of [0, 1]) {
      const z = end * L + (end ? 0.25 : -0.25);
      const y = deck(end);
      wood.at(x + side * 0.12, y, z, 0, 1, 0, side * -0.04).paint(0x5b402a).tube([0, -1.2, 0], [0, 1.85, 0], 0.16, 0.13, 7, true);
      for (const at of [1.27, 1.35, 1.43]) rope.at(x + side * 0.12, y + at, z, 0, 1, 0, side * -0.04).paint(0xa38c62, rng.range(0.8, 1)).tube([0, -0.036, 0], [0, 0.036, 0], 0.165, 0.165, 8);
      rope.at(0, 0, 0).paint(0xa38c62).tube([x, y + 1.35, z], [x + side * 0.5, y - 0.1, z + (end ? 2.4 : -2.4)], 0.035, 0.035, 3);
    }
  }
  return { frame: kit, planks: deckKit };
}

/**
 * Ring of soot-blackened stones, an ash bed with live coals and half-burnt
 * logs. Flames are drawn by the scenery module. The camp's fire also has a
 * tripod with a kettle and logs to sit on.
 */
export function campfire(seed: number, camp: boolean): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const rock = kit.use('rock');
  const count = 12;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng.range(-0.08, 0.08);
    const s = rng.range(0.16, 0.25);
    const r = 0.76 + rng.range(-0.03, 0.06);
    rock.paint([0xa59b90, 0x8b8279, 0xb5a896][i % 3], rng.range(0.6, 0.85));
    rock.at(Math.sin(a) * r, s * 0.35, Math.cos(a) * r, a + rng.range(-0.4, 0.4), [s * 1.15, s * rng.range(0.75, 1), s * 0.9], rng.range(-0.2, 0.2)).rock(seed + (i % 4), camp ? 3 : 2, 9, 0.16, 0.85, { round: 0.07, lichen: 0 });
  }
  const ash = kit.use('painted').at(0, 0, 0);
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * 6.2832;
    const b = ((k + 1) / 14) * 6.2832;
    ash.paint(0x4a4540).tri([0, 0.075, 0], [Math.sin(a) * 0.4, 0.05, Math.cos(a) * 0.4], [Math.sin(b) * 0.4, 0.05, Math.cos(b) * 0.4], [0, 1, 0]);
    ash.paint(0x1d1a18).tri([Math.sin(a) * 0.4, 0.05, Math.cos(a) * 0.4], [Math.sin(a) * 0.78, 0.015, Math.cos(a) * 0.78], [Math.sin(b) * 0.78, 0.015, Math.cos(b) * 0.78], [0, 1, 0]);
    ash.tri([Math.sin(a) * 0.4, 0.05, Math.cos(a) * 0.4], [Math.sin(b) * 0.78, 0.015, Math.cos(b) * 0.78], [Math.sin(b) * 0.4, 0.05, Math.cos(b) * 0.4], [0, 1, 0]);
  }
  const glow = kit.use('glow');
  for (let i = 0; i < 9; i++) {
    const a = rng.range(0, 6.283);
    const r = rng.range(0.05, 0.3);
    const s = rng.range(0.03, 0.06);
    glow.paint(0xff7a30, rng.range(0.25, 0.7)).at(Math.sin(a) * r, 0.08, Math.cos(a) * r, a, [s * 1.3, s, s]).rock(i % 3, 0, 6, 0.2, 0.9);
  }
  // Logs leaning together: bark at the cold end, charcoal at the hot one.
  const bark = kit.use('bark').at(0, 0, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng.range(-0.15, 0.15);
    const out = rng.range(0.52, 0.66);
    const foot: P3 = [Math.sin(a) * out, 0.07, Math.cos(a) * out];
    const head: P3 = [Math.sin(a + 0.6) * 0.07, rng.range(0.34, 0.48), Math.cos(a + 0.6) * 0.07];
    const mid: P3 = [foot[0] * 0.5 + head[0] * 0.5, foot[1] * 0.5 + head[1] * 0.5, foot[2] * 0.5 + head[2] * 0.5];
    const r = rng.range(0.05, 0.075);
    bark.paint(0x8a7764).tube(foot, mid, r, r * 0.92, 7).paint(0x2a2522).tube(mid, head, r * 0.92, r * 0.6, 7, true);
    bark.paint(0xd9bf96).tube(foot, [foot[0] * 1.02, foot[1] - 0.004, foot[2] * 1.02], r, 0.005, 7);
  }
  if (camp) {
    // Tripod and kettle.
    const iron = kit.use('painted').at(0, 0, 0).paint(0x2a2826);
    const apex: P3 = [0, 1.62, 0];
    for (const a of [0.5, 2.6, 4.7]) iron.tube([Math.sin(a) * 0.98, 0, Math.cos(a) * 0.98], [Math.sin(a) * -0.05, 1.74, Math.cos(a) * -0.05], 0.018, 0.014, 5);
    iron.tube(apex, [0, 1.16, 0], 0.007, 0.007, 3);
    iron.paint(0x3a3633).at(0, 0.82, 0).lathe([[0, 0], [0.13, 0.005], [0.165, 0.05], [0.16, 0.13], [0.115, 0.19], [0.075, 0.205], [0.07, 0.22], [0.02, 0.23], [0.022, 0.255], [0, 0.265]], 14);
    iron.tube([0.14, 0.09, 0], [0.25, 0.19, 0], 0.03, 0.017, 6);
    for (let k = 0; k < 8; k++) {
      const p = (t: number): P3 => [0, 0.17 + Math.sin(t * Math.PI) * 0.17, Math.cos(t * Math.PI) * 0.13];
      iron.tube(p(k / 8), p((k + 1) / 8), 0.008, 0.008, 4);
    }
  }
  // Seats, clear of the 2 m ring where people stand and warm their hands.
  const seats = camp ? [2.2, 4.4] : [1.2];
  for (const a of seats) seatLog(kit, rng, Math.sin(a) * 2.75, Math.cos(a) * 2.75, a + Math.PI / 2 + rng.range(-0.1, 0.1), camp ? 14 : 9);
  return kit;
}

/** A length of trunk, sawn at both ends, bedded on the ground. */
function seatLog(kit: Kit, rng: Rng, x: number, z: number, yaw: number, sides: number): void {
  const bark = kit.use('bark').at(x, 0.19, z, yaw);
  const l = 0.98;
  const r = (t: number, a: number) => (0.255 - 0.03 * t) * (1 + 0.045 * Math.sin(a * 3 + t * 4) + 0.03 * Math.sin(a * 5 - t * 7));
  bark.paint(0xb8a28c).patch(sides, 5, (s, t) => {
    const a = s * 6.2832;
    return [Math.sin(a) * r(t, a), Math.cos(a) * r(t, a), (t - 0.5) * 2 * l];
  }, (s, t) => (0.62 + 0.38 * Math.max(0, Math.cos(s * 6.2832) * 0.5 + 0.5)) * (0.93 + 0.07 * Math.sin(t * 19 + s * 11)));
  // End grain: heart, rings and a rim of bark.
  const wood = kit.use('wood').at(x, 0.19, z, yaw);
  for (const end of [-1, 1]) {
    const t = end < 0 ? 0 : 1;
    const rings = [0, 0.3, 0.55, 0.8, 0.95];
    const tones = [0xb98f5e, 0xe0bd88, 0xcaa470, 0xe6c794];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * -6.2832 * end;
      const b = ((k + 1) / sides) * -6.2832 * end;
      const p = (q: number, w: number): P3 => [Math.sin(w) * r(t, w) * q, Math.cos(w) * r(t, w) * q, end * (l + 0.004)];
      for (let i = 0; i < 4; i++) {
        wood.paint(tones[i], 1.1);
        if (i) wood.tri(p(rings[i], b), p(rings[i], a), p(rings[i + 1], a), [0, 0, end]);
        wood.tri(p(rings[i], b), p(rings[i + 1], a), p(rings[i + 1], b), [0, 0, end]);
      }
      bark.paint(0x8d7a66).tri(p(0.95, b), p(0.95, a), p(1, a), [0, 0, end]).tri(p(0.95, b), p(1, a), p(1, b), [0, 0, end]);
    }
  }
}

/** A guy line from the canvas to a wooden peg, with a slack belly and a slider. */
function guyLine(kit: Kit, from: P3, to: P3): void {
  const rope = kit.use('painted').paint(0xd8ccb0);
  const mid: P3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 0.05, (from[2] + to[2]) / 2];
  rope.tube(from, mid, 0.008, 0.008, 3).tube(mid, to, 0.008, 0.008, 3);
  kit.use('painted').paint(0x7a5a3c).tube([to[0], -0.08, to[2]], [to[0] * 1.02, 0.14, to[2] * 1.02], 0.018, 0.022, 5, true);
}

export interface TentLook { canvas: number; trim: number; door: number }

/**
 * Canvas ridge tent, 2.7 x 3.6 m, opening towards +Z: cloth sagging between
 * ridge pole, eaves and pegs, stitched seams, flaps tied back and a bedroll
 * inside. Everything is relative to the kit's position.
 */
export function ridgeTent(kit: Kit, look: TentLook, scale: number, seed: number): void {
  const rng = new Rng(seed);
  const mb = kit.use('painted').at(0, 0, 0, 0, scale);
  const w = 1.4;
  const h = 1.85;
  const l = 1.8;
  const eave = 0.42;
  const wrinkle = rng.range(0, 6);
  // s: ridge to eave to ground. t: back to front.
  const skin = (side: number, lift = 0) => (s: number, t: number): P3 => {
    const z = -l + 2 * l * t;
    const sag = Math.sin(Math.PI * t);
    if (s < 0.75) {
      const q = s / 0.75;
      const x = side * (w * 0.86) * q;
      const y = h + (eave - h) * q - 0.075 * Math.sin(Math.PI * q) - 0.06 * sag * (1 - q) - 0.045 * Math.abs(Math.sin(t * Math.PI * 2)) * q;
      const fold = 0.014 * Math.sin(t * 22 + q * 6 + wrinkle) * q + 0.01 * Math.sin(t * 9 - q * 11);
      return [x + side * (fold + lift), y + fold + lift, z];
    }
    const q = (s - 0.75) / 0.25;
    return [side * (w * 0.86 + w * 0.12 * q + 0.02 * Math.sin(t * 26 + wrinkle) + lift), eave * (1 - q) - 0.02 - 0.04 * Math.abs(Math.sin(t * Math.PI * 2)) * (1 - q), z];
  };
  const weather = (s: number, t: number) => (0.96 + 0.06 * Math.sin(t * 13 + s * 5)) * (s > 0.86 ? 0.72 : 1) * (Math.abs(((t * 4) % 1) - 0.5) > 0.47 ? 0.8 : 1) * (Math.abs(s - 0.74) < 0.03 ? 0.82 : 1);
  for (const side of [-1, 1]) {
    mb.paint(look.canvas);
    const f = skin(side);
    if (side > 0) mb.patch(14, 18, f, weather);
    else mb.patch(14, 18, (s, t) => f(s, 1 - t), (s, t) => weather(s, 1 - t));
  }
  // A strip of trim over the ridge.
  mb.paint(look.trim).patch(4, 10, (s, t) => {
    const a = (s - 0.5) * 2;
    const p = skin(a < 0 ? -1 : 1, 0.012)(Math.abs(a) * 0.12, t);
    return p;
  });
  // Back wall, gently bellied.
  mb.paint(look.canvas, 0.86);
  const gable = (s: number, y: number) => (y > eave ? w * 0.86 * ((h - y) / (h - eave)) : w * (0.98 - 0.12 * (y / eave))) * s;
  mb.patch(6, 6, (s, t) => [gable(1 - 2 * s, h * t * 0.985), h * t * 0.985, -l - 0.05 * Math.sin(Math.PI * s) * Math.sin(Math.PI * t)], (_s, t) => 0.8 + 0.2 * t);
  // The inside: floor, bedroll, blanket and a pillow in warm shade.
  mb.paint(0x4b3c2e).quad([-w * 0.94, 0.012, l - 0.05], [w * 0.94, 0.012, l - 0.05], [w * 0.94, 0.012, -l], [-w * 0.94, 0.012, -l]);
  for (const [x, tone, over] of [[-0.55, 0x7d3a2b, 0xb98a4a], [0.5, 0x34566a, 0xa8433a]] as const) {
    mb.paint(tone).patch(6, 8, (s, t) => [x - 0.33 + 0.66 * s, 0.03 + 0.13 * Math.pow(Math.sin(Math.PI * s), 0.5) + 0.02 * Math.sin(t * 9 + s * 4), l - 0.35 - 2.2 * (1 - t)], (s) => 0.7 + 0.3 * Math.sin(Math.PI * s));
    mb.paint(over).patch(6, 4, (s, t) => [x - 0.36 + 0.72 * s, 0.05 + 0.15 * Math.pow(Math.sin(Math.PI * s), 0.5) + 0.03 * Math.sin(t * 7), l - 0.35 - 1 * (1 - t)], (s, t) => (Math.floor(t * 5) % 2 ? 0.75 : 1) * (0.7 + 0.3 * Math.sin(Math.PI * s)));
  }
  // Door flaps rolled back against the poles.
  for (const side of [-1, 1]) {
    mb.paint(look.door);
    const flap = (s: number, t: number): P3 => {
      const y = h * 0.97 * (1 - t);
      const edge = gable(1, Math.max(0.001, y));
      const open = 0.24 + 0.42 * Math.pow(t, 1.4) * (t > 0.6 ? 1 - (t - 0.6) * 0.5 : 1);
      const x = edge * (1 - s * open * 0.92);
      return [side * x, y, l + 0.03 + s * (0.1 + 0.2 * t) + 0.035 * Math.sin(s * 11 + t * 3)];
    };
    if (side > 0) mb.patch(6, 9, (s, t) => flap(1 - s, t), (s) => 0.85 + 0.15 * s);
    else mb.patch(6, 9, flap, (s) => 1 - 0.15 * s);
    mb.paint(0xd8ccb0).tube([side * w * 0.44, 0.78, l + 0.2], [side * w * 0.66, 0.84, l + 0.05], 0.016, 0.016, 4);
  }
  // Poles, ridge pole and guys.
  const wood = kit.use('wood').at(0, 0, 0, 0, scale);
  wood.paint(0xb08a5e);
  for (const z of [l + 0.05, -l - 0.05]) wood.tube([0, -0.1, z], [0, h + 0.16, z], 0.035, 0.028, 7, true);
  wood.tube([0, h - 0.02, -l - 0.1], [0, h - 0.02, l + 0.1], 0.026, 0.026, 6, true);
  kit.use('painted').at(0, 0, 0, 0, scale);
  guyLine(kit, [0, h + 0.08, l + 0.05], [0.25, 0, l + 1.6]);
  guyLine(kit, [0, h + 0.08, -l - 0.05], [-0.1, 0, -l - 1.5]);
  for (const side of [-1, 1]) for (const z of [-l, -l * 0.34, l * 0.34, l]) guyLine(kit, [side * w * 0.86, eave + 0.01, z], [side * (w + 0.72), 0, z * 1.08]);
}

/** Expedition dome, 3.6 m across, door towards +Z: taut nylon over crossing hoops, with a fly and a porch. */
export function domeTent(kit: Kit, look: TentLook, scale: number): void {
  const mb = kit.use('painted').at(0, 0, 0, 0, scale);
  const r = 1.8;
  const h = 1.72;
  const hoops = 6;
  const skin = (a: number, f: number, lift: number): P3 => {
    // Cloth pulls in between the hoops.
    const seam = Math.abs(Math.sin((a * hoops) / 2));
    const k = (1 - 0.055 * Math.sin(Math.PI * Math.min(1, f + 0.12)) * Math.pow(seam, 0.8)) * r + lift;
    return [Math.sin(a) * Math.cos(f * 1.5708) * k, Math.pow(Math.sin(f * 1.5708), 0.86) * (h + lift), Math.cos(a) * Math.cos(f * 1.5708) * k];
  };
  const seamShade = (s: number) => (Math.abs(((s * hoops) % 1 + 1) % 1 - 0.5) > 0.465 ? 0.72 : 1);
  mb.paint(look.canvas).patch(48, 10, (s, t) => skin(-s * 6.2832, t, 0), (s, t) => seamShade(s) * (t < 0.08 ? 0.7 : 0.94 + 0.06 * Math.sin(s * 40 + t * 9)));
  // Rain fly over the top with a scalloped hem.
  mb.paint(look.trim).patch(48, 6, (s, t) => {
    const a = -s * 6.2832;
    const hem = 0.44 + 0.07 * Math.abs(Math.sin(a * hoops * 0.5));
    return skin(a, hem + (1 - hem) * t, 0.045);
  }, (s) => seamShade(s) * (0.96 + 0.05 * Math.sin(s * 50)));
  // Hoops.
  mb.paint(0x3a3d40);
  for (let i = 0; i < hoops; i++) {
    const a = (i / hoops) * 6.2832;
    for (let k = 0; k < 7; k++) mb.tube(skin(a, k / 7.6, 0.015), skin(a, (k + 1) / 7.6, 0.015), 0.013, 0.013, 4);
  }
  // Dark doorway with a rolled flap, and a sleeping mat seen inside.
  const arch = (s: number, t: number, z: number): P3 => {
    const y = 1.12 * Math.sin(Math.PI * s) * t;
    const x = -Math.cos(Math.PI * s) * 0.62 * t;
    const depth = Math.sqrt(Math.max(0, r * r - x * x - (y * 1.06) ** 2 * 1.05));
    return [x, y + 0.01, depth + z];
  };
  mb.paint(0x17120f).patch(12, 4, (s, t) => arch(s, 1 - t, 0.03));
  mb.paint(look.door);
  for (let k = 0; k < 12; k++) mb.tube(arch(k / 12, 1, 0.045), arch((k + 1) / 12, 1, 0.045), 0.026, 0.026, 5);
  mb.paint(look.door, 0.9).tube([0.66, 0.04, r + 0.06], [0.62, 0.95, r * 0.9], 0.085, 0.055, 8, true);
  mb.paint(0x8a5a36).patch(6, 4, (s, t) => [-0.45 + 0.9 * s, 0.03 + 0.07 * Math.sin(Math.PI * s), r + 0.55 - t * 0.9], () => 1);
  for (let i = 0; i < hoops; i++) {
    const a = ((i + 0.5) / hoops) * 6.2832;
    if (Math.cos(a) > 0.9) continue;
    guyLine(kit, skin(a, 0.46, 0.05), [Math.sin(a) * 2.75, 0, Math.cos(a) * 2.75]);
  }
}

/** One planked crate standing on y. */
function crate(kit: Kit, rng: Rng, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number): void {
  const wood = kit.use('wood').at(x, y, z, yaw);
  const tone = rng.range(0.85, 1.1);
  wood.paint(0x5b4632).box(0, 0.02, 0, sx * 0.94, sy * 0.95, sz * 0.94);
  const boards = 4;
  for (let i = 0; i < boards; i++) {
    const h = sy / boards;
    wood.paint([0xc49a66, 0xb48a58, 0xcfa873][(i + rng.int(0, 2)) % 3], tone * rng.range(0.85, 1.08));
    for (const side of [-1, 1]) {
      wood.box(0, i * h + 0.006, side * sz * 0.485, sx, h - 0.014, 0.03, rng, 0.004).box(side * sx * 0.485, i * h + 0.006, 0, 0.03, h - 0.014, sz * 0.96, rng, 0.004);
    }
    wood.box(0, sy - 0.012, (i - (boards - 1) / 2) * (sz / boards), sx * 1.02, 0.03, sz / boards - 0.012, rng, 0.004);
  }
  wood.paint(0x8d683f, tone);
  for (const a of [-1, 1]) for (const b of [-1, 1]) wood.box(a * sx * 0.47, 0, b * sz * 0.5, 0.075, sy + 0.005, 0.045, rng, 0.003);
  const rope = kit.use('painted').at(x, y, z, yaw).paint(0xcdb98e);
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const p = (t: number): P3 => [side * (sx * 0.5 + 0.02 + 0.05 * Math.sin(t * Math.PI)), sy * 0.68 - 0.07 * Math.sin(t * Math.PI), (t - 0.5) * sz * 0.4];
      rope.tube(p(k / 4), p((k + 1) / 4), 0.014, 0.014, 4);
    }
  }
}

function barrel(kit: Kit, x: number, z: number, r: number, h: number): void {
  const wood = kit.use('wood').at(x, 0, z);
  const staves = 16;
  wood.paint(0xb98c5a).patch(staves * 2, 6, (s, t) => {
    const a = -s * 6.2832;
    const k = r * (0.84 + 0.16 * Math.sin(Math.PI * t)) * (Math.round(s * staves * 2) % 2 ? 1 : 0.975);
    return [Math.sin(a) * k, t * h, Math.cos(a) * k];
  }, (s) => 0.8 + 0.25 * Math.abs(Math.sin(Math.floor(s * staves) * 2.7)));
  wood.paint(0x9b7447).lathe([[r * 0.84, h - 0.035], [0, h - 0.03]], 16);
  const iron = kit.use('painted').at(x, 0, z).paint(0x4c4a47);
  for (const t of [0.1, 0.3, 0.7, 0.9]) {
    const k = r * (0.84 + 0.16 * Math.sin(Math.PI * t)) + 0.008;
    iron.lathe([[k, h * t - 0.022], [k + 0.004, h * t], [k, h * t + 0.022]], 16);
  }
}

/** A sack, slumped under its own weight and tied at the neck. */
function sack(kit: Kit, x: number, y: number, z: number, yaw: number, size: number, tone: number): void {
  const mb = kit.use('painted').at(x, y, z, yaw, size).paint(tone);
  mb.patch(16, 10, (s, t) => {
    const a = -s * 6.2832;
    const belly = t < 0.72 ? 0.34 * Math.pow(Math.sin(Math.PI * Math.min(0.98, 0.16 + t * 0.95)), 0.55) : 0.085 + 0.07 * Math.abs(t - 0.82) * 6;
    const k = belly * (1 + 0.07 * Math.sin(a * 3 + t * 4) + (t > 0.6 ? 0.12 * Math.sin(a * 9) : 0.02 * Math.sin(a * 11 + t * 20)));
    return [Math.sin(a) * k, t < 0.72 ? t * 0.86 : 0.62 + (t - 0.72) * 0.6, Math.cos(a) * k * 0.82];
  }, (s, t) => (0.72 + 0.28 * Math.min(1, t * 2)) * (0.96 + 0.05 * Math.sin(s * 60)));
  mb.paint(0x8f7a55).lathe([[0.092, 0.665], [0.105, 0.68], [0.092, 0.695]], 10);
}

/** Expedition pack leaning back: body, lid, side pockets, straps and a rolled mat. */
export function backpack(kit: Kit, x: number, y: number, z: number, yaw: number, body: number, lid: number, tilt = -0.16): void {
  const mb = kit.use('painted');
  const soft = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, tone: number) => {
    // A superellipsoid reads as stuffed cloth.
    const p = (v: number, k: number) => Math.sign(v) * Math.pow(Math.abs(v), k);
    mb.paint(tone).patch(14, 8, (s, t) => {
      const a = -s * 6.2832;
      const b = (t - 0.5) * Math.PI;
      return [cx + sx * p(Math.sin(a), 0.6) * p(Math.cos(b), 0.5), cy + sy * p(Math.sin(b), 0.6), cz + sz * p(Math.cos(a), 0.6) * p(Math.cos(b), 0.5)];
    }, (s, t) => 0.78 + 0.22 * t + 0.03 * Math.sin(s * 40));
  };
  mb.at(x, y, z, yaw, 1, tilt);
  soft(0, 0.31, 0, 0.2, 0.31, 0.14, body);
  soft(0, 0.65, 0.01, 0.21, 0.075, 0.16, lid);
  soft(0.21, 0.22, 0.01, 0.06, 0.15, 0.09, lid);
  soft(-0.21, 0.22, 0.01, 0.06, 0.15, 0.09, lid);
  soft(0, 0.25, 0.14, 0.14, 0.13, 0.05, body);
  mb.paint(0x2c2a28);
  for (const s of [-0.09, 0.09]) mb.box(s, 0.1, 0.152, 0.028, 0.56, 0.05);
  mb.paint(0xd0913a).tube([-0.27, 0.8, 0], [0.27, 0.8, 0], 0.075, 0.075, 10, true).tube([0.27, 0.8, 0], [-0.27, 0.8, 0], 0.075, 0.075, 10, true);
}

/** Ice axe leaning on something: shaft, spike, pick and adze. Local origin at the spike. */
export function iceAxe(kit: Kit, x: number, z: number, yaw: number, tilt: number): void {
  kit.use('wood').at(x, 0, z, yaw, 1, tilt).paint(0xc99f69).tube([0, 0.08, 0], [0, 0.82, 0], 0.017, 0.019, 6);
  const steel = kit.use('painted').at(x, 0, z, yaw, 1, tilt).paint(0x9aa3ab);
  steel.tube([0, 0.1, 0], [0, -0.03, 0], 0.013, 0.002, 5);
  steel.box(0, 0.8, 0, 0.03, 0.045, 0.06);
  steel.tube([0, 0.825, 0.02], [0, 0.8, 0.17], 0.017, 0.011, 4).tube([0, 0.8, 0.17], [0, 0.745, 0.27], 0.011, 0.002, 4);
  steel.box(0, 0.815, -0.09, 0.075, 0.014, 0.1);
}

function ropeCoil(kit: Kit, x: number, y: number, z: number, tone: number): void {
  const mb = kit.use('painted');
  const n = 60;
  const p = (i: number): P3 => {
    const a = (i / 15) * 6.2832;
    const r = 0.2 + 0.03 * Math.sin(i * 1.3);
    return [Math.sin(a) * r, 0.022 + (i / n) * 0.13 + 0.01 * Math.sin(i * 2.1), Math.cos(a) * r];
  };
  mb.at(x, y, z).paint(tone);
  for (let i = 0; i < n; i++) mb.tube(p(i), p(i + 1), 0.024, 0.024, 4);
}

/** Storm lantern with a live flame. */
export function lantern(kit: Kit, x: number, y: number, z: number): void {
  const mb = kit.use('painted').at(x, y, z).paint(0x7d2f22);
  mb.lathe([[0, 0], [0.075, 0], [0.08, 0.05], [0.05, 0.07], [0.04, 0.075]], 12).lathe([[0.05, 0.2], [0.062, 0.215], [0.04, 0.25], [0.02, 0.28], [0, 0.285]], 12);
  for (const s of [-1, 1]) mb.tube([s * 0.07, 0.05, 0], [s * 0.075, 0.22, 0], 0.006, 0.006, 4);
  for (let k = 0; k < 6; k++) {
    const p = (t: number): P3 => [Math.cos(t * Math.PI) * 0.07, 0.22 + 0.15 * Math.sin(t * Math.PI), 0];
    mb.tube(p(k / 6), p((k + 1) / 6), 0.005, 0.005, 3);
  }
  kit.use('glow').at(x, y, z).paint(0xffe2a8).lathe([[0.012, 0.085], [0.024, 0.115], [0.015, 0.16], [0, 0.19]], 8);
}

/** The expedition's stores: crates, barrel, sacks, packs, rope, axes, firewood. About 4 x 3 m; +Z is the side to see. */
export function supplies(kit: Kit, seed: number): void {
  const rng = new Rng(seed);
  crate(kit, rng, 0, 0, 0, 0.08, 0.86, 0.6, 0.62);
  crate(kit, rng, 0.95, 0, -0.1, -0.12, 0.8, 0.52, 0.6);
  crate(kit, rng, 0.32, 0.62, -0.04, 0.3, 0.68, 0.44, 0.5);
  crate(kit, rng, -0.95, 0, 0.12, 0.5, 0.6, 0.42, 0.48);
  barrel(kit, 1.86, 0.05, 0.31, 0.86);
  sack(kit, -1.62, 0, 0.1, 0.4, 1, 0xc7b38a);
  sack(kit, -1.28, 0, 0.66, 1.9, 0.86, 0xb39d72);
  sack(kit, 1.04, 0.53, -0.08, 0.7, 0.62, 0xcab88f);
  backpack(kit, 0.36, 0, 0.62, 0.1, 0x36566b, 0x2a3e4c);
  backpack(kit, -0.24, 0, 0.72, -0.25, 0x9a4a2c, 0x6e3521);
  ropeCoil(kit, 1.2, 0, 0.62, 0xd9c08a);
  ropeCoil(kit, -0.95, 0.44, 0.12, 0xb8503a);
  iceAxe(kit, 1.5, 0.52, 0.5, -0.32);
  iceAxe(kit, 1.68, 0.5, -0.2, -0.3);
  lantern(kit, 0.36, 1.08, 0.02);
}

/** Split firewood stacked between two posts, 1.7 m wide. */
export function woodpile(kit: Kit, seed: number): void {
  const rng = new Rng(seed);
  const wood = kit.use('wood');
  const bark = kit.use('bark');
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 9 - (row % 2); i++) {
      const x = -0.8 + i * 0.185 + (row % 2) * 0.09;
      const y = 0.09 + row * 0.155;
      const r = rng.range(0.07, 0.095);
      const o = rng.range(-0.05, 0.05);
      bark.at(x, y, o, 0, 1, 0, rng.range(0, 3)).paint(0x9b8773, rng.range(0.8, 1.05)).tube([0, 0, -0.32], [0, 0, 0.32], r, r, 7);
      wood.at(x, y, o).paint(0xe0bd88, rng.range(0.8, 1.08)).tube([0, 0, 0.32], [0, 0, 0.324], r, 0.001, 7).tube([0, 0, -0.32], [0, 0, -0.324], r, 0.001, 7);
    }
  }
  wood.at(0, 0, 0).paint(0x8a6a48);
  for (const s of [-1, 1]) wood.tube([s * 0.95, -0.2, 0], [s * 0.93, 0.98, 0], 0.045, 0.035, 6, true);
}

/** Mani wall: long low dry-stone bank capped with carved, painted slabs. Local X is its length. */
export function maniWall(kit: Kit, seed: number, length: number): void {
  const rng = new Rng(seed);
  const stone = kit.use('stone');
  blockWall(stone, rng, [-length / 2, 0], [length / 2, 0], { height: (t) => 0.86 - 0.35 * Math.pow(Math.abs(t - 0.5) * 2, 6), thickness: 0.95, footing: 0.35 });
  const n = Math.round(length / 0.62);
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const x = -length / 2 + 0.5 + (i * (length - 1)) / Math.max(1, n - 1);
      const w = rng.range(0.42, 0.6);
      const h = rng.range(0.42, 0.66);
      stone.at(x, 0.36, side * 0.52, rng.range(-0.08, 0.08), 1, side * -0.24).paint(STONES[rng.int(0, 3)], rng.range(0.95, 1.2)).box(0, 0, 0, w, h, 0.09, rng, 0.035);
      // Carved lines, picked out in worn paint.
      const paint = kit.use('painted').at(x, 0.36, side * 0.52, 0, 1, side * -0.24).paint([0x9c4a36, 0xd8d0bc, 0x4c7a86, 0xc39a45][i % 4], 0.85);
      for (let k = 0; k < 3; k++) paint.box(0, h * (0.22 + k * 0.24), side * 0.055, w * (0.72 - k * 0.1), 0.035, 0.012);
    }
  }
}

/** Mouth of a cave set into a cliff; opening faces +Z. */
const CRAG = { round: 0.03, strata: 0.1 };

export function caveMouth(seed: number, ice: boolean): Kit {
  const kit = new Kit();
  const rng = new Rng(seed);
  const shell = kit.use(ice ? 'ice' : 'rock').paint(ice ? 0xa6d3e8 : 0xb8afa2);
  const lobes = 11;
  for (let i = 0; i < lobes; i++) {
    const a = -0.25 + (i / (lobes - 1)) * (Math.PI + 0.5);
    const r = 3.95 + rng.range(-0.1, 0.35);
    const s = rng.range(0.95, 1.35);
    // Split blocks leaning on one another around the opening, not a string of pebbles.
    shell.at(-Math.cos(a) * r, Math.sin(a) * r * 1.05 - 0.2, rng.range(-0.7, 0.2), rng.range(-0.5, 0.5), [s * 1.3, s * 1.15, s * 1.6], rng.range(-0.35, 0.35)).rock(seed + (i % 5), 3, 12, 0.2, 0.95, CRAG);
  }
  for (const [x, y, s] of [[-5.3, 0.8, 2.3], [5.4, 1, 2.5], [-3.4, 5.1, 2.6], [3.2, 5.4, 2.7], [0, 6.6, 2.6]] as const) {
    shell.at(x, y, -2.8, x * 0.3, [s * 1.25, s * 1.05, s * 1.3]).rock(seed + 50 + Math.round(x * 3), 3, 13, 0.22, 0.95, CRAG);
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
