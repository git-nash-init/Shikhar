/** Turns the height table into normals, albedo and the `surface` vector. No WebGL here. */
import { clamp, smoothstep } from '../core/noise';
import { COLS, COLUMN_U, ROW, type TerrainField } from './terrain';

type Rgb = readonly [number, number, number];

/** sRGB hex to linear, the space vertex colours are read in. */
export function linear(hex: number): Rgb {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [f((hex >> 16) & 255), f((hex >> 8) & 255), f(hex & 255)];
}

const MEADOW = linear(0x6d8740);
const MEADOW_DRY = linear(0x9a9450);
const MEADOW_DEEP = linear(0x4a6a30);
const MOSS = linear(0x4a6330);
const NEEDLES = linear(0x64503a);
const TURF = linear(0x8b8556);
const GRAVEL = linear(0x8a7f6c);
const PAVING = linear(0x8d8575);
const SNOW = linear(0xeaf0f7);
const SNOW_BLUE = linear(0xc4dbeb);
const ICE = linear(0xa3cfe3);
const ROCK = linear(0x79716a);
const ROCK_DARK = linear(0x544f4c);
const ROCK_WARM = linear(0x8c7a66);
const DIRT = linear(0x86704f);
const SOIL = linear(0x4c3d2a);
const DUST = linear(0xa58f6b);
const SHINGLE = linear(0x8b877e);
const BED = linear(0x5c5f52);
const TALUS = linear(0x8a8177);
const HEATH = linear(0x7c6a45);
export const FLAT_COLOR = linear(0x7f9156);

/** Results of the last `shadeVertex` call; reused to avoid allocation. */
export const shaded = {
  nx: 0, ny: 1, nz: 0,
  r: 0, g: 0, b: 0,
  snow: 0, rock: 0, wet: 0, ao: 1,
  /** What covers the soil: bare trodden earth, forest litter, loose stones, living grass. */
  dirt: 0, litter: 0, scree: 0, grass: 0,
};

function mix(c: Rgb, t: number): void {
  shaded.r += (c[0] - shaded.r) * t;
  shaded.g += (c[1] - shaded.g) * t;
  shaded.b += (c[2] - shaded.b) * t;
}

/** `reach` widens the stencil for coarse meshes. */
export function shadeVertex(field: TerrainField, shade: Uint8Array | null, r: number, c: number, reach = 1): void {
  const { heights: H, rows, weights, noise } = field;
  const i = r * COLS + c;
  const h = H[i];
  const cl = Math.max(0, c - reach);
  const cr = Math.min(COLS - 1, c + reach);
  const rd = Math.max(0, r - reach);
  const ru = Math.min(rows - 1, r + reach);
  const dhdu = (H[r * COLS + cr] - H[r * COLS + cl]) / (COLUMN_U[cr] - COLUMN_U[cl]);
  const dz = (ru - rd) * ROW;
  const dhdz = (H[ru * COLS + c] - H[rd * COLS + c]) / dz - dhdu * ((field.pathX[ru] - field.pathX[rd]) / dz);
  const inv = 1 / Math.sqrt(dhdu * dhdu + dhdz * dhdz + 1);
  shaded.nx = -dhdu * inv;
  shaded.ny = inv;
  shaded.nz = -dhdz * inv;
  shaded.snow = shaded.rock = shaded.wet = 0;
  shaded.ao = 1;
  shaded.dirt = shaded.litter = shaded.scree = shaded.grass = 0;
  if (field.spec.flat) {
    shaded.r = FLAT_COLOR[0];
    shaded.g = FLAT_COLOR[1];
    shaded.b = FLAT_COLOR[2];
    return;
  }

  const u = COLUMN_U[c];
  const a = Math.abs(u);
  const z = field.z0 + r * ROW;
  const x = field.pathX[r] + u;
  const ny = inv;
  const above = h - field.trail[r];

  // Occlusion: how much higher the surroundings stand, at two distances.
  let occlusion = 0;
  for (let k = 1; k <= 2; k++) {
    const s = k === 1 ? 2 : 6;
    const c0 = Math.max(0, c - s);
    const c1 = Math.min(COLS - 1, c + s);
    const r0 = Math.max(0, r - s);
    const r1 = Math.min(rows - 1, r + s);
    const du0 = u - COLUMN_U[c0] + 0.01;
    const du1 = COLUMN_U[c1] - u + 0.01;
    const e0 = Math.max(0, (H[r * COLS + c0] - h) / du0);
    const e1 = Math.max(0, (H[r * COLS + c1] - h) / du1);
    const e2 = Math.max(0, (H[r0 * COLS + c] - h) / (s * ROW));
    const e3 = Math.max(0, (H[r1 * COLS + c] - h) / (s * ROW));
    occlusion += e0 / (1 + e0) + e1 / (1 + e1) + e2 / (1 + e2) + e3 / (1 + e3);
  }
  const baked = shade ? shade[i] / 255 : 0;
  shaded.ao = clamp((1 - occlusion * 0.2) * (1 - baked * 0.62), 0.16, 1);

  const broad = noise.fbm(x * 0.028, z * 0.028 + 300, 2);
  const fine = noise.get(x * 0.19 + 40, z * 0.19);
  const speck = noise.get(x * 0.71, z * 0.71 + 90);
  const wV = weights.valley[r] + weights.camp[r];
  const wF = weights.forest[r];
  const wR = weights.ruins[r];
  const wG = weights.glacier[r];

  // Ground cover by biome.
  shaded.r = MEADOW[0] * wV + MOSS[0] * wF + TURF[0] * wR + SNOW[0] * wG;
  shaded.g = MEADOW[1] * wV + MOSS[1] * wF + TURF[1] * wR + SNOW[1] * wG;
  shaded.b = MEADOW[2] * wV + MOSS[2] * wF + TURF[2] * wR + SNOW[2] * wG;
  mix(MEADOW_DRY, wV * smoothstep(-0.1, 0.55, broad + fine * 0.3));
  mix(MEADOW_DEEP, wV * smoothstep(0.05, 0.6, -broad + fine * 0.25));
  shaded.litter = clamp(wF * smoothstep(-0.25, 0.45, broad - fine * 0.35) + (wF + wV * 0.7) * baked * 0.8, 0, 0.94);
  mix(NEEDLES, shaded.litter);
  shaded.scree = wR * smoothstep(-0.15, 0.5, fine * 0.5 - broad);
  mix(GRAVEL, shaded.scree);
  // Up the walls grass gives way to russet heath, then to bare stony ground.
  const heath = (1 - wG) * smoothstep(24, 58, above + broad * 22 + fine * 6);
  mix(HEATH, heath * 0.75);
  const stony = (1 - wG) * smoothstep(62, 108, above + broad * 30 + fine * 8);
  mix(TALUS, stony * 0.8);
  shaded.scree = Math.max(shaded.scree, stony);
  // Loose rock lies at its angle of repose under every steep face, and in the gullies.
  const slopeHere = 1 - ny;
  const higher = Math.max(H[i + (c < COLS - 1 ? 1 : 0)], H[i - (c > 0 ? 1 : 0)], H[Math.min(rows - 1, r + 1) * COLS + c], H[Math.max(0, r - 1) * COLS + c]) - h;
  const fan = smoothstep(0.09, 0.2, slopeHere) * (1 - smoothstep(0.26, 0.4, slopeHere)) * smoothstep(0.1, 0.5, broad * 0.5 + fine * 0.35 + occlusion * 0.35 + higher * 0.03) * (1 - wG * 0.8) * smoothstep(10, 26, a);
  mix(TALUS, fan * 0.85);
  shaded.scree = Math.max(shaded.scree, fan);

  // Rock where it is too steep to hold soil.
  const rock = smoothstep(0.25, 0.46, 1 - ny + fine * 0.06 + broad * 0.06 + speck * 0.02);
  if (rock > 0) {
    // Bedding planes show as faint tilted bands.
    const band = Math.sin(h * 0.62 + x * 0.06 + broad * 5) * 0.34 + Math.sin(h * 1.7 + x * 0.09 + broad * 9) * 0.16 + 0.5;
    mix(ROCK, rock);
    mix(band > 0.5 ? ROCK_WARM : ROCK_DARK, rock * Math.abs(band - 0.5) * 0.9);
  }
  shaded.rock = rock;

  // Snow on the glacier and on every high shelf.
  const lineAt = 62 * wV + 54 * wF + 46 * wR;
  const high = smoothstep(lineAt - 10, lineAt + 22, above + broad * 24 + fine * 5) * (1 - wG) + wG;
  const hold = smoothstep(0.4, 0.68, ny + fine * 0.08);
  let snow = high * hold;
  if (snow > 0) {
    mix(SNOW, snow);
    mix(SNOW_BLUE, snow * smoothstep(0.1, 0.8, -broad) * 0.55);
  }
  if (wG > 0.1) mix(ICE, wG * smoothstep(0.3, 0.6, 1 - ny) * (1 - rock * 0.6) * 0.8);

  // Wind-scoured blue ice shows through the snow in long tongues.
  if (wG > 0.1) {
    const tongue = noise.ridged(x * 0.021 + 5, z * 0.009 + 71, 2);
    const bare = wG * smoothstep(0.66, 0.86, tongue + fine * 0.05) * smoothstep(3, 8, a) * hold;
    mix(ICE, bare * 0.75);
    snow *= 1 - bare * 0.7;
  }

  // The trail: trodden earth, paving in the ruins, a packed groove in snow.
  const edge = a + speck * 0.5 + fine * 0.5;
  const camp = weights.camp[r] > 0 ? 1 - smoothstep(3.5, 6.5, Math.hypot(x, z) + fine * 1.5) : 0;
  const path = Math.max((1 - smoothstep(1.05, 2.15, edge)) * (weights.camp[r] > 0 ? 0.75 : 1), camp * 0.85);
  shaded.dirt = a < 8 ? path : 0;
  if (path > 0 && a < 8) {
    mix(DIRT, path * (wV + wF) * 0.85);
    mix(PAVING, path * wR * 0.9);
    // Boots keep two lines bare; damp earth is thrown up at the edges, and dust lies pale in between.
    const rim = (1 - Math.min(1, Math.abs(a - 1.9) / 0.95)) * (1 - wG) * (weights.camp[r] > 0 ? 0.4 : 1);
    if (rim > 0) mix(SOIL, rim * (0.5 + 0.3 * speck));
    if (a < 0.5) mix(DUST, path * (1 - wG) * (0.22 + 0.2 * fine));
    mix(SNOW_BLUE, path * wG * 0.6);
    snow *= 1 - path * 0.35 * (1 - wG);
  }
  for (const pad of field.sites.pads) {
    const d = Math.max(Math.abs(u - pad.u) - pad.hu, Math.abs(z - pad.z) - pad.hz);
    if (d < 1.5) mix(PAVING, 0.8 * (1 - smoothstep(-1.5, 1.5, d + fine)));
  }

  // Shingle, damp margins and the river bed.
  const w = field.riverW[r];
  if (w > 0.05) {
    const d = Math.abs(u - field.riverU[r]) / field.riverSkew[r] - w;
    if (d < 5) {
      const shore = 1 - smoothstep(0.4, 3.2, d + fine * 1.2);
      mix(SHINGLE, shore * 0.85);
      shaded.scree = Math.max(shaded.scree, shore);
      mix(BED, (1 - smoothstep(-1.2, 0.3, d)) * 0.9);
      shaded.wet = 1 - smoothstep(-0.2, 2.4, d + speck * 0.4);
      snow *= 1 - shaded.wet;
    }
  }
  for (let k = 0; k < field.sites.lakes.length; k++) {
    const lake = field.sites.lakes[k];
    if (Math.abs(z - lake.z) < lake.rz * 1.3 && Math.abs(h - field.lakeLevels[k]) < 0.02 && a < lake.ru * 1.4) {
      mix(ICE, 0.9);
      snow *= 0.2;
    }
  }
  shaded.snow = clamp(snow, 0, 1);
  shaded.grass = clamp((wV + wF * 0.6 + wR * 0.7) * (1 - rock) * (1 - shaded.scree) * (1 - shaded.dirt) * (1 - shaded.litter) * (1 - shaded.snow), 0, 1);
  const k = 1 + speck * 0.09 + fine * 0.07;
  shaded.r *= k;
  shaded.g *= k;
  shaded.b *= k;
}
