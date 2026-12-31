/** What each quality tier runs. Pure data so tests and docs can read it. */
import type { QualityTier, RealismLayer } from '../core/types';

export type LayerMode = 'off' | 'reduced' | 'full';

export interface TierConfig {
  /** MSAA samples of the scene target. */
  samples: number;
  shadow: {
    cascades: 1 | 2;
    mapSize: number;
    /** Half-size of the single map in metres (one cascade) or the reach of the last cascade. */
    reach: number;
    /** Filter selector read by the shadow chunk: 0 = 1 tap, 1 = 4 taps (3x3), 3 = 9 taps (5x5). */
    radius: number;
  };
  /** Planar reflection size as a fraction of the internal resolution; 0 disables it. */
  reflectionScale: number;
  reflectionFar: number;
  /** Light-shaft (and occlusion) buffer size as a fraction of the internal resolution; 0 disables it. */
  auxScale: number;
  shaftTaps: number;
  screenSpaceAO: boolean;
  blurTaps: number;
  burstParticles: number;
  ambientParticles: number;
  /** Share of the large mist sprites that is drawn. */
  wisps: number;
  anisotropy: number;
  /** Scanned surfaces: pixels per side of the colour and of the normal/roughness/occlusion arrays. */
  photo: { color: number; data: number; anisotropy: number };
  /** Width of a sky picture in pixels. */
  skyWidth: number;
  /** Steps of the march through the shadow map that draws sunbeams; 0 disables it. */
  beamSteps: number;
  /** Glow around fire, sun glints and bright snow: a small blurred copy of the brightest parts. */
  bloom: boolean;
  /**
   * full: two blended projections, turned copies against repetition, grain close up.
   * reduced: one projection and at most two soils per pixel.
   * lite: its own shaders with a fixed small number of texture fetches (see liteShaders.ts).
   */
  surfaces: 'lite' | 'reduced' | 'full';
  /** The shadow map is drawn every this many frames; its matrix stays with it, so nothing slides. */
  shadowEvery: number;
  /** The mirror is drawn every this many frames. */
  mirrorEvery: number;
  /** Face size of the reflected surroundings, their filter taps, and seconds between two refreshes. */
  env: { size: number; taps: number; every: number };
}

export const TIERS: Record<QualityTier, TierConfig> = {
  low: {
    samples: 0,
    shadow: { cascades: 1, mapSize: 1024, reach: 30, radius: 0 },
    reflectionScale: 0,
    reflectionFar: 0,
    auxScale: 0,
    shaftTaps: 0,
    screenSpaceAO: false,
    blurTaps: 0,
    burstParticles: 384,
    ambientParticles: 320,
    wisps: 0.4,
    anisotropy: 1,
    photo: { color: 512, data: 256, anisotropy: 2 },
    skyWidth: 2048,
    beamSteps: 0,
    bloom: false,
    surfaces: 'lite',
    shadowEvery: 2,
    mirrorEvery: 1,
    env: { size: 64, taps: 16, every: 4 },
  },
  medium: {
    samples: 2,
    shadow: { cascades: 1, mapSize: 2048, reach: 46, radius: 1 },
    reflectionScale: 0.34,
    reflectionFar: 120,
    auxScale: 0.25,
    shaftTaps: 8,
    screenSpaceAO: false,
    blurTaps: 6,
    burstParticles: 640,
    ambientParticles: 640,
    wisps: 0.6,
    anisotropy: 2,
    photo: { color: 512, data: 512, anisotropy: 4 },
    skyWidth: 2048,
    beamSteps: 5,
    bloom: true,
    surfaces: 'reduced',
    shadowEvery: 1,
    mirrorEvery: 2,
    env: { size: 128, taps: 32, every: 1.5 },
  },
  high: {
    samples: 4,
    shadow: { cascades: 2, mapSize: 1536, reach: 100, radius: 2 },
    reflectionScale: 0.5,
    reflectionFar: 220,
    auxScale: 0.5,
    shaftTaps: 18,
    screenSpaceAO: true,
    blurTaps: 8,
    burstParticles: 1536,
    ambientParticles: 1600,
    wisps: 1,
    anisotropy: 4,
    photo: { color: 1024, data: 512, anisotropy: 8 },
    skyWidth: 4096,
    beamSteps: 14,
    bloom: true,
    surfaces: 'full',
    shadowEvery: 1,
    mirrorEvery: 1,
    env: { size: 128, taps: 40, every: 0.7 },
  },
};

const ALL_FULL: Record<RealismLayer, LayerMode> = {
  proceduralNoise: 'full',
  normalMaps: 'full',
  roughnessMaps: 'full',
  ambientOcclusion: 'full',
  hdriSky: 'full',
  softShadows: 'full',
  planarReflection: 'full',
  subsurfaceScattering: 'full',
  particles: 'full',
  volumetricLight: 'full',
  motionBlur: 'full',
  colorGrade: 'full',
};

export const LAYER_MODES: Record<QualityTier, Record<RealismLayer, LayerMode>> = {
  low: {
    ...ALL_FULL,
    // Baked occlusion only.
    ambientOcclusion: 'reduced',
    softShadows: 'reduced',
    // Environment-map reflection only.
    planarReflection: 'off',
    particles: 'reduced',
    // Height fog with sun glow, no screen-space shafts.
    volumetricLight: 'reduced',
    motionBlur: 'off',
  },
  medium: { ...ALL_FULL, ambientOcclusion: 'reduced', particles: 'reduced' },
  high: ALL_FULL,
};
