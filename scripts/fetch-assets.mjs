#!/usr/bin/env node
/**
 * Downloads the scanned surfaces and skies the renderer uses from Poly Haven
 * (https://polyhaven.com, every asset is CC0) and turns them into small files
 * for a phone. Safe to run again: downloads are cached, output is overwritten.
 *
 *   node scripts/fetch-assets.mjs [--cache <folder>] [--only meadow,day]
 *
 * Needs ImageMagick (`convert`) on the machine that runs it, never on the phone.
 *
 * Writes
 *   public/assets/tex/<name>_diff.jpg   1024 px  colour, large shading evened out
 *   public/assets/tex/<name>_nor.jpg     512 px  normal, OpenGL convention (+Y up)
 *   public/assets/tex/<name>_arh.jpg     512 px  R occlusion, G roughness, B height
 *   public/assets/sky/<name>.jpg   4096 x 1024   upper half of the sky, high range
 *   public/assets/CREDITS.txt, docs/ASSETS.md, src/render/photoAssets.ts
 *
 * Sky files hold radiance x (1 = the average of that sky) as sqrt( x / ( x + 2 ) ),
 * so one 8 bit file reaches from 0 to about 250 and serves both the visible sky
 * and the lighting baked from it. The sun itself is clipped: the key light is the sun.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FloatType } from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const CACHE = resolve(opt('cache', join(tmpdir(), 'polyhaven-cache')));
const ONLY = opt('only', '').split(',').filter(Boolean);
const AGENT = 'asset-fetch-script/1.0';

/**
 * Order = layer index in the renderer's texture arrays.
 *   even        how much of the large-scale light and dark is removed, so the tile repeats less visibly
 *   saturation  brings the rock of other continents to Himalayan grey
 *   metres      width of one tile in the game
 */
const SURFACES = [
  { name: 'meadow', id: 'forrest_ground_01', use: 'Alpine meadow', even: 0.6, saturation: 1.05, metres: 2.6 },
  { name: 'forest', id: 'forest_leaves_04', use: 'Forest floor with needles and twigs', even: 0.6, saturation: 0.72, metres: 2.6 },
  { name: 'trail', id: 'rocky_trail', use: 'Trodden dirt and gravel trail', even: 0.5, saturation: 0.95, metres: 2.4 },
  { name: 'pebbles', id: 'ganges_river_pebbles', use: 'River shingle and bed', even: 0.4, saturation: 0.9, metres: 2.2 },
  { name: 'cliff', id: 'marble_rock_03', use: 'Cliff faces', even: 0.65, saturation: 0.5, metres: 6.5 },
  { name: 'boulder', id: 'marble_cliff_05', use: 'Boulders, scree; its cracks also shape the ice', even: 0.6, saturation: 0.75, metres: 3.2 },
  { name: 'snow', id: 'snow_02', use: 'Fresh snow', even: 0.85, saturation: 0.6, metres: 3.4 },
  { name: 'packed', id: 'snow_01', use: 'Old, trodden snow', even: 0.7, saturation: 0.6, metres: 2.4 },
  { name: 'bark', id: 'bark_brown_02', use: 'Deodar and pine bark', even: 0.75, saturation: 0.7, metres: 1.5 },
  { name: 'planks', id: 'weathered_brown_planks', use: 'Weathered wood', even: 0.5, saturation: 0.85, metres: 1.9 },
  { name: 'masonry', id: 'castle_wall_slates', use: 'Dry stone masonry of the ruins', even: 0.5, saturation: 0.8, metres: 2.6 },
];

const SKIES = [
  { name: 'day', id: 'kloofendal_48d_partly_cloudy_puresky', use: 'Clear mountain day' },
  { name: 'golden', id: 'kloppenheim_06_puresky', use: 'Golden hour' },
  { name: 'dusk', id: 'belfast_sunset_puresky', use: 'Dusk and first light' },
  { name: 'overcast', id: 'overcast_soil_puresky', use: 'Mist, snowfall and blizzard' },
  { name: 'night', id: 'qwantani_night_puresky', use: 'Night', sun: [0.6, 0.485] },
];

const COLOR_SIZE = 1024;
const DATA_SIZE = 512;
const SKY_WIDTH = 4096;
const SKY_HEIGHT = 1024;

// ------------------------------------------------------------------ helpers


function download(url, file) {
  const path = join(CACHE, file);
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    // curl honours the machine's proxy settings, which Node's fetch does not always do.
    execFileSync('curl', ['-sSf', '--retry', '3', '-A', AGENT, url, '-o', path]);
  }
  return path;
}

function index(id) {
  return JSON.parse(readFileSync(download(`https://api.polyhaven.com/files/${id}`, `${id}.json`), 'utf8'));
}

const convert = (list, input) => execFileSync('convert', list, { input, maxBuffer: 1 << 28 });
const pixels = (path, size, format = 'rgb') => convert([path, '-resize', `${size}x${size}!`, '-depth', '8', `${format}:-`]);
function jpeg(data, width, height, quality, out, fullChroma) {
  mkdirSync(dirname(out), { recursive: true });
  convert(
    ['-size', `${width}x${height}`, '-depth', '8', 'rgb:-', '-strip', '-interlace', 'none', '-sampling-factor', fullChroma ? '1x1' : '2x2', '-quality', String(quality), out],
    data,
  );
}
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** Wrapping blur of one plane: three box passes are close to a Gaussian. */
function blurWrapped(plane, size, radius) {
  let a = Float32Array.from(plane);
  let b = new Float32Array(a.length);
  const width = radius * 2 + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (const [step, line] of [[1, size], [size, 1]]) {
      for (let l = 0; l < size; l++) {
        const at = (i) => l * line + (((i % size) + size) % size) * step;
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += a[at(i)];
        for (let i = 0; i < size; i++) {
          b[at(i)] = sum / width;
          sum += a[at(i + radius + 1)] - a[at(i - radius)];
        }
      }
      [a, b] = [b, a];
    }
  }
  return a;
}

// ----------------------------------------------------------------- surfaces

function surface(spec) {
  const files = index(spec.id);
  const pick = (map) => {
    const entry = files[map]['1k'].jpg ?? files[map]['1k'].png;
    return download(entry.url, `${spec.id}_${map}${entry.url.slice(entry.url.lastIndexOf('.'))}`);
  };
  const out = (suffix) => join(ROOT, 'public/assets/tex', `${spec.name}_${suffix}.jpg`);

  const n = COLOR_SIZE * COLOR_SIZE;
  const source = pixels(pick('Diffuse'), COLOR_SIZE);
  const color = new Float32Array(n * 3);
  const luma = new Float32Array(n);
  const mean = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const r = LINEAR[source[i * 3]];
    const g = LINEAR[source[i * 3 + 1]];
    const b = LINEAR[source[i * 3 + 2]];
    const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
    luma[i] = l;
    color[i * 3] = Math.max(0, l + (r - l) * spec.saturation);
    color[i * 3 + 1] = Math.max(0, l + (g - l) * spec.saturation);
    color[i * 3 + 2] = Math.max(0, l + (b - l) * spec.saturation);
  }
  const average = luma.reduce((sum, v) => sum + v, 0) / n;
  const broad = blurWrapped(luma, COLOR_SIZE, 90);
  const rgb = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) {
    const level = 1 + (average / Math.max(broad[i], 1e-3) - 1) * spec.even;
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, color[i * 3 + c] * level);
      mean[c] += v / n;
      rgb[i * 3 + c] = byte(toSrgb(v));
    }
  }
  jpeg(rgb, COLOR_SIZE, COLOR_SIZE, 86, out('diff'), false);
  jpeg(pixels(pick('nor_gl'), DATA_SIZE), DATA_SIZE, DATA_SIZE, 86, out('nor'), true);

  const arm = pixels(pick('arm'), DATA_SIZE);
  const height = pixels(pick('Displacement'), DATA_SIZE, 'gray');
  const sorted = Uint8Array.from(height).sort();
  const low = sorted[Math.floor(sorted.length * 0.01)];
  const high = Math.max(low + 1, sorted[Math.floor(sorted.length * 0.99)]);
  const arh = Buffer.alloc(DATA_SIZE * DATA_SIZE * 3);
  let rough = 0;
  for (let i = 0; i < height.length; i++) {
    arh[i * 3] = arm[i * 3];
    arh[i * 3 + 1] = arm[i * 3 + 1];
    arh[i * 3 + 2] = byte((height[i] - low) / (high - low));
    rough += arm[i * 3 + 1] / 255 / height.length;
  }
  jpeg(arh, DATA_SIZE, DATA_SIZE, 82, out('arh'), true);
  return { ...spec, mean: mean.map((v) => Number(v.toFixed(4))), rough: Number(rough.toFixed(3)), files: ['diff', 'nor', 'arh'].map(out) };
}

// -------------------------------------------------------------------- skies

function sky(spec) {
  const entry = index(spec.id).hdri['4k'].hdr;
  const path = download(entry.url, `${spec.id}_4k.hdr`);
  const file = readFileSync(path);
  const image = new HDRLoader().setDataType(FloatType).parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  const { width, height, data } = image;
  if (width !== SKY_WIDTH || height !== SKY_HEIGHT * 2) throw new Error(`${spec.id}: unexpected size ${width} x ${height}`);
  const at = (x, y, c) => data[(y * width + x) * 4 + c];
  const level = (x, y) => at(x, y, 0) * 0.2126 + at(x, y, 1) * 0.7152 + at(x, y, 2) * 0.0722;

  // Brightest spot, looked for in blocks so a hot pixel does not win.
  let best = 0;
  let sun = [0, 0];
  for (let y = 0; y < SKY_HEIGHT; y += 8) {
    for (let x = 0; x < width; x += 8) {
      let sum = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) sum += level(x + i, y + j);
      if (sum > best) {
        best = sum;
        sun = [(x + 4) / width, (y + 4) / height];
      }
    }
  }
  // The night picture has no sun; its marked spot is the glow of the rising moon.
  if (spec.sun) sun = spec.sun;
  const samples = [];
  for (let y = 0; y < SKY_HEIGHT; y += 4) for (let x = 0; x < width; x += 4) samples.push(level(x, y));
  const limit = samples.sort((a, b) => a - b)[Math.floor(samples.length * 0.985)];
  // Averages over the sphere, without the sun and its core.
  const total = [0, 0, 0];
  let weight = 0;
  const horizon = [0, 0, 0];
  let horizonWeight = 0;
  for (let y = 0; y < SKY_HEIGHT; y += 2) {
    const elevation = Math.PI / 2 - ((y + 0.5) / height) * Math.PI;
    for (let x = 0; x < width; x += 2) {
      const l = level(x, y);
      const k = Math.min(1, limit / Math.max(l, 1e-9)) * Math.cos(elevation);
      for (let c = 0; c < 3; c++) total[c] += at(x, y, c) * k;
      weight += Math.cos(elevation);
      let turn = Math.abs(x / width - sun[0]);
      turn = Math.min(turn, 1 - turn);
      if (elevation > 0.02 && elevation < 0.13 && turn > 0.12) {
        for (let c = 0; c < 3; c++) horizon[c] += at(x, y, c);
        horizonWeight++;
      }
    }
  }
  const mean = total.map((v) => v / weight);
  const unit = mean[0] * 0.2126 + mean[1] * 0.7152 + mean[2] * 0.0722;
  const rgb = Buffer.alloc(width * SKY_HEIGHT * 3);
  for (let i = 0; i < width * SKY_HEIGHT; i++) {
    for (let c = 0; c < 3; c++) {
      const x = Math.max(0, data[i * 4 + c] / unit);
      rgb[i * 3 + c] = byte(Math.sqrt(x / (x + 2)));
    }
  }
  const out = join(ROOT, 'public/assets/sky', `${spec.name}.jpg`);
  jpeg(rgb, width, SKY_HEIGHT, 90, out, true);
  const round = (v) => Number(v.toFixed(4));
  return {
    ...spec,
    sunU: round(sun[0]),
    sunElevation: round(Math.PI / 2 - sun[1] * Math.PI),
    mean: mean.map((v) => round(v / unit)),
    horizon: horizon.map((v) => round(v / horizonWeight / unit)),
    files: [out],
  };
}

// --------------------------------------------------------------------- main

const statePath = join(CACHE, 'results.json');
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
for (const [list, make] of [[SURFACES, surface], [SKIES, sky]]) {
  for (const spec of list) {
    if (ONLY.length && !ONLY.includes(spec.name) && state[spec.name]) continue;
    process.stdout.write(`${spec.name} (${spec.id}) ... `);
    state[spec.name] = make(spec);
    console.log(state[spec.name].files.map((f) => `${Math.round(statSync(f).size / 1024)} KB`).join(', '));
  }
}
writeFileSync(statePath, JSON.stringify(state));

const surfaces = SURFACES.map((s) => ({ ...state[s.name], ...s }));
const skies = SKIES.map((s) => ({ ...state[s.name], ...s }));
const size = (list) => list.reduce((sum, item) => sum + item.files.reduce((t, f) => t + statSync(f).size, 0), 0);
const total = size(surfaces) + size(skies);
const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
if (total > 14 * 1024 * 1024) throw new Error(`Assets are ${mb(total)} MB; the budget is 14 MB`);

writeFileSync(
  join(ROOT, 'src/render/photoAssets.ts'),
  `/** Written by scripts/fetch-assets.mjs. Do not edit by hand. */

export interface PhotoSurface {
  name: string;
  /** Average colour, linear. */
  mean: readonly [number, number, number];
  /** Average roughness. */
  rough: number;
  /** Width of one tile in metres. */
  metres: number;
}

export interface PhotoSky {
  name: string;
  /** Horizontal position of the sun in the picture, 0..1. */
  sunU: number;
  /** Radians above the horizon. */
  sunElevation: number;
  /** Average colour; its luminance is 1. */
  mean: readonly [number, number, number];
  /** Colour just above the horizon, away from the sun, on the same scale. */
  horizon: readonly [number, number, number];
}

export const PHOTO_SURFACES = [
${surfaces.map((s) => `  { name: '${s.name}', mean: [${s.mean.join(', ')}], rough: ${s.rough}, metres: ${s.metres} },`).join('\n')}
] as const satisfies readonly PhotoSurface[];

export const PHOTO_SKIES = [
${skies.map((s) => `  { name: '${s.name}', sunU: ${s.sunU}, sunElevation: ${s.sunElevation}, mean: [${s.mean.join(', ')}], horizon: [${s.horizon.join(', ')}] },`).join('\n')}
] as const satisfies readonly PhotoSky[];
`,
);

const line = (s) => `| ${s.name} | ${s.use} | [${s.id}](https://polyhaven.com/a/${s.id}) | CC0 | ${Math.round(s.files.reduce((t, f) => t + statSync(f).size, 0) / 1024)} KB |`;
writeFileSync(
  join(ROOT, 'docs/ASSETS.md'),
  `# Downloaded assets

Every picture in \`public/assets/\` comes from [Poly Haven](https://polyhaven.com) and is
[CC0](https://creativecommons.org/publicdomain/zero/1.0/): free for any use, no credit required (we give it anyway).
\`node scripts/fetch-assets.mjs\` downloads the originals and makes these files again.

Total: ${mb(total)} MB (${mb(size(surfaces))} MB of surfaces, ${mb(size(skies))} MB of skies). The budget is 14 MB.

## Surfaces

Each has three files: \`_diff\` (colour, 1024 px), \`_nor\` (normal, OpenGL, 512 px) and \`_arh\` (occlusion, roughness,
height, 512 px). Large blotches are evened out so the tile repeats less visibly, and the rock is made greyer.

| Name | Used for | Source | Licence | Size |
|---|---|---|---|---|
${surfaces.map(line).join('\n')}

Poly Haven has no scanned glacier ice. The ice uses the cracks of the \`boulder\` scan under an ice colour of our own.

## Skies

One 4096 x 1024 file each: the upper half of the 4K HDRI, with its high range kept as \`sqrt( x / ( x + 2 ) )\` where 1 is the
average brightness of that sky. The same file is the visible sky and the source of the lighting and reflections.

| Name | Used for | Source | Licence | Size |
|---|---|---|---|---|
${skies.map(line).join('\n')}
`,
);
writeFileSync(
  join(ROOT, 'public/assets/CREDITS.txt'),
  `Surface scans and skies from Poly Haven (https://polyhaven.com), all CC0 (public domain).
${[...surfaces, ...skies].map((s) => `  ${s.name}: https://polyhaven.com/a/${s.id}`).join('\n')}
`,
);
console.log(`total ${mb(total)} MB`);
