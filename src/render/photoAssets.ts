/** Written by scripts/fetch-assets.mjs. Do not edit by hand. */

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
  { name: 'meadow', mean: [0.2939, 0.2482, 0.1133], rough: 0.934, metres: 2.6 },
  { name: 'forest', mean: [0.213, 0.1334, 0.081], rough: 0.757, metres: 2.6 },
  { name: 'trail', mean: [0.2956, 0.224, 0.1553], rough: 0.647, metres: 2.4 },
  { name: 'pebbles', mean: [0.2286, 0.1954, 0.1594], rough: 0.807, metres: 2.2 },
  { name: 'cliff', mean: [0.1247, 0.1019, 0.0802], rough: 0.889, metres: 6.5 },
  { name: 'boulder', mean: [0.2935, 0.2719, 0.2449], rough: 0.879, metres: 3.2 },
  { name: 'snow', mean: [0.379, 0.3787, 0.3848], rough: 0.799, metres: 3.4 },
  { name: 'packed', mean: [0.4833, 0.4748, 0.4702], rough: 0.935, metres: 2.4 },
  { name: 'bark', mean: [0.1208, 0.1045, 0.0739], rough: 0.9, metres: 1.5 },
  { name: 'planks', mean: [0.115, 0.0756, 0.0502], rough: 0.652, metres: 1.9 },
  { name: 'masonry', mean: [0.2691, 0.2306, 0.1689], rough: 0.52, metres: 2.6 },
] as const satisfies readonly PhotoSurface[];

export const PHOTO_SKIES = [
  { name: 'day', sunU: 0.5947, sunElevation: 0.8406, mean: [0.8391, 0.9989, 1.4847], horizon: [0.8569, 0.9096, 1.1254] },
  { name: 'golden', sunU: 0.6064, sunElevation: 0.1411, mean: [0.8568, 1.0152, 1.2715], horizon: [0.8693, 0.8931, 0.9133] },
  { name: 'dusk', sunU: 0.6006, sunElevation: 0.043, mean: [1.0911, 0.9543, 1.1848], horizon: [0.9984, 0.7469, 0.6861] },
  { name: 'overcast', sunU: 0.4678, sunElevation: 0.6075, mean: [1.0106, 0.9973, 0.9955], horizon: [0.576, 0.5595, 0.5422] },
  { name: 'night', sunU: 0.6, sunElevation: 0.0471, mean: [0.9659, 1.0103, 0.9985], horizon: [0.688, 0.6925, 0.6348] },
] as const satisfies readonly PhotoSky[];
