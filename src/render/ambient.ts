/**
 * The light of the surroundings as three colours: an average, a part that grows with
 * how far a surface faces up, and a part that grows towards the sun. Stands in for the
 * environment map on the low tier, where a lookup per pixel is too dear.
 */
import type { EnvironmentModel } from './environment';
import { G, globals } from './shared';

/** Cosine-weighted average over the upper half of `exp( -k y )`. */
export function hazeShare(k: number): number {
  return k < 1e-3 ? 1 : (2 * (1 - (1 + k) * Math.exp(-k))) / (k * k);
}

/** Writes the three colours. `gain` is the factor the environment map would be shown with. */
export function updateAmbient(env: EnvironmentModel, sunHeight: number, hazeFalloff: number, veil: number, gain: number, lightScale: number, on: boolean): void {
  const haze = Math.min(1, hazeShare(hazeFalloff) * (0.62 + 0.38 * veil) + env.mist * 0.5);
  const up = Math.max(sunHeight, 0);
  const snowy = env.glacier;
  // Low sun and clear air: the side towards it is much brighter than the rest of the sky.
  const towards = (0.1 + 0.16 * (1 - Math.min(1, up * 2.5))) * (1 - env.overcast * 0.85) * (1 - env.night * 0.8);
  for (let c = 0; c < 3; c++) {
    const above = env.skyTint[c] + (env.fogColor[c] - env.skyTint[c]) * haze;
    const key = env.keyColor[c] * env.keyIntensity * up;
    const bounce = c === 0 ? 0.3 + 0.12 * snowy : c === 1 ? 0.27 + 0.19 * snowy : 0.19 + 0.33 * snowy;
    // What the environment map holds below the horizon, plus the light sunlit ground throws back.
    const below = env.ground[c] * (key / Math.PI + env.skyTint[c]) * gain + (key * bounce) / Math.PI;
    const top = above * gain;
    const scale = on ? lightScale : 0;
    globals[G.around + c] = ((top + below) / 2) * scale;
    globals[G.up + c] = ((top - below) / 2) * scale;
    globals[G.towards + c] = above * gain * towards * scale;
  }
}
