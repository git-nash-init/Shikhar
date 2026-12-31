/** Where the sun and moon stand for a given hour. +Z is the direction of travel. */
import { clamp, smoothstep } from '../core/noise';

export interface Direction {
  x: number;
  y: number;
  z: number;
}

const MAX_ELEVATION = (54 * Math.PI) / 180;

/** Sine of the true sun elevation; negative at night. */
export function sunElevationSin(hour: number): number {
  return Math.sin(((hour - 6) / 12) * Math.PI) * Math.sin(MAX_ELEVATION);
}

/**
 * Azimuth from +Z towards -X. The sun rises on the +X side a little behind the
 * hero, crosses ahead at noon and sets ahead on the -X side, so from morning to
 * evening the light rakes across the valley instead of along it.
 */
export function sunAzimuth(hour: number): number {
  return ((-110 + ((hour - 6) / 12) * 165) * Math.PI) / 180;
}

function fromAngles(sinElevation: number, azimuth: number, out: Direction): void {
  const horizontal = Math.sqrt(Math.max(0, 1 - sinElevation * sinElevation));
  out.x = -Math.sin(azimuth) * horizontal;
  out.y = sinElevation;
  out.z = Math.cos(azimuth) * horizontal;
}

/** True sun position, below the horizon at night. */
export function sunDirectionAt(hour: number, out: Direction): void {
  fromAngles(sunElevationSin(hour), sunAzimuth(hour), out);
}

/** The moon keeps to the other half of the day and never gets low, so nights stay readable. */
export function moonDirectionAt(hour: number, out: Direction): void {
  const night = (((hour - 18) % 24) + 24) % 24;
  const t = clamp(night / 12, 0, 1);
  fromAngles(Math.sin(((28 + 26 * Math.sin(t * Math.PI)) * Math.PI) / 180), ((70 - t * 140) * Math.PI) / 180, out);
}

export interface KeyLight {
  /** 0 = moonlight, 1 = sunlight. */
  day: number;
  /** 0..1 brightness; touches zero when the key light switches from sun to moon. */
  strength: number;
}

/**
 * Direction of the light that casts shadows. The sun is lifted a few degrees
 * near the horizon so shadows stay finite.
 */
export function keyLightAt(hour: number, out: Direction): KeyLight {
  const elevation = sunElevationSin(hour);
  if (elevation > -0.05) {
    sunDirectionAt(hour, out);
    const lifted = Math.max(elevation, 0.11);
    const scale = Math.sqrt((1 - lifted * lifted) / Math.max(1e-6, out.x * out.x + out.z * out.z));
    out.x *= scale;
    out.z *= scale;
    out.y = lifted;
    return { day: 1, strength: smoothstep(-0.05, 0.12, elevation) };
  }
  moonDirectionAt(hour, out);
  return { day: 0, strength: smoothstep(-0.05, -0.2, elevation) };
}
