/**
 * Paints the ground of a whole run once: tint and relief from the height field, water, the
 * trail, and what grows there, all seen from straight above so that the picture can be turned.
 * A generator: the caller decides how much to do at a time.
 */
import { clamp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import type { BiomeId, RunPlan } from '../core/types';
import { newCanvas, type Picture } from './canvas';
import { HALF_WIDTH, pictureFrame, pictureX, pictureY, type PictureFrame } from './projection';
import type { Landmark } from './route';
import { ROW_STEP, type GroundSource } from './source';

/** Pixels per metre: 2 px suit the small map on a sharp screen; four stages stay below 3400 px. */
export const PICTURE_SCALE = 2;
const STEP = ROW_STEP;
/** The hero is kept within this distance of the centre line. */
const CORRIDOR = 55;

type Rgb = readonly [number, number, number];
const GROUND: Record<BiomeId, Rgb> = {
  camp: [112, 132, 82], valley: [116, 146, 84], forest: [66, 104, 76], ruins: [150, 126, 88], glacier: [184, 204, 218],
};
const ROCK: Rgb = [112, 106, 102];
const SNOWCAP: Rgb = [214, 224, 232];
const ICE: Rgb = [118, 178, 208];

export interface Painted extends PictureFrame {
  canvas: HTMLCanvasElement;
  /** The trail's x every `trailStep` metres from z = 0, for drawing it sharp at any size. */
  trail: Float32Array;
  trailStep: number;
}

/** Biome colour with a soft change over the last metres of a stage. */
export function groundTint(plan: RunPlan, z: number, out: number[]): number[] {
  const { stages } = plan;
  let i = 0;
  while (i < stages.length - 1 && z >= stages[i].zEnd) i++;
  const here = GROUND[stages[i].biome];
  let other = here;
  let mix = 0;
  if (i < stages.length - 1 && stages[i].zEnd - z < 24) {
    other = GROUND[stages[i + 1].biome];
    mix = 0.5 * (1 - (stages[i].zEnd - z) / 24);
  } else if (i > 0 && z - stages[i].zStart < 24) {
    other = GROUND[stages[i - 1].biome];
    mix = 0.5 * (1 - (z - stages[i].zStart) / 24);
  }
  for (let k = 0; k < 3; k++) out[k] = here[k] + (other[k] - here[k]) * mix;
  return out;
}

export function* paintGround(plan: RunPlan, source: GroundSource, landmarks: readonly Landmark[], out: { painted?: Painted }): Generator<void> {
  const frame = pictureFrame(plan.length, PICTURE_SCALE);
  const cols = Math.floor((HALF_WIDTH * 2) / STEP) + 1;
  const rows = Math.floor((frame.zTop - frame.zBottom) / STEP) + 1;

  // Heights above the trail. Row 0 is the start, column 0 the hero's left (+X).
  const heights = new Float32Array(cols * rows);
  const centre = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    const z = frame.zBottom + r * STEP;
    centre[r] = source.centreX(z);
    const trail = source.heightAt(centre[r], z);
    for (let c = 0; c < cols; c++) heights[r * cols + c] = source.heightAt(HALF_WIDTH - c * STEP, z) - trail;
    yield;
  }

  soften(heights, cols, rows);
  yield;

  const small = newCanvas(cols, rows);
  const image = small.g.createImageData(cols, rows);
  const rgb = [0, 0, 0];
  for (let r = 0; r < rows; r++) {
    const z = frame.zBottom + r * STEP;
    // Ahead is up, so the first row lies at the bottom.
    const line = (rows - 1 - r) * cols;
    const up = Math.min(rows - 1, r + 1);
    const down = Math.max(0, r - 1);
    for (let c = 0; c < cols; c++) {
      const x = HALF_WIDTH - c * STEP;
      const h = heights[r * cols + c];
      const left = heights[r * cols + Math.max(0, c - 1)];
      const right = heights[r * cols + Math.min(cols - 1, c + 1)];
      const ahead = heights[up * cols + c];
      const behind = heights[down * cols + c];
      const across = (left - right) / (2 * STEP);
      const along = (ahead - behind) / (2 * STEP);
      groundTint(plan, z, rgb);
      const surface = source.surfaceAt(x, z);
      if (surface === 'ice' && Math.hypot(across, along) < 0.3) mixInto(rgb, ICE, 0.85);
      else {
        const steep = Math.hypot(across, along);
        mixInto(rgb, ROCK, 0.7 * smoothstep(0.5, 1.1, steep));
        mixInto(rgb, SNOWCAP, 0.75 * smoothstep(58, 92, h));
        if (surface === 'stone') mixInto(rgb, [176, 160, 132], 0.5);
      }
      // Light from the upper left, as on every printed map.
      const light = 1 - clamp((across + along) * 0.34, -0.42, 0.34);
      // Ground nobody can walk on steps back.
      const off = Math.abs(x - centre[r]);
      const shade = light * (1 - 0.34 * smoothstep(CORRIDOR - 5, CORRIDOR + 6, off));
      const i = (line + c) * 4;
      image.data[i] = rgb[0] * shade;
      image.data[i + 1] = rgb[1] * shade;
      image.data[i + 2] = rgb[2] * (shade + (1 - shade) * 0.22);
      image.data[i + 3] = 255;
    }
    yield;
  }
  small.g.putImageData(image, 0, 0);

  const big = newCanvas(frame.width, frame.height);
  const { g } = big;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  // Sample centres sit on the grid lines, half a cell outside the picture's edge.
  const cell = STEP * frame.scale;
  g.drawImage(small.canvas, -cell / 2, pictureY(frame, frame.zBottom + (rows - 1) * STEP) - cell / 2, cols * cell, rows * cell);
  small.canvas.width = small.canvas.height = 0;
  yield;

  yield* water(g, frame, source, landmarks);
  yield* growth(g, frame, plan, source);

  const trailStep = 4;
  const goal = plan.length - 13;
  const trail = new Float32Array(Math.floor(goal / trailStep) + 2);
  for (let i = 0; i < trail.length; i++) trail[i] = source.centreX(Math.min(goal, i * trailStep));
  g.lineJoin = g.lineCap = 'round';
  for (const [width, colour] of [[5.6, 'rgba(34, 24, 14, 0.62)'], [3.1, '#fbeec9']] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width * frame.scale;
    g.beginPath();
    for (let i = 0; i < trail.length; i++) {
      const px = pictureX(frame, trail[i]);
      const py = pictureY(frame, Math.min(goal, i * trailStep));
      if (i) g.lineTo(px, py);
      else g.moveTo(px, py);
    }
    g.stroke();
  }
  out.painted = { ...frame, canvas: big.canvas, trail, trailStep };
}

/** Samples 4 m apart miss what lies between them: without this the walls come out as gravel. */
function soften(h: Float32Array, cols: number, rows: number): void {
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < rows; r++) {
      let before = h[r * cols];
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const here = h[i];
        h[i] = (before + 2 * here + h[c < cols - 1 ? i + 1 : i]) / 4;
        before = here;
      }
    }
    for (let c = 0; c < cols; c++) {
      let before = h[c];
      for (let r = 0; r < rows; r++) {
        const i = r * cols + c;
        const here = h[i];
        h[i] = (before + 2 * here + h[r < rows - 1 ? i + cols : i]) / 4;
        before = here;
      }
    }
  }
}

function mixInto(rgb: number[], to: Rgb, t: number): void {
  for (let k = 0; k < 3; k++) rgb[k] += (to[k] - rgb[k]) * t;
}

function* water(g: Picture['g'], frame: PictureFrame, source: GroundSource, landmarks: readonly Landmark[]): Generator<void> {
  // The river as one ribbon: both banks are looked up row by row.
  const spans: { z: number; a: number; b: number }[][] = [];
  let open: { z: number; a: number; b: number }[] | null = null;
  const reach = 34;
  for (let z = frame.zBottom; z <= frame.zTop; z += STEP) {
    const cx = source.centreX(z);
    let a = Infinity;
    let b = -Infinity;
    for (let u = -reach; u <= reach; u += 1.5) {
      if (source.waterDepthAt(cx + u, z) <= 0.03) continue;
      if (u < a) a = u;
      if (u > b) b = u;
    }
    if (b < a) open = null;
    else {
      if (!open) spans.push((open = []));
      open.push({ z, a: cx + a - 0.8, b: cx + b + 0.8 });
    }
    yield;
  }
  g.lineJoin = 'round';
  for (const river of spans) {
    g.beginPath();
    river.forEach((p, i) => (i ? g.lineTo(pictureX(frame, p.a), pictureY(frame, p.z)) : g.moveTo(pictureX(frame, p.a), pictureY(frame, p.z))));
    for (let i = river.length - 1; i >= 0; i--) g.lineTo(pictureX(frame, river[i].b), pictureY(frame, river[i].z));
    g.closePath();
    g.strokeStyle = 'rgba(18, 48, 74, 0.7)';
    g.lineWidth = 2.4 * frame.scale;
    g.stroke();
    g.fillStyle = '#4f9fce';
    g.fill();
    yield;
  }
  for (const lake of landmarks) {
    if (lake.kind !== 'lake') continue;
    const px = pictureX(frame, lake.x);
    const py = pictureY(frame, lake.z);
    const r = lake.radius * frame.scale;
    g.strokeStyle = 'rgba(28, 74, 104, 0.75)';
    g.fillStyle = 'rgba(126, 190, 220, 0.55)';
    g.lineWidth = 1.5 * frame.scale;
    g.beginPath();
    g.arc(px, py, r, 0, 6.284);
    g.fill();
    g.stroke();
    // Cracks.
    g.strokeStyle = 'rgba(240, 250, 255, 0.85)';
    g.lineWidth = 0.7 * frame.scale;
    g.beginPath();
    for (const [x0, y0, x1, y1, x2, y2] of [[-0.6, -0.3, 0, 0.1, 0.5, -0.2], [0, 0.1, -0.1, 0.6, 0.2, 0.8], [0, 0.1, 0.1, -0.4, -0.1, -0.7]]) {
      g.moveTo(px + x0 * r, py + y0 * r);
      g.lineTo(px + x1 * r, py + y1 * r);
      g.lineTo(px + x2 * r, py + y2 * r);
    }
    g.stroke();
    yield;
  }
}

/** Trees, stones and snow humps from above. Decoration: it does not say where a single tree stands. */
function* growth(g: Picture['g'], frame: PictureFrame, plan: RunPlan, source: GroundSource): Generator<void> {
  const rng = new Rng(plan.seed).fork('map');
  const dot = (x: number, z: number, r: number, body: string, top: string) => {
    const px = pictureX(frame, x);
    const py = pictureY(frame, z);
    const s = r * frame.scale;
    g.fillStyle = 'rgba(8, 16, 14, 0.34)';
    g.beginPath();
    g.arc(px + s * 0.4, py + s * 0.4, s, 0, 6.284);
    g.fill();
    g.fillStyle = body;
    g.beginPath();
    g.arc(px, py, s, 0, 6.284);
    g.fill();
    g.fillStyle = top;
    g.beginPath();
    g.arc(px - s * 0.28, py - s * 0.28, s * 0.45, 0, 6.284);
    g.fill();
  };
  for (const stage of plan.stages) {
    const count = stage.biome === 'forest' ? 260 : stage.biome === 'valley' ? 90 : 70;
    for (let i = 0; i < count; i++) {
      const z = rng.range(stage.zStart, stage.zEnd);
      const side = rng.chance(0.5) ? 1 : -1;
      const u = rng.range(9, 74);
      const size = rng.range(0.75, 1.25);
      const x = source.centreX(z) + side * u;
      if (source.waterDepthAt(x, z) > 0 || source.surfaceAt(x, z) === 'ice') continue;
      if (stage.biome === 'forest') dot(x, z, 2.5 * size, '#2c5a40', '#4d8a62');
      else if (stage.biome === 'valley') {
        if (i % 3) dot(x, z, 2.1 * size, '#4a7440', '#7ba65e');
        else dot(x, z, 1.4 * size, '#7d7a70', '#a5a196');
      } else if (stage.biome === 'ruins') dot(x, z, 1.5 * size, '#8a7a60', '#bda988');
      else dot(x, z, 1.9 * size, '#a8c3d4', '#f2f8fc');
      if (i % 12 === 11) yield;
    }
  }
}

/** Runs steps until the time is up. True when all is done. */
export function runSlice(work: Iterator<void>, ms: number, now: () => number = () => performance.now()): boolean {
  const end = now() + ms;
  do {
    if (work.next().done) return true;
  } while (now() < end);
  return false;
}
