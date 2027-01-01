/**
 * Builds the people: four climbers and the two camp characters. Every figure is
 * one skinned geometry in a standing rest pose (arms down, facing +Z, the figure's
 * left on +X), about 1.75 m tall before the rig's own scale, so each costs one draw call.
 */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import { lerp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import type { CharacterId } from '../core/types';
import {
  STUFF, addBeads, addBelt, addBoot, addFur, addGoggles, addHand, addPack, addRing, addRope, addSkirt, addSleeve, addTorso, addTrouserLeg,
  creases, jacketKeys, mix2, pleats, sampleKeys, skirtSkin, surfaceZ, torsoSkin,
} from './bodyModel';
import { HEAD, onSkin, type FaceSpec } from './faceShape';
import { addBeard, addEyesAndEars, addFace, addFringe, addHairCap, addHairLayers, addHairline, addLock, addMoustache, collarSkin, endFace, mixHex, shadeHex, type HeadLook } from './headModel';
import { MeshBuilder, finish, type FaceData, type Fit, type Influence, type RingY, type Skin, type Vec } from './meshBuilder';
import { PLAIN, packColours, type Outfit } from './outfit';
import { B, getHumanSpec, type HumanId, type HumanSpec } from './skeleton';

export * from './skeleton';


const DARK = 0x1c2026;

/** A knitted or sewn hat: rings around the skull at a distance, tilted back to front. */
function hat(m: MeshBuilder, s: FaceSpec, rows: readonly { row: number; out: number; hex: number; shade?: number }[], o: { tilt?: number; rib?: number } = {}): void {
  const n = m.segs(30, 16);
  m.whole = true;
  const mark = m.mark();
  const grid = rows.map(({ row, out, hex, shade }) => Array.from({ length: n + 1 }, (_, i) => {
    const az = i === n ? Math.PI : -Math.PI + (i / n) * Math.PI * 2;
    const rib = o.rib ? Math.cos(az * n * 0.5 * 0.999) * o.rib : 0;
    const q = onSkin(s, az, Math.min(0.1243, row + (o.tilt ?? 0) * Math.cos(az)), out + rib).p;
    return m.point([q[0] + HEAD[0], q[1] + HEAD[1], q[2] + HEAD[2]], hex, (shade ?? 1) * (o.rib ? 1 + Math.cos(az * n * 0.5 * 0.999) * 0.12 : 1), B.head, i / n * 3, row * 4);
  }));
  if (rows[0].row > 0.12) {
    // Close the crown.
    const top = rows[0];
    grid.unshift(Array.from({ length: n + 1 }, (_, i) => m.point([HEAD[0], HEAD[1] + 0.1262 + top.out * 1.04, HEAD[2] - 0.004], top.hex, top.shade ?? 1, B.head, (i / n) * 3, 0.52)));
  }
  for (let r = 0; r < grid.length - 1; r++) for (let i = 0; i < n; i++) m.quad(grid[r][i], grid[r + 1][i], grid[r][i + 1], grid[r + 1][i + 1]);
  m.finish(mark);
  m.whole = false;
}

/** A hat from the wardrobe, in place of the climber's own. */
function addWornHat(m: MeshBuilder, s: FaceSpec, rng: Rng, worn: NonNullable<Outfit['hat']>): void {
  const [main, second] = worn.colors;
  const striped = worn.style === 'hat.striped';
  const fleece = worn.style === 'hat.furTrim';
  const gold = worn.style === 'hat.goldBand';
  m.surface(STUFF.wool);
  // Sits a little further out than the climbers' own hats, so that it covers any hair.
  const crown = [[0.1243, 0.027], [0.119, 0.0245], [0.11, 0.0225], [0.1095, 0.0225], [0.1, 0.021], [0.0995, 0.021], [0.09, 0.0205], [0.0895, 0.0205], [0.076, 0.02]] as const;
  hat(m, s, crown.map(([row, out], i) => ({ row, out, hex: striped && (i === 3 || i === 4 || i >= 7) ? second : main, shade: i < 2 ? 1.05 : 1 })), { tilt: -0.006 });
  const brim = gold ? main : striped ? main : second;
  hat(m, s, [
    { row: 0.089, out: 0.014, hex: brim, shade: 0.6 }, { row: 0.088, out: 0.024, hex: gold ? second : brim, shade: 1.1 }, { row: 0.079, out: 0.0265, hex: gold ? second : brim, shade: 1.1 }, { row: 0.0785, out: 0.0262, hex: brim, shade: 1.1 }, { row: 0.066, out: 0.0258, hex: brim, shade: 1.05 }, { row: 0.0585, out: 0.022, hex: brim, shade: 0.9 }, { row: 0.057, out: 0.007, hex: brim, shade: 0.45 },
  ], { tilt: -0.008, rib: fleece ? 0 : 0.0013 });
  if (fleece) {
    m.surface(0.97);
    addFur(m, rng, 110, (t) => { const a = t * Math.PI * 6, row = [0.084, 0.073, 0.062][Math.min(2, Math.floor(t * 3))]; const q = onSkin(s, Math.atan2(Math.sin(a), Math.cos(a)), row, 0.022); return { p: [q.p[0], q.p[1] + HEAD[1], q.p[2] + HEAD[2]], n: [q.n[0], (row - 0.073) * 40, q.n[2]] }; }, 0.0185, 0.0115, second, B.head);
  } else if (worn.style === 'hat.tassel') {
    for (const side of [1, -1]) {
      m.tube([[side * 0.02, 1.835, -0.004], [side * 0.068, 1.822, -0.01], [side * 0.102, 1.782, -0.014], [side * 0.111, 1.735, -0.014]], 0.0042, second, B.head, { segs: 4 });
      m.ellipsoid([side * 0.112, 1.716, -0.014], [0.0135, 0.024, 0.0135], second, B.head, { segs: 7, rows: 5 });
    }
  } else if (!gold) {
    m.ellipsoid([0, 1.836, -0.004], [0.031, 0.029, 0.031], second, B.head, { segs: m.segs(10, 7) });
    addFur(m, rng, 80, (t) => { const y = 1 - 1.9 * t, r = Math.sqrt(Math.max(0, 1 - y * y)), a = t * 80; const n: Vec = [Math.cos(a) * r, y, Math.sin(a) * r]; return { p: [n[0] * 0.027, 1.836 + n[1] * 0.026, -0.004 + n[2] * 0.027], n }; }, 0.0155, 0.0085, second, B.head);
  }
}

/** Where hair ends at the back: short behind the ears, coming to a point at the nape. */
const nape = (az: number): number => 0.034 * smoothstep(1.5, 2.0, Math.abs(az)) + 0.034 * smoothstep(2.3, 3.0, Math.abs(az));

/** Around the head at one height, for goggles and bands. */
const around = (s: FaceSpec, row: number, base: number, tilt = 0) => (az: number, out: number): Vec => {
  const q = onSkin(s, az > Math.PI ? az - Math.PI * 2 : az, row + tilt * Math.cos(az), base + out).p;
  return [q[0] + HEAD[0], q[1] + HEAD[1], q[2] + HEAD[2]];
};

/** Stand-ins for the body when working out which places are shaded. */
function shadowShapes(spec: HumanSpec, pack: boolean): { a: Vec; b: Vec; r: number }[] {
  const s = spec.shoulder;
  const out: { a: Vec; b: Vec; r: number }[] = [
    { a: [0, 1.6, 0], b: [0, 1.7, 0], r: 0.085 },
    { a: [0, 0.95, 0], b: [0, 1.32, 0], r: 0.12 * spec.girth },
  ];
  for (const x of [1, -1]) {
    out.push({ a: [x * s, 1.38, -0.01], b: [x * s, 0.92, -0.01], r: 0.048 * spec.limb });
    out.push({ a: [x * 0.095, 0.88, 0], b: [x * 0.095, 0.2, 0], r: 0.066 * spec.limb });
  }
  if (pack) out.push({ a: [0, 1.12, -0.22], b: [0, 1.42, -0.22], r: 0.115 });
  return out;
}

// ------------------------------------------------------------------ climbers

const lips = (skin: number, tint: number, amount: number) => mixHex(shadeHex(skin, 0.82), tint, amount);

function look(id: HumanId, skin: number, hair: number): HeadLook {
  const base = { skin, hair, iris: 0x4a2a16, lash: 0.05, blush: 0.55, browArch: 0.0035, browThick: 0.0034 };
  switch (id) {
    case 'tara': return { ...base, iris: 0x5a3218, lip: lips(skin, 0xb03a3c, 0.55), lash: 0.17, blush: 0.95, browArch: 0.0042, browThick: 0.0031, hairline: (az) => 0.052 - 0.055 * smoothstep(0.7, 1.35, Math.abs(az)) - nape(az) };
    case 'dorje': return { ...base, iris: 0x3a2010, lip: lips(skin, 0x8a3a30, 0.42), blush: 0.85, browArch: 0.0018, browThick: 0.0048, stubble: 0.16, hairline: (az) => 0.05 - 0.05 * smoothstep(0.7, 1.3, Math.abs(az)) - 0.07 * smoothstep(1.4, 2.1, Math.abs(az)) };
    case 'kabir': return { ...base, iris: 0x6a4420, lip: lips(skin, 0x8a3a34, 0.45), blush: 0.35, browArch: 0.0024, browThick: 0.0046, stubble: 0.3, hairline: (az) => 0.054 - 0.05 * smoothstep(0.75, 1.3, Math.abs(az)) - nape(az) };
    case 'meher': return { ...base, iris: 0x4e3a1e, lip: lips(skin, 0xa82c44, 0.62), lash: 0.2, blush: 0.7, browArch: 0.0048, browThick: 0.0032, hairline: (az) => 0.056 - 0.055 * smoothstep(0.7, 1.35, Math.abs(az)) - nape(az) };
    case 'pema': return { ...base, iris: 0x38200f, lip: lips(skin, 0x9a3c38, 0.5), lash: 0.08, blush: 1.15, browArch: 0.0032, browThick: 0.0028, brow: 0x4a4038, hairline: (az) => 0.058 - 0.05 * smoothstep(0.7, 1.35, Math.abs(az)) - nape(az) };
    default: return { ...base, iris: 0x3a2414, lip: lips(skin, 0x8a4038, 0.35), blush: 0.6, browArch: 0.0022, browThick: 0.0046, brow: 0xcfcac0, hairline: (az) => 0.066 - 0.045 * smoothstep(0.6, 1.3, Math.abs(az)) - 0.07 * smoothstep(1.4, 2.1, Math.abs(az)) };
  }
}

interface Kit {
  yoke: number;
  baffles: number;
  puff: number;
  zip: number;
  glove: number;
  palm: number;
  cuff: number;
  trousers: number;
  panel: number;
  gaiter: number | null;
  boot: number;
  rand: number;
  lace: number;
  bootCuff: number | null;
}

/** The climber's own colours with what is worn over them. */
const dressed = (id: CharacterId, wear: Outfit) => {
  const own = getCharacterDef(id).palette;
  return wear.jacket ? { ...own, jacket: wear.jacket[0] } : own;
};

function* buildClimber(m: MeshBuilder, spec: HumanSpec, wear: Outfit): Generator<void, void> {
  const id = spec.id as CharacterId;
  const pal = dressed(id, wear);
  const rng = new Rng(17 + id.length * 31);
  const s = spec.face;
  const kit: Kit = {
    tara: { yoke: shadeHex(pal.jacket, 0.42), baffles: 9, puff: 0.0165, zip: pal.accent, glove: 0x272c35, palm: 0x8a6a3a, cuff: 0x343b47, trousers: 0x3b4757, panel: 0x232a35, gaiter: 0x1b1f26, boot: 0x5a4636, rand: 0x1a1a1c, lace: pal.accent, bootCuff: null },
    dorje: { yoke: shadeHex(pal.jacket, 0.5), baffles: 7, puff: 0.024, zip: 0xd8d2c0, glove: 0x5a3f2a, palm: 0x3a2818, cuff: 0x8a7758, trousers: 0x54463a, panel: 0x3a2f26, gaiter: 0x6b5a42, boot: 0x4a3424, rand: 0x1c1815, lace: 0xb84a2a, bootCuff: null },
    kabir: { yoke: shadeHex(pal.jacket, 0.72), baffles: 7, puff: 0, zip: 0xb0b4b8, glove: 0x6a4e30, palm: 0x3f2d1b, cuff: 0x4a3622, trousers: 0x6a5c4e, panel: 0x4d4238, gaiter: null, boot: 0x7a5230, rand: 0x2a221b, lace: pal.accent, bootCuff: 0x9c8a68 },
    meher: { yoke: shadeHex(pal.jacket, 0.62), baffles: 10, puff: 0.014, zip: 0xe8e4ea, glove: 0x3d3648, palm: 0x7d6f94, cuff: 0x554b66, trousers: 0x3c3a46, panel: 0x26252d, gaiter: 0x4a4358, boot: 0x4a4048, rand: 0x1b1a1f, lace: 0xe8e4ea, bootCuff: null },
  }[id];
  if (wear.jacket) {
    kit.yoke = wear.jacket[1];
    kit.cuff = shadeHex(wear.jacket[1], 0.8);
  }
  const keys = jacketKeys(spec, pal.jacket, kit.yoke);
  const faceLook = look(id, pal.skin, pal.hair);

  addFace(m, spec, faceLook);
  if (id === 'dorje') {
    addMoustache(m, spec, pal.hair, 0.0062, 0.034, 0.012);
  } else if (id === 'kabir') {
    addBeard(m, spec, { hex: shadeHex(pal.hair, 0.95), thick: 0.0062, cheekLine: -0.012, long: 0.006 });
    addMoustache(m, spec, shadeHex(pal.hair, 0.95), 0.0044, 0.0255, 0.006);
  }
  endFace(m);
  yield;
  addEyesAndEars(m, spec, faceLook);

  m.surface(kit.puff > 0 ? STUFF.nylon : 0.74);
  addTorso(m, keys, { baffles: kit.baffles, puff: kit.puff, zip: kit.zip, pull: pal.accent, hem: shadeHex(pal.jacket, 0.5), pockets: true });
  m.surface(STUFF.soft);
  m.ellipsoid([0, 0.915, -0.004], [0.125 * spec.girth, 0.1, 0.1 * spec.girth], kit.trousers, B.hips, { segs: m.segs(14, 8) });
  for (const side of [1, -1] as const) {
    yield;
    m.surface(kit.puff > 0 ? STUFF.nylon : 0.74);
    addSleeve(m, side, spec, pal.jacket, { baffles: 7, puff: kit.puff * 0.55, cuff: DARK, accent: kit.yoke });
    addHand(m, side, spec, kit.glove, { cuff: kit.cuff, palm: kit.palm });
    addTrouserLeg(m, side, spec, kit.trousers, { panel: kit.panel, gaiter: kit.gaiter, pocket: id !== 'tara' });
    addBoot(m, side, { upper: kit.boot, rand: kit.rand, sole: 0x121110, lace: kit.lace, cuff: kit.bootCuff });
  }
  addBelt(m, keys, 1.028, 0.021, shadeHex(DARK, 1.2), 0x33373d, 0.013 + kit.puff * 0.5);

  yield;
  if (id === 'tara') buildTara(m, spec, keys, rng, wear);
  else if (id === 'dorje') buildDorje(m, spec, keys, rng, wear);
  else if (id === 'kabir') buildKabir(m, spec, keys, wear);
  else buildMeher(m, spec, keys, rng, wear);
  void s;
  yield;
  yield* m.occlude(shadowShapes(spec, true), 0.9);
}

/** Beanie with a bobble, a long braid, a chunky scarf. */
function buildTara(m: MeshBuilder, spec: HumanSpec, keys: readonly RingY[], rng: Rng, wear: Outfit): void {
  const pal = dressed('tara', wear);
  const s = spec.face;
  addHairCap(m, spec, pal.hair, { line: (az) => 0.05 - 0.052 * smoothstep(0.72, 1.3, Math.abs(az)) - nape(az), thick: 0.0075, part: 0.12, back: 0.006, below: -0.07 });
  addHairLayers(m, spec, pal.hair, [{ row: 0.0, drop: 0.055, lift: 0.0095, open: 2.0, locks: 7, tuck: 0.8, sweep: 0.12 }, { row: 0.05, drop: 0.075, lift: 0.0135, open: 1.3, locks: 10, tuck: 0.5, sweep: 0.12 }], 12);
  // Loose strands framing the face.
  addFringe(m, spec, pal.hair, [
    { a0: 0.12, y0: 0.074, a1: 0.95, y1: 0.02, w: 0.0105, lift: 0.009 }, { a0: 0.2, y0: 0.07, a1: 1.02, y1: -0.004, w: 0.0115, lift: 0.01 }, { a0: 0.92, y0: 0.045, a1: 1.12, y1: -0.05, w: 0.008, lift: 0.009 },
    { a0: 0.1, y0: 0.074, a1: -0.86, y1: 0.034, w: 0.0105, lift: 0.009 }, { a0: -0.1, y0: 0.07, a1: -0.98, y1: 0.0, w: 0.0115, lift: 0.01 }, { a0: -0.92, y0: 0.045, a1: -1.1, y1: -0.058, w: 0.008, lift: 0.009 },
  ], 5);
  if (wear.hat) addWornHat(m, s, rng, wear.hat);
  else {
    const wool = 0x2c4a6c, stripe = pal.accent;
    m.surface(STUFF.wool);
    hat(m, s, [
      { row: 0.1243, out: 0.02, hex: wool, shade: 1.05 }, { row: 0.119, out: 0.0165, hex: wool, shade: 1.05 }, { row: 0.108, out: 0.0145, hex: wool }, { row: 0.1, out: 0.0125, hex: wool }, { row: 0.0995, out: 0.0125, hex: stripe }, { row: 0.092, out: 0.012, hex: stripe },
      { row: 0.0915, out: 0.012, hex: wool }, { row: 0.079, out: 0.0115, hex: wool, shade: 0.85 },
    ], { tilt: -0.006 });
    hat(m, s, [
      { row: 0.089, out: 0.009, hex: wool, shade: 0.6 }, { row: 0.088, out: 0.0155, hex: wool, shade: 1.1 }, { row: 0.079, out: 0.018, hex: wool, shade: 1.15 }, { row: 0.066, out: 0.0172, hex: wool, shade: 1.1 }, { row: 0.0585, out: 0.015, hex: wool, shade: 0.95 }, { row: 0.057, out: 0.007, hex: wool, shade: 0.45 },
    ], { tilt: -0.008, rib: 0.0013 });
    m.ellipsoid([0, 1.827, -0.004], [0.031, 0.029, 0.031], stripe, B.head, { segs: m.segs(10, 7) });
    addFur(m, rng, 80, (t) => { const y = 1 - 1.9 * t, r = Math.sqrt(Math.max(0, 1 - y * y)), a = t * 80; const n: Vec = [Math.cos(a) * r, y, Math.sin(a) * r]; return { p: [n[0] * 0.027, 1.827 + n[1] * 0.026, -0.004 + n[2] * 0.027], n }; }, 0.0155, 0.0085, stripe, B.head);
  }

  // Scarf: two wraps and a hanging end.
  m.surface(STUFF.wool);
  addRing(m, [0, 1.493, 0.002], 0.079, 0.083, 0.027, pal.accent, collarSkin(0.45), { tall: 1.1, tilt: -0.012, wave: 0.1, waves: 7 });
  addRing(m, [0.002, 1.522, 0.0], 0.07, 0.073, 0.0215, shadeHex(pal.accent, 0.93), collarSkin(0.6), { tall: 1.05, tilt: -0.008, wave: 0.12, waves: 5 });
  const tail: [number, number, number, number][] = [[0.045, 1.5, 0.095, 0.024], [0.056, 1.45, 0.129, 0.03], [0.062, 1.38, 0.153, 0.033], [0.066, 1.3, 0.161, 0.034], [0.068, 1.24, 0.161, 0.034], [0.069, 1.205, 0.159, 0.033]];
  m.loft(tail.map(([x, y, z, w], i) => ({ c: [x, y, z] as Vec, u: [w, 0, -0.008] as Vec, v: [0.002, 0, 0.0085] as Vec, p: 3, color: i === 3 || i === 4 ? 0xb8452a : pal.accent, shade: 1 })), { skin: B.chest, segs: m.segs(10, 7), capEnd: true, capStart: true, warp: creases(0.0025, 2, () => 1) });
  for (let i = 0; i < 6; i++) m.tube([[0.043 + i * 0.0105, 1.207, 0.16], [0.043 + i * 0.0108, 1.17, 0.158 + (i % 2) * 0.004]], [0.0042, 0.003], shadeHex(pal.accent, 0.85), B.chest, { segs: 4 });

  const braid = (_x: number, y: number, _z: number, out: Influence): void => mix2(B.dangle1, B.dangle2, smoothstep(1.44, 1.35, y), out);
  const n = m.detail < 0.5 ? 7 : 12;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const c: Vec = [0.05 + 0.115 * Math.sin(Math.min(1, t * 2.1) * 1.57), 1.578 - t * 0.38, -0.098 - 0.03 * Math.sin(Math.min(1, t * 2) * 1.57)];
    const r = lerp(0.026, 0.0165, t);
    m.surface(0.6);
    m.bump = false;
    m.ellipsoid([c[0] + (i % 2 ? 0.006 : -0.006), c[1], c[2]], [r * 1.05, (0.38 / n) * 0.98, r * 0.92], shadeHex(pal.hair, i % 2 ? 1.45 : 1.85), braid, { segs: m.segs(9, 6), rows: m.segs(7, 5), rot: [0.15, 0, i % 2 ? 0.62 : -0.62] });
    m.bump = true;
  }
  m.surface(STUFF.wool);
  m.ellipsoid([0.165, 1.186, -0.13], [0.0185, 0.0125, 0.0175], pal.accent, braid, { segs: 8, rows: 5 });
  addLock(m, [[0.165, -0.482, -0.142], [0.167, -0.51, -0.142], [0.166, -0.538, -0.14]], 0.015, pal.hair, 1.6, braid, 0.9);
  addPack(m, spec, keys, packColours({ main: 0x2f4a66, lid: 0x223549, strap: 0x1a2029, roll: pal.accent, accent: 0xd9482b, bottle: 0xd9482b }, wear));
}

/** Fur-lined hat with ear flaps, heavy moustache, rope over the pack. */
function buildDorje(m: MeshBuilder, spec: HumanSpec, keys: readonly RingY[], rng: Rng, wear: Outfit): void {
  const pal = dressed('dorje', wear);
  const s = spec.face;
  addHairCap(m, spec, pal.hair, { line: (az) => 0.05 - 0.05 * smoothstep(0.7, 1.25, Math.abs(az)) - 0.07 * smoothstep(1.4, 2.1, Math.abs(az)), thick: 0.006, below: -0.07 });
  addHairLayers(m, spec, pal.hair, [{ row: 0.0, drop: 0.075, lift: 0.012, open: 1.5, locks: 8 }, { row: 0.04, drop: 0.07, lift: 0.014, open: 1.35, locks: 8 }], 18);
  if (wear.hat) addWornHat(m, s, rng, wear.hat);
  else {
    const felt = 0x8a3323, fur = 0xe2d6bd;
    m.surface(STUFF.cotton);
    hat(m, s, [
      { row: 0.1243, out: 0.036, hex: 0xd9a441, shade: 1 }, { row: 0.1215, out: 0.034, hex: 0xd9a441 }, { row: 0.121, out: 0.0335, hex: felt }, { row: 0.112, out: 0.0275, hex: felt }, { row: 0.098, out: 0.0215, hex: felt }, { row: 0.084, out: 0.019, hex: felt, shade: 0.9 }, { row: 0.07, out: 0.018, hex: felt, shade: 0.6 },
    ]);
    // Four seams with gold braid.
    if (m.detail >= 0.5) for (let k = 0; k < 4; k++) {
      const az = Math.PI / 4 + (k * Math.PI) / 2;
      m.tube([0.123, 0.114, 0.1, 0.085, 0.072].map((row, i) => { const q = onSkin(s, az > Math.PI ? az - Math.PI * 2 : az, row, [0.034, 0.029, 0.0225, 0.02, 0.019][i]).p; return [q[0], q[1] + HEAD[1], q[2] + HEAD[2]] as Vec; }), 0.0028, 0xd9a441, B.head, { segs: 4 });
    }
    m.surface(0.97);
    hat(m, s, [{ row: 0.084, out: 0.014, hex: fur, shade: 0.6 }, { row: 0.082, out: 0.03, hex: fur, shade: 1.05 }, { row: 0.069, out: 0.0345, hex: fur, shade: 1.1 }, { row: 0.054, out: 0.03, hex: fur }, { row: 0.047, out: 0.018, hex: fur, shade: 0.75 }, { row: 0.047, out: 0.006, hex: fur, shade: 0.5 }]);
    addFur(m, rng, 120, (t) => { const a = t * Math.PI * 2 * 3, row = [0.079, 0.066, 0.053][Math.min(2, Math.floor(t * 3))]; const q = onSkin(s, Math.atan2(Math.sin(a), Math.cos(a)), row, 0.027); return { p: [q.p[0], q.p[1] + HEAD[1], q.p[2] + HEAD[2]], n: [q.n[0], (row - 0.066) * 40, q.n[2]] }; }, 0.0205, 0.0125, fur, B.head);
    // Ear flaps with ties.
    for (const side of [1, -1]) {
      m.surface(0.97);
      m.loft([[0.05, 0.013, 0.034], [0.02, 0.0145, 0.038], [-0.015, 0.0135, 0.038], [-0.045, 0.0125, 0.032], [-0.068, 0.0095, 0.02], [-0.075, 0.004, 0.008]].map(([y, t, w]) => ({ c: [side * (0.0865 * s.width - Math.max(0, -y) * 0.09), HEAD[1] + y, HEAD[2] - 0.014] as Vec, u: [t, 0, 0] as Vec, v: [0, 0, w] as Vec, p: 2.4, color: fur })), { skin: B.head, segs: m.segs(12, 7), capEnd: true, capStart: true, tint: (p) => (Math.abs(p.x) > 0.092 * s.width - Math.max(0, HEAD[1] - p.y) * 0.09 ? felt : null) });
      addFur(m, rng, 22, (t) => { const a = lerp(-0.6, 3.74, t); return { p: [side * (0.088 * s.width - 0.004 * Math.sin(a)), HEAD[1] - 0.022 - Math.sin(a) * 0.045, HEAD[2] - 0.014 + Math.cos(a) * 0.034], n: [side * 0.4, -Math.sin(a), Math.cos(a)] }; }, 0.018, 0.0115, fur, B.head);
      m.surface(STUFF.cotton);
      m.tube([[side * 0.08, HEAD[1] - 0.073, HEAD[2] - 0.012], [side * 0.079, HEAD[1] - 0.1, HEAD[2] + 0.0], [side * 0.081, HEAD[1] - 0.125, HEAD[2] + 0.006]], 0.0032, 0xb84a2a, collarSkin(0.8), { segs: 4 });
    }
  }
  // Tall insulated collar with a shearling edge.
  m.surface(STUFF.nylon);
  addRing(m, [0, 1.49, -0.004], 0.086, 0.086, 0.03, shadeHex(pal.jacket, 0.62), collarSkin(0.4), { tall: 1.35 });
  addFur(m, rng, 60, (t) => { const a = t * 6.283; return { p: [Math.cos(a) * 0.088, 1.522, Math.sin(a) * 0.088 - 0.004], n: [Math.cos(a) * 0.6, 1, Math.sin(a) * 0.6] }; }, 0.024, 0.0125, 0xc9b896, collarSkin(0.6));
  addPack(m, spec, keys, packColours({ main: 0x6a5634, lid: 0x4c3d24, strap: 0x2a2116, roll: 0x9a9c90, accent: 0xb84a2a, tall: 0.05, wide: 0.162, bottle: 0xb8bcc0 }, wear));
  addRope(m, -0.372, 1.28, [0xd9622b, 0xe8e2d0], m.detail < 0.5 ? 2 : 4);
}

/** Tousled hair under a band, goggles pushed up, beard, a camera on its strap. */
function buildKabir(m: MeshBuilder, spec: HumanSpec, keys: readonly RingY[], wear: Outfit): void {
  const pal = dressed('kabir', wear);
  const s = spec.face;
  addHairCap(m, spec, pal.hair, { line: (az) => 0.055 - 0.05 * smoothstep(0.75, 1.25, Math.abs(az)) - nape(az), thick: 0.0155, ridges: 7, back: 0.006, below: -0.075 });
  addHairLayers(m, spec, pal.hair, [
    { row: -0.006, drop: 0.06, lift: 0.013, open: 1.95, locks: 9, tuck: 0.7 }, { row: 0.034, drop: 0.07, lift: 0.0215, open: 1.25, locks: 11 }, ...(wear.hat ? [] : [{ row: 0.066, drop: 0.065, lift: 0.025, open: 1.0, locks: 11, sweep: 0.12 }, { row: 0.094, drop: 0.055, lift: 0.0265, open: 0.8, locks: 9, sweep: 0.2 }]),
  ], 40);
  addHairline(m, spec, pal.hair, pal.skin, (az) => 0.055 - 0.05 * smoothstep(0.75, 1.25, Math.abs(az)), { count: 22, to: 1.15, rise: 0.026, lift: 0.017, lean: 0.12 }, 41);
  if (!wear.hat) {
    // Thick waves swept up and back.
    const rng = new Rng(77);
    const count = m.detail < 0.5 ? 14 : 30;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const ring = i % 3;
      const az = lerp(-2.6, 2.6, t) + rng.range(-0.06, 0.06);
      const y0 = [0.058, 0.078, 0.096][ring] - 0.03 * smoothstep(0.9, 2.2, Math.abs(az));
      const pts = [0, 0.33, 0.66, 1].map((k) => {
        const q = onSkin(s, az + k * 0.16 * Math.sign(az || 1), Math.min(0.12, y0 + k * 0.042), 0.0125 + 0.01 * Math.sin(k * 2.3));
        return [q.p[0], q.p[1], q.p[2]] as Vec;
      });
      addLock(m, pts, rng.range(0.0165, 0.0215), pal.hair, rng.range(0.95, 1.45), B.head, 0.34, [Math.sin(az), 0.4, Math.cos(az)]);
    }
  }
  addFringe(m, spec, pal.hair, [{ a0: -0.25, y0: 0.078, a1: 0.24, y1: 0.044, w: 0.011, lift: 0.02 }, { a0: 0.3, y0: 0.078, a1: 0.62, y1: 0.036, w: 0.0105, lift: 0.018 }, { a0: -0.3, y0: 0.07, a1: -0.62, y1: 0.036, w: 0.0105, lift: 0.017 }], 9);
  if (wear.hat) addWornHat(m, s, new Rng(77), wear.hat);
  else addGoggles(m, around(s, 0.072, 0.0155, -0.01), 0x26282c, 0xc8621c, 0x3a3226);
  m.surface(0.74);
  // Stand-up collar and a shell hood rolled behind the neck.
  addRing(m, [0, 1.486, -0.006], 0.079, 0.081, 0.0215, shadeHex(pal.jacket, 0.72), collarSkin(0.4), { tall: 1.75 });
  m.loft([[-2.5, 0.024], [-2.0, 0.036], [-1.57, 0.043], [-1.14, 0.036], [-0.64, 0.024]].map(([a, t]) => ({ c: [Math.cos(a) * 0.098, 1.462, Math.sin(a) * 0.088 - 0.022] as Vec, u: [Math.cos(a) * t, 0, Math.sin(a) * t] as Vec, v: [0, t * 0.95, 0] as Vec, color: shadeHex(pal.jacket, 0.8) })), { skin: collarSkin(0.15), segs: m.segs(10, 7), capStart: true, capEnd: true, warp: creases(0.004, 1, () => 1) });
  addRing(m, [0, 1.512, 0.0], 0.0655, 0.067, 0.017, pal.accent, collarSkin(0.6), { tall: 1.2, wave: 0.12, waves: 7 });
  addPack(m, spec, keys, packColours({ main: 0x7a6a44, lid: 0x57492e, strap: 0x33291b, roll: pal.accent, accent: 0xd98b2b, wide: 0.134, bottle: 0x47535c }, wear));
  const cy = 1.165, cz = surfaceZ(keys, 0, cy, 1) + 0.034;
  m.surface(0.42);
  m.loftY([{ y: cy - 0.034, rx: 0.046, rz: 0.02, color: 0x17181b, shade: 0.7 }, { y: cy - 0.03, rx: 0.05, rz: 0.023, color: 0x17181b }, { y: cy + 0.026, rx: 0.05, rz: 0.023, color: 0x1f2125 }, { y: cy + 0.027, rx: 0.049, rz: 0.022, color: 0xa4a7ac }, { y: cy + 0.038, rx: 0.045, rz: 0.018, color: 0xa4a7ac }].map((r) => ({ ...r, cz, p: 5 })), { skin: B.chest, segs: 12, capStart: true, capEnd: true });
  m.surface(0.16);
  m.loft(([[0.018, 0.031, 0x101114], [0.052, 0.031, 0x16171a], [0.054, 0.027, 0x34383f], [0.05, 0.022, 0x0a0c12], [0.052, 0.012, 0x31507a]] as const).map(([z, r, c]) => ({ c: [0, cy - 0.004, cz + z] as Vec, u: [r, 0, 0] as Vec, v: [0, r, 0] as Vec, color: c })), { skin: B.chest, segs: m.segs(16, 9), capEnd: true });
  m.surface(STUFF.cotton);
  for (const side of [1, -1]) m.tube([[0.047 * side, cy + 0.022, cz - 0.004], [0.062 * side, 1.28, surfaceZ(keys, 0.062, 1.28, 1) + 0.011], [0.066 * side, 1.38, surfaceZ(keys, 0.066, 1.38, 1) + 0.011], [0.072 * side, 1.462, 0.055], [0.078 * side, 1.498, 0.0]], 0.0095, pal.accent, torsoSkin, { flat: 0.35, segs: 4, up: [1, 0, 0] });
  // Chest pockets.
  m.surface(0.74);
  if (m.detail >= 0.5) for (const side of [1, -1]) m.loftY([[1.23, 0.036, 0.004], [1.235, 0.042, 0.011], [1.3, 0.042, 0.011], [1.3, 0.044, 0.015], [1.318, 0.044, 0.014], [1.324, 0.04, 0.004]].map(([y, rx, rz], i) => ({ y, rx, rz, cx: 0.112 * side, cz: surfaceZ(keys, 0.112, y, 1), p: 4, color: shadeHex(pal.jacket, i > 2 ? 0.62 : 0.82) })), { skin: torsoSkin, segs: 10, capStart: true, capEnd: true });
}

/** Loose dark hair with a knotted bun, knitted band, fur-edged hood down, a medic's satchel. */
function buildMeher(m: MeshBuilder, spec: HumanSpec, keys: readonly RingY[], rng: Rng, wear: Outfit): void {
  const pal = dressed('meher', wear);
  const s = spec.face;
  addHairCap(m, spec, pal.hair, { line: (az) => 0.055 - 0.054 * smoothstep(0.72, 1.3, Math.abs(az)) - nape(az), thick: 0.0125, part: -0.3, ridges: 13, back: 0.005, below: -0.07 });
  addHairLayers(m, spec, pal.hair, [
    { row: -0.005, drop: 0.055, lift: 0.0115, open: 2.0, locks: 8, tuck: 0.8, sweep: 0.1 }, { row: 0.04, drop: 0.075, lift: 0.015, open: 1.35, locks: 11, tuck: 0.5, sweep: 0.14 }, { row: 0.112, drop: 0.055, lift: 0.0175, open: 0.55, locks: 10, sweep: 0.15 },
  ], 52);
  addHairline(m, spec, pal.hair, pal.skin, (az) => 0.055 - 0.054 * smoothstep(0.72, 1.3, Math.abs(az)), { count: 18, to: 1.1, rise: 0.02, lift: 0.0125, lean: 0.16 }, 53);
  addFringe(m, spec, pal.hair, [
    { a0: -0.3, y0: 0.078, a1: 0.6, y1: 0.05, w: 0.0115, lift: 0.013 }, { a0: -0.26, y0: 0.08, a1: 0.98, y1: 0.042, w: 0.0115, lift: 0.014 }, { a0: -0.15, y0: 0.082, a1: 1.1, y1: -0.012, w: 0.0115, lift: 0.014 },
    { a0: -0.32, y0: 0.082, a1: -0.84, y1: 0.022, w: 0.0125, lift: 0.015 }, { a0: -0.38, y0: 0.085, a1: -1.06, y1: -0.018, w: 0.0125, lift: 0.015 },
    { a0: 1.02, y0: 0.03, a1: 1.12, y1: -0.082, w: 0.0088, lift: 0.012 }, { a0: -1.04, y0: 0.03, a1: -1.14, y1: -0.078, w: 0.0088, lift: 0.012 },
  ], 21);
  if (wear.hat) addWornHat(m, s, rng, wear.hat);
  else {
    // Bun: coiled strands.
    m.bump = false;
    m.surface(0.6);
    const bun: Vec = [0, HEAD[1] + 0.098, HEAD[2] - 0.1];
    m.ellipsoid(bun, [0.041, 0.037, 0.037], shadeHex(pal.hair, 1.4), B.head, { segs: m.segs(14, 8), rows: m.segs(10, 6) });
    if (m.detail >= 0.5) for (let k = 0; k < 4; k++) {
      const pts: Vec[] = [];
      for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI * 1.7 + k * 1.57, r = lerp(0.041, 0.012, i / 12); pts.push([bun[0] + Math.cos(a) * r, bun[1] + Math.sin(a) * r * 0.95, bun[2] - 0.034 * Math.sqrt(Math.max(0, 1 - (r / 0.046) ** 2))]); }
      m.tube(pts, 0.0072, shadeHex(pal.hair, k % 2 ? 2 : 1.6), B.head, { segs: 5 });
    }
    m.bump = true;
    // Knitted band over the ears.
    m.surface(STUFF.wool);
    const band = 0xd8cfe2;
    hat(m, s, [{ row: 0.075, out: 0.012, hex: band, shade: 0.5 }, { row: 0.0745, out: 0.0195, hex: band, shade: 0.95 }, { row: 0.067, out: 0.0215, hex: band }, { row: 0.0665, out: 0.0215, hex: 0x8a4a9c }, { row: 0.056, out: 0.0215, hex: 0x8a4a9c }, { row: 0.0555, out: 0.0215, hex: band }, { row: 0.0475, out: 0.0195, hex: band, shade: 0.95 }, { row: 0.047, out: 0.01, hex: band, shade: 0.45 }], { tilt: 0.034, rib: 0.0009 });
  }
  // Hood lying on the shoulders, lined with fur.
  m.surface(STUFF.nylon);
  addRing(m, [0, 1.486, -0.004], 0.084, 0.085, 0.026, shadeHex(pal.jacket, 0.85), collarSkin(0.4), { tall: 1.3 });
  m.loft([[-3.35, 0.018], [-2.8, 0.036], [-2.2, 0.052], [-1.57, 0.06], [-0.94, 0.052], [-0.34, 0.036], [0.21, 0.018]].map(([a, t]) => ({ c: [Math.cos(a) * 0.115, 1.472 + 0.012 * Math.sin(a), Math.sin(a) * 0.1 - 0.012] as Vec, u: [Math.cos(a) * t, -0.2 * t, Math.sin(a) * t] as Vec, v: [0, t * 0.75, 0] as Vec, color: pal.jacket, shade: 0.95 })), { skin: collarSkin(0.12), segs: m.segs(12, 7), capStart: true, capEnd: true, warp: creases(0.004, 1, () => 1) });
  addFur(m, rng, 90, (t) => { const row = Math.floor(t * 2), a = lerp(-3.5, 0.36, (t * 2) % 1), k = Math.sin(((a + 3.5) / 3.86) * Math.PI); return { p: [Math.cos(a) * (0.108 + 0.02 * k), 1.49 + 0.024 * k + row * 0.006, Math.sin(a) * (0.096 + 0.022 * k) - 0.01], n: [Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5] }; }, 0.03, 0.0165, 0xf1e8dc, collarSkin(0.2));
  addPack(m, spec, keys, packColours({ main: 0x565068, lid: 0x3d384c, strap: 0x26222f, roll: 0xb9a7c8, accent: 0xe8e4ea, wide: 0.13, bottle: 0x7fa8b8 }, wear));
  // Satchel on the left hip, strap across the body; its patch is plain white.
  const sat: Skin = (_x, _y, _z, o) => mix2(B.hips, B.uLegL, 0.45, o);
  const slab = (y: number, layers: readonly (readonly [number, number, number])[], hex: number, x = 0.118) =>
    m.loft(layers.map(([z, w, h]) => ({ c: [x + z * 0.45, y, 0.112 + z] as Vec, u: [w, 0, -w * 0.45] as Vec, v: [0, h, 0] as Vec, p: 5, color: hex })), { skin: sat, segs: m.segs(16, 12), capStart: true, capEnd: true });
  m.surface(STUFF.leather);
  slab(0.872, [[-0.006, 0.07, 0.062], [0.008, 0.078, 0.07], [0.04, 0.078, 0.07], [0.052, 0.07, 0.062]], 0x8a6a44);
  slab(0.905, [[0.046, 0.08, 0.042], [0.057, 0.08, 0.042], [0.062, 0.074, 0.036]], 0x6e5233);
  m.surface(STUFF.cotton);
  slab(0.892, [[0.061, 0.026, 0.026], [0.066, 0.025, 0.025]], 0xf4f0ea);
  const strap: Vec[] = [[0.16, 0.93, 0.125], [0.142, 1.03, surfaceZ(keys, 0.142, 1.03, 1) + 0.014], [0.095, 1.13, surfaceZ(keys, 0.095, 1.13, 1) + 0.017], [0.03, 1.24, surfaceZ(keys, 0.03, 1.24, 1) + 0.018], [-0.04, 1.345, surfaceZ(keys, 0.04, 1.345, 1) + 0.018], [-0.1, 1.435, 0.072], [-0.115, 1.476, -0.01]];
  m.tube(strap, 0.0175, 0x6e5233, torsoSkin, { flat: 0.32, segs: m.segs(6, 5), up: [0.8, 0.5, 0.2] });
}

// ----------------------------------------------------------- camp characters

function* buildPema(m: MeshBuilder, spec: HumanSpec): Generator<void, void> {
  const wine = 0x64203a, blouse = 0xd07a62, shawl = 0x2f7376, skin = 0xbd8461, hair = 0x57493f;
  const s = spec.face;
  const faceLook = look('pema', skin, hair);
  addFace(m, spec, faceLook);
  endFace(m);
  addEyesAndEars(m, spec, faceLook);
  const keys = jacketKeys(spec, wine, wine);
  m.surface(STUFF.wool);
  addTorso(m, keys, { baffles: 3, puff: 0, zip: null, hem: wine });
  // Blouse collar crossing under the dress.
  m.surface(STUFF.cotton);
  addRing(m, [0, 1.484, -0.008], 0.073, 0.073, 0.0155, blouse, collarSkin(0.35), { tall: 1.7 });
  for (const side of [1, -1]) m.tube([[side * 0.072, 1.492, 0.02], [side * 0.05, 1.462, 0.078], [side * 0.014, 1.4, surfaceZ(keys, 0.014, 1.4, 1) + 0.004], [-side * 0.045, 1.31, surfaceZ(keys, 0.045, 1.31, 1) + 0.004]], 0.019, side > 0 ? blouse : shadeHex(blouse, 0.9), torsoSkin, { flat: 0.3, segs: 6, up: [side, 0.4, 0] });
  for (const side of [1, -1] as const) {
    m.surface(STUFF.cotton);
    addSleeve(m, side, spec, blouse, { baffles: 4, puff: 0, cuff: 0xe3b86a, wide: 0.005, cuffTall: 0.02 });
    addHand(m, side, spec, skin, null);
    addTrouserLeg(m, side, spec, 0x3a2a30, { panel: 0x3a2a30, gaiter: null });
    addBoot(m, side, { upper: 0x6a3a2a, rand: 0x9c4a3a, sole: 0x1c1512, lace: 0xd9a441, cuff: 0x9c4a3a });
    // Bangles.
    m.surface(0.25);
    addRing(m, [spec.shoulder * side, 0.862, -0.008], 0.0285, 0.0325, 0.0038, side > 0 ? 0x3fa7a0 : 0xd9b04a, side > 0 ? B.handL : B.handR, { segs: m.segs(14, 8) });
    addRing(m, [spec.shoulder * side, 0.852, -0.008], 0.0275, 0.032, 0.0034, 0xc8ccd2, side > 0 ? B.handL : B.handR, { segs: m.segs(14, 8) });
  }
  const pleat = pleats(15, 0.085, 0.7);
  const skirt = addSkirt(m, spec, wine, 0x9c5a3a, 0, pleat);
  // Striped apron: an open sheet just in front of the skirt.
  const stripes = [0x8c2f3a, 0xd9a441, 0x2f6d70, 0xe6d9c0, 0x3d5a8c, 0xc9562f, 0x4f7a4a, 0xd9a441, 0x7a3f6f, 0xe6d9c0, 0x2f6d70, 0x8c2f3a, 0x3d5a8c, 0xd9a441];
  const rings: RingY[] = [];
  const top = 1.045, bottom = 0.235;
  stripes.forEach((c, i) => {
    for (const e of [i, i + 1]) {
      const r = sampleKeys(skirt, lerp(top, bottom, e / stripes.length));
      rings.push({ ...r, rx: r.rx + 0.012, rz: r.rz + 0.014, color: c });
    }
  });
  m.surface(STUFF.wool);
  const soft = pleats(9, 0.055, 0.7);
  m.loftY(rings, { skin: skirtSkin, segs: m.segs(20, 10), from: Math.PI / 2 - 0.86, to: Math.PI / 2 + 0.86, warp: soft });
  addBelt(m, skirt, 1.045, 0.024, 0xd9a441, 0xb8bcc4, 0.02);
  // Shawl over the shoulders, moving a little with the arms.
  const sh = spec.shoulder;
  const shawlSkin: Skin = (x, y, _z, o) => {
    const t = smoothstep(sh * 0.55, sh * 1.2, Math.abs(x)) * smoothstep(1.46, 1.34, y) * 0.75;
    mix2(B.chest, x > 0 ? B.uArmL : B.uArmR, t, o);
  };
  const edge = 0xe3b45a;
  const sr: RingY[] = [
    { y: 1.512, rx: 0.074, rz: 0.076, color: shawl, shade: 0.55 }, { y: 1.516, rx: 0.087, rz: 0.089, color: shawl }, { y: 1.495, rx: 0.115, rz: 0.1, color: shawl, shade: 1.05 }, { y: 1.462, rx: 0.172, rz: 0.12, color: shawl },
    { y: 1.41, rx: sh + 0.068, rz: 0.147, color: shawl }, { y: 1.34, rx: sh + 0.087, rz: 0.163, color: shawl }, { y: 1.26, rx: sh + 0.098, rz: 0.173, color: shawl },
    { y: 1.24, rx: sh + 0.1, rz: 0.175, color: shawl }, { y: 1.24, rx: sh + 0.1, rz: 0.175, color: edge }, { y: 1.222, rx: sh + 0.102, rz: 0.177, color: edge }, { y: 1.222, rx: sh + 0.102, rz: 0.177, color: 0x8c2f3a }, { y: 1.205, rx: sh + 0.103, rz: 0.178, color: 0x8c2f3a }, { y: 1.205, rx: sh + 0.103, rz: 0.178, color: shawl }, { y: 1.165, rx: sh + 0.105, rz: 0.18, color: shawl }, { y: 1.17, rx: sh + 0.06, rz: 0.13, color: shawl, shade: 0.3 },
  ];
  const drape = pleats(13, 0.075, 2.2, 1.45, 1.2);
  m.surface(STUFF.wool);
  m.loftY(sr.map((r) => ({ ...r, cz: -0.008, p: 2.15 })), {
    skin: shawlSkin, segs: m.segs(40, 18),
    warp: (p, a) => {
      const front = Math.max(0, Math.sin(a)), hang = smoothstep(1.45, 1.2, p.y);
      p.y += front ** 3 * hang * 0.06 - Math.max(0, -Math.sin(a)) ** 2 * hang * 0.07;
      return drape(p, a);
    },
  });
  // Turquoise and silver clasp, coral and turquoise necklaces.
  const clasp = sampleKeys(sr, 1.43);
  m.surface(0.28);
  const cz = clasp.rz + 0.012;
  m.ellipsoid([0, 1.44, cz - 0.012], [0.024, 0.024, 0.009], 0xc8ccd2, B.chest, { segs: m.segs(12, 8), rows: 5 });
  m.ellipsoid([0, 1.44, cz - 0.004], [0.0135, 0.0135, 0.008], 0x2fa39a, B.chest, { segs: 9, rows: 5 });
  const string = (count: number, wide: number, y: number, deep: number, r: number, colors: readonly number[]) => {
    const pts: Vec[] = [];
    for (let i = 0; i < count; i++) { const a = lerp(-1.2, 1.2, i / (count - 1)); const x = Math.sin(a) * wide, yy = y - (Math.cos(a) - Math.cos(1.2)) * deep; pts.push([x, yy, 0.085 + smoothstep(1.52, 1.4, yy) * 0.056 - Math.abs(x) * 0.25 + 0.012]); }
    addBeads(m, pts, r, colors, B.chest);
  };
  string(m.detail < 0.5 ? 9 : 15, 0.085, 1.515, 0.07, 0.0088, [0xc23b2e, 0x2fa39a, 0xc23b2e, 0xe3b04b]);
  if (m.detail >= 0.5) string(19, 0.1, 1.505, 0.125, 0.0075, [0xc23b2e, 0xc23b2e, 0xe8ddc8]);
  // Hair parted in the middle, two braids pinned across the crown, a knitted band.
  addHairCap(m, spec, hair, { line: (az) => 0.058 - 0.05 * smoothstep(0.7, 1.3, Math.abs(az)) - nape(az), thick: 0.009, part: 0, ridges: 15, below: -0.07 });
  addHairLayers(m, spec, hair, [{ row: -0.004, drop: 0.05, lift: 0.009, open: 2.0, locks: 8, tuck: 0.8, sweep: 0.12 }, { row: 0.036, drop: 0.07, lift: 0.0125, open: 1.3, locks: 10, tuck: 0.5, sweep: 0.14 }, { row: 0.082, drop: 0.07, lift: 0.0145, open: 0.75, locks: 9, sweep: 0.12 }], 61);
  addHairline(m, spec, hair, skin, (az) => 0.058 - 0.05 * smoothstep(0.7, 1.3, Math.abs(az)), { count: 16, to: 1.1, rise: 0.022, lift: 0.0105, lean: 0.2 }, 62);
  addFringe(m, spec, hair, [
    { a0: 0.04, y0: 0.09, a1: 0.92, y1: 0.022, w: 0.0125, lift: 0.0125 }, { a0: 0.05, y0: 0.098, a1: 1.12, y1: -0.012, w: 0.0125, lift: 0.0135 },
    { a0: -0.04, y0: 0.09, a1: -0.92, y1: 0.022, w: 0.0125, lift: 0.0125 }, { a0: -0.05, y0: 0.098, a1: -1.12, y1: -0.012, w: 0.0125, lift: 0.0135 },
  ], 31);
  m.bump = false;
  m.surface(0.62);
  const links = m.detail < 0.5 ? 9 : 17;
  for (let i = 0; i < links; i++) {
    const a = lerp(-1.62, 1.62, i / (links - 1));
    const q: Vec = [Math.sin(a) * 0.082, HEAD[1] + 0.022 + Math.cos(a) * 0.112, HEAD[2] + 0.004];
    m.ellipsoid(q, [0.0105, 0.0155, 0.0135], i % 4 === 2 ? 0xc23b2e : shadeHex(hair, i % 2 ? 1.25 : 0.95), B.head, { segs: 7, rows: 5, rot: [i % 2 ? 0.4 : -0.4, 0, -a + 1.57] });
  }
  m.ellipsoid([0, HEAD[1] - 0.012, HEAD[2] - 0.112], [0.043, 0.04, 0.032], shadeHex(hair, 1.05), B.head, { segs: m.segs(12, 7), rows: m.segs(8, 5) });
  m.bump = true;
  m.surface(0.3);
  for (const side of [1, -1]) {
    m.ellipsoid([0.0795 * side * s.width, HEAD[1] - 0.041, HEAD[2] - 0.004], [0.0052, 0.0075, 0.0052], 0xc8ccd2, B.head, { segs: 6, rows: 4 });
    m.ellipsoid([0.0805 * side * s.width, HEAD[1] - 0.056, HEAD[2] - 0.003], [0.006, 0.0105, 0.006], 0x2fa39a, B.head, { segs: 7, rows: 5 });
  }
  yield* m.occlude(shadowShapes(spec, false), 0.8);
}

function* buildTenzin(m: MeshBuilder, spec: HumanSpec): Generator<void, void> {
  const robe = 0x82211d, under = 0xc9862e, skin = 0xb07a58, white = 0xdcd7cc;
  const faceLook = look('tenzin', skin, 0x8d867e);
  addFace(m, spec, faceLook);
  addMoustache(m, spec, white, 0.0036, 0.027, 0.012);
  addBeard(m, spec, { hex: white, thick: 0.0055, cheekLine: -0.08, long: 0.034, chinOnly: true });
  endFace(m);
  addEyesAndEars(m, spec, faceLook);
  // Close-cropped grey hair.
  addHairCap(m, spec, 0x8d867e, { line: (az) => 0.068 - 0.046 * smoothstep(0.6, 1.25, Math.abs(az)) - 0.065 * smoothstep(1.4, 2.1, Math.abs(az)), thick: 0.0024, ridges: 23, below: -0.065 });
  const keys = jacketKeys(spec, robe, robe);
  m.surface(STUFF.wool);
  addTorso(m, keys, { baffles: 3, puff: 0, zip: null, hem: robe });
  // Saffron under-robe at the neck, crossing.
  m.surface(STUFF.cotton);
  addRing(m, [0, 1.478, -0.008], 0.08, 0.078, 0.016, under, collarSkin(0.3), { tall: 1.6 });
  for (const side of [1, -1]) m.tube([[side * 0.078, 1.482, 0.015], [side * 0.05, 1.45, 0.08], [side * 0.008, 1.385, surfaceZ(keys, 0.008, 1.385, 1) + 0.004], [-side * 0.05, 1.3, surfaceZ(keys, 0.05, 1.3, 1) + 0.002]], 0.02, side > 0 ? under : shadeHex(under, 0.85), torsoSkin, { flat: 0.3, segs: 6, up: [side, 0.4, 0] });
  for (const side of [1, -1] as const) {
    m.surface(STUFF.wool);
    addSleeve(m, side, spec, robe, { baffles: 4, puff: 0, cuff: under, wide: 0.027, cuffTall: 0.018 });
    addHand(m, side, spec, skin, null);
    addTrouserLeg(m, side, spec, 0x4a1a18, { panel: 0x4a1a18, gaiter: null });
    addBoot(m, side, { upper: 0x5a3f2c, rand: 0x3a2a1e, sole: 0x17120f, lace: 0xc9862e, cuff: 0x6a5038 });
  }
  addSkirt(m, spec, robe, 0x651815, 0.006, pleats(17, 0.095, 1.9));
  addBelt(m, keys, 1.045, 0.034, under, null, 0.016);
  // Outer shawl: a broad band of folds over the left shoulder, front to back.
  const n = m.detail < 0.5 ? 4 : 8;
  m.surface(STUFF.wool);
  for (let k = 0; k < n; k++) {
    const o = (k / (n - 1)) * 0.135, up = k % 2 ? 0.006 : 0;
    const f = (x: number, y: number) => surfaceZ(keys, x, y, 1) + 0.013 + up;
    const b = (x: number, y: number) => surfaceZ(keys, x, y, -1) - 0.013 - up;
    const pts: Vec[] = [
      [-0.155 + o * 0.35, 1.0 + o * 0.3, b(0.13, 1.03)], [-0.06 + o * 0.6, 1.13 + o * 0.55, b(0.05, 1.14)], [0.02 + o * 0.7, 1.29 + o * 0.45, b(0.06, 1.3)], [0.07 + o * 0.8, 1.42 + o * 0.08, -0.095], [0.074 + o * 0.92, 1.484 - o * 0.28, -0.012 + up],
      [0.066 + o * 0.86, 1.425 + o * 0.08, f(0.1, 1.42)], [0.022 + o * 0.78, 1.3 + o * 0.45, f(0.06, 1.3)], [-0.056 + o * 0.66, 1.15 + o * 0.55, f(0.04, 1.16)], [-0.15 + o * 0.45, 1.03 + o * 0.42, f(0.11, 1.05)],
    ];
    const w = 0.115 / n;
    m.tube(pts, [w * 0.9, w * 1.15, w * 1.2, w * 1.2, w * 1.1, w * 1.2, w * 1.2, w * 1.15, w * 0.9], k === 0 || k === n - 1 ? shadeHex(under, 0.9) : k % 2 ? 0x8f2a24 : 0x6e1b18, torsoSkin, { flat: 0.75, segs: m.segs(7, 5), up: [0.7, -0.7, 0.05] });
  }
  // Prayer beads: a long loop on the chest and a few turns in the right hand.
  const loop: Vec[] = [];
  const beads = m.detail < 0.5 ? 17 : 27;
  for (let i = 0; i < beads; i++) { const a = lerp(-1.45, 1.45, i / (beads - 1)); const x = Math.sin(a) * 0.082, y = 1.47 - Math.cos(a) * 0.225; loop.push([x, y, y > 1.43 ? 0.078 : surfaceZ(keys, Math.abs(x), y, 1) + 0.034]); }
  addBeads(m, loop, 0.0086, [0x6a3b1c, 0x5a3218, 0x6a3b1c, 0x5a3218, 0xd9a441], B.chest);
  const wrist: Vec[] = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; wrist.push([-spec.shoulder + Math.cos(a) * 0.03, 0.856 - Math.sin(a) * 0.004, -0.008 + Math.sin(a) * 0.035]); }
  addBeads(m, wrist, 0.0078, [0x5a3218], B.handR);
  yield* m.occlude(shadowShapes(spec, false), 0.8);
}

export interface HumanMesh {
  geometry: THREE.BufferGeometry;
  face: FaceData;
}

/** Head and hands are looked at; packs, trousers and robes can be coarser. */
const HUMAN_FINE = (x: number, y: number, z: number): number => (y > 1.56 ? (z > 0.045 ? 0.3 : 0.45) : y > 1.5 ? 0.7 : y < 0.9 && y > 0.68 && Math.abs(x) > 0.15 ? 0.6 : 1);

/** The same work in short pieces, so a figure can be made while the game runs. */
export function* buildHumanSteps(id: HumanId, detail: number, fit?: Fit, wear: Outfit = PLAIN): Generator<void, HumanMesh> {
  const m = new MeshBuilder(detail);
  const spec = getHumanSpec(id);
  if (id === 'pema') yield* buildPema(m, spec);
  else if (id === 'tenzin') yield* buildTenzin(m, spec);
  else yield* buildClimber(m, spec, wear);
  if (fit) {
    yield;
    yield* m.fit(fit, HUMAN_FINE);
  }
  yield;
  return { geometry: m.build(), face: m.faceData() };
}

export const buildHuman = (id: HumanId, detail: number, fit?: Fit, wear: Outfit = PLAIN): HumanMesh => finish(buildHumanSteps(id, detail, fit, wear));

// --------------------------------------------------------------------- props

/** Ice axe in hand space: the shaft runs along +Z, the pick points down (-Y). */
export function buildAxeGeometry(detail: number): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const y = -0.068;
  const at = (z: number, r: number, color: number, shade = 1) => ({ c: [0, y, z] as Vec, u: [r * 0.8, 0, 0] as Vec, v: [0, r * 1.15, 0] as Vec, p: 2.6, color, shade });
  m.loft([at(-0.2, 0.002, 0xc9ced6), at(-0.13, 0.011, 0xaab0ba), at(-0.13, 0.016, 0x16181c), at(0.12, 0.0165, 0x16181c), at(0.12, 0.0145, 0xe0862b), at(0.42, 0.0145, 0xe0862b), at(0.42, 0.017, 0x9aa1ac), at(0.47, 0.018, 0x9aa1ac)], { skin: 0, segs: 7, capStart: true, capEnd: true });
  // Pick: long, thin, curving back towards the hand.
  m.loft([[-0.0, 0.46, 0.022], [-0.05, 0.462, 0.02], [-0.11, 0.452, 0.016], [-0.17, 0.43, 0.01], [-0.205, 0.41, 0.003]].map(([d, z, h]) => ({ c: [0, y + d, z] as Vec, u: [0.0065, 0, 0] as Vec, v: [0, 0, h] as Vec, p: 3, color: 0xc4cad4 })), { skin: 0, segs: 6, capStart: true, capEnd: true });
  // Adze: a short broad blade on the other side.
  m.loft([[0.0, 0.46, 0.012, 0.02], [0.05, 0.458, 0.024, 0.01], [0.1, 0.446, 0.036, 0.003]].map(([d, z, w, h]) => ({ c: [0, y + d, z] as Vec, u: [w, 0, 0] as Vec, v: [0, 0, h] as Vec, p: 3.5, color: 0xc4cad4 })), { skin: 0, segs: 8, capEnd: true });
  return m.buildStatic();
}

/** Lantern frame, hanging from the origin. */
export function buildLanternGeometry(detail: number): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const brass = 0x9a7434, dark = 0x3a2c18;
  const handle: Vec[] = [];
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI; handle.push([Math.cos(a) * 0.045, -0.05 + Math.sin(a) * 0.05, 0]); }
  m.tube(handle, 0.004, dark, 0, { segs: 4 });
  m.loftY([{ y: -0.04, rx: 0.014, rz: 0.014, color: brass }, { y: -0.058, rx: 0.03, rz: 0.03, color: brass }, { y: -0.078, rx: 0.056, rz: 0.056, color: brass }, { y: -0.086, rx: 0.056, rz: 0.056, color: dark }], { skin: 0, segs: 8, capStart: true, capEnd: true });
  m.loftY([{ y: -0.2, rx: 0.048, rz: 0.048, color: dark }, { y: -0.208, rx: 0.056, rz: 0.056, color: brass }, { y: -0.232, rx: 0.056, rz: 0.056, color: brass }, { y: -0.24, rx: 0.044, rz: 0.044, color: dark }], { skin: 0, segs: 8, capStart: true, capEnd: true });
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.785; m.tube([[Math.cos(a) * 0.046, -0.082, Math.sin(a) * 0.046], [Math.cos(a) * 0.046, -0.204, Math.sin(a) * 0.046]], 0.0045, brass, 0, { segs: 4, up: [1, 0, 0], caps: false }); }
  return m.buildStatic();
}
