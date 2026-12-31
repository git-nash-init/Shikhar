/**
 * Single-scattering atmosphere evaluated on the CPU into a tiny panorama.
 *
 * The sky away from the sun is very smooth, so 32 x 32 directions are enough:
 * u is the azimuth from the sun (0..180 degrees, the sky is symmetric), v is
 * the square root of the sine of the elevation (more rows near the horizon).
 * RGB holds Rayleigh plus an approximate multiple-scattering term; A holds the
 * Mie in-scattering amount, to which the sky shader applies the sharp phase
 * function itself. About one millisecond per evaluation, only run when the sun
 * moves.
 */
import type { Direction } from './sun';

export const SKY_WIDTH = 32;
export const SKY_HEIGHT = 32;

const EARTH = 6_360_000;
const TOP = 6_420_000;
/** The expedition starts high up, which is what makes the zenith a deep blue. */
const OBSERVER = EARTH + 3600;
const BETA_R = [5.8e-6, 13.5e-6, 33.1e-6];
const BETA_M = 5e-6;
const BETA_O = [0.65e-6, 1.88e-6, 0.085e-6];
const H_R = 8000;
const H_M = 1200;
const VIEW_STEPS = 14;
const SUN_LEVELS = 24;

const depthTable = new Float64Array(SUN_LEVELS * 3);

function raySphere(height: number, cosZenith: number, radius: number): number {
  const b = height * cosZenith;
  const c = height * height - radius * radius;
  const d = b * b - c;
  return d < 0 ? 0 : -b + Math.sqrt(d);
}

/** Optical depths (Rayleigh, Mie, ozone) from a height towards a direction. */
function opticalDepth(height: number, cosZenith: number, out: Float64Array, offset: number): void {
  // Grazing rays that would dip into the ground are lifted: the terminator stays soft.
  const horizon = -Math.sqrt(Math.max(0, 1 - (EARTH / height) ** 2));
  const mu = Math.max(cosZenith, horizon + 0.004);
  const length = raySphere(height, mu, TOP);
  const steps = 24;
  let r = 0;
  let m = 0;
  let o = 0;
  for (let i = 0; i < steps; i++) {
    // Quadratic spacing: dense near the start, where the air is.
    const t0 = (i / steps) ** 2 * length;
    const t1 = ((i + 1) / steps) ** 2 * length;
    const t = (t0 + t1) * 0.5;
    const h = Math.sqrt(height * height + t * t + 2 * height * t * mu) - EARTH;
    const dt = t1 - t0;
    r += Math.exp(-h / H_R) * dt;
    m += Math.exp(-h / H_M) * dt;
    o += Math.max(0, 1 - Math.abs(h - 25_000) / 15_000) * dt;
  }
  // Below the horizon the planet blocks the sun.
  const blocked = cosZenith < horizon ? 1 + (horizon - cosZenith) * 60 : 1;
  out[offset] = r * blocked;
  out[offset + 1] = m * blocked;
  out[offset + 2] = o * blocked;
}

const scratch = new Float64Array(3);

/** Colour of direct sunlight after crossing the atmosphere, 0..1 per channel. */
export function sunTransmittance(sinElevation: number, out: number[]): number[] {
  opticalDepth(OBSERVER, sinElevation, scratch, 0);
  for (let c = 0; c < 3; c++) {
    out[c] = Math.exp(-(BETA_R[c] * scratch[0] + BETA_M * 1.1 * scratch[1] + BETA_O[c] * scratch[2]));
  }
  return out;
}

/**
 * Fills `out` (SKY_WIDTH * SKY_HEIGHT * 4 floats), or only some of its rows: a sky can be
 * worked out over several frames, starting from row 0 with the same sun. `sun` may be
 * below the horizon.
 */
export function computeSky(sun: Direction, out: Float32Array, from = 0, to = SKY_HEIGHT): void {
  const maxHeight = 60_000;
  if (from === 0) for (let i = 0; i < SUN_LEVELS; i++) {
    const h = (i / (SUN_LEVELS - 1)) ** 2 * maxHeight;
    opticalDepth(EARTH + h + 1, sun.y, depthTable, i * 3);
  }
  const sunHorizontal = Math.sqrt(Math.max(0, 1 - sun.y * sun.y));
  for (let row = from; row < to; row++) {
    const v = row / (SKY_HEIGHT - 1);
    const mu = Math.max(0.004, v * v);
    const horizontal = Math.sqrt(1 - mu * mu);
    const length = raySphere(OBSERVER, mu, TOP);
    for (let col = 0; col < SKY_WIDTH; col++) {
      const azimuth = (col / (SKY_WIDTH - 1)) * Math.PI;
      const cosTheta = mu * sun.y + horizontal * sunHorizontal * Math.cos(azimuth);
      const phaseR = 0.0597 * (1 + cosTheta * cosTheta);
      let depthR = 0;
      let depthM = 0;
      let depthO = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      let mie = 0;
      for (let s = 0; s < VIEW_STEPS; s++) {
        const t0 = (s / VIEW_STEPS) ** 2 * length;
        const t1 = ((s + 1) / VIEW_STEPS) ** 2 * length;
        const t = (t0 + t1) * 0.5;
        const dt = t1 - t0;
        const h = Math.sqrt(OBSERVER * OBSERVER + t * t + 2 * OBSERVER * t * mu) - EARTH;
        const densityR = Math.exp(-h / H_R) * dt;
        const densityM = Math.exp(-h / H_M) * dt;
        depthR += densityR;
        depthM += densityM;
        depthO += Math.max(0, 1 - Math.abs(h - 25_000) / 15_000) * dt;
        const level = Math.min(SUN_LEVELS - 1.001, Math.sqrt(Math.max(0, h) / maxHeight) * (SUN_LEVELS - 1));
        const index = Math.floor(level);
        const f = level - index;
        const a = index * 3;
        const sunR = depthTable[a] + (depthTable[a + 3] - depthTable[a]) * f;
        const sunM = depthTable[a + 1] + (depthTable[a + 4] - depthTable[a + 1]) * f;
        const sunO = depthTable[a + 2] + (depthTable[a + 5] - depthTable[a + 2]) * f;
        const mieDepth = BETA_M * 1.1 * (depthM + sunM);
        const tr = Math.exp(-(BETA_R[0] * (depthR + sunR) + mieDepth + BETA_O[0] * (depthO + sunO)));
        const tg = Math.exp(-(BETA_R[1] * (depthR + sunR) + mieDepth + BETA_O[1] * (depthO + sunO)));
        const tb = Math.exp(-(BETA_R[2] * (depthR + sunR) + mieDepth + BETA_O[2] * (depthO + sunO)));
        // Second bounce: light already scattered once arrives from everywhere.
        const phase = phaseR + 0.035;
        red += densityR * tr * phase;
        green += densityR * tg * phase;
        blue += densityR * tb * phase;
        mie += densityM * (tr + tg + tb) * 0.3333;
      }
      const o = (row * SKY_WIDTH + col) * 4;
      out[o] = red * BETA_R[0];
      out[o + 1] = green * BETA_R[1];
      out[o + 2] = blue * BETA_R[2];
      out[o + 3] = mie * BETA_M;
    }
  }
}

/** Reads the panorama for a direction, with `out` receiving rgb. */
export function sampleSky(sky: Float32Array, sinElevation: number, azimuthFromSun: number, out: number[]): number[] {
  const y = Math.sqrt(Math.max(0, Math.min(1, sinElevation))) * (SKY_HEIGHT - 1);
  const x = (Math.min(Math.PI, Math.abs(azimuthFromSun)) / Math.PI) * (SKY_WIDTH - 1);
  const x0 = Math.min(SKY_WIDTH - 2, Math.floor(x));
  const y0 = Math.min(SKY_HEIGHT - 2, Math.floor(y));
  const fx = x - x0;
  const fy = y - y0;
  for (let c = 0; c < 3; c++) {
    const a = sky[(y0 * SKY_WIDTH + x0) * 4 + c];
    const b = sky[(y0 * SKY_WIDTH + x0 + 1) * 4 + c];
    const d = sky[((y0 + 1) * SKY_WIDTH + x0) * 4 + c];
    const e = sky[((y0 + 1) * SKY_WIDTH + x0 + 1) * 4 + c];
    out[c] = (a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
  }
  return out;
}
