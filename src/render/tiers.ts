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
  anisotropy: number;
  /** Scanned surfaces: pixels per side of the colour and of the normal/roughness/occlusion arrays. */
  photo: { color: number; data: number; anisotropy: number };
  /** Width of a sky picture in pixels. */
  skyWidth: number;
  /** Steps of the march through the shadow map that draws sunbeams; 0 disables it. */
  beamSteps: number;
  /** Glow around fire, sun glints and bright snow: a small blurred copy of the brightest parts. */
  bloom: boolean;
  /** One detail fetch per surface instead of two blended projections. */
  cheapMaterials: boolean;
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
    anisotropy: 1,
    photo: { color: 512, data: 256, anisotropy: 2 },
    skyWidth: 2048,
    beamSteps: 0,
    bloom: false,
    cheapMaterials: true,
  },
  medium: {
    samples: 2,
    shadow: { cascades: 1, mapSize: 2048, reach: 46, radius: 1 },
    reflectionScale: 0.5,
    reflectionFar: 120,
    auxScale: 0.25,
    shaftTaps: 12,
    screenSpaceAO: false,
    blurTaps: 6,
    burstParticles: 768,
    ambientParticles: 800,
    anisotropy: 2,
    photo: { color: 512, data: 512, anisotropy: 4 },
    skyWidth: 2048,
    beamSteps: 8,
    bloom: true,
    cheapMaterials: false,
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
    anisotropy: 4,
    photo: { color: 1024, data: 512, anisotropy: 8 },
    skyWidth: 4096,
    beamSteps: 14,
    bloom: true,
    cheapMaterials: false,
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
