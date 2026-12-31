/** Pure maths for positioned sounds and for dropping repeated triggers. No Web Audio here. */

export interface Placement {
  /** 0..1 loudness after distance roll-off. */
  gain: number;
  /** -1 left .. 1 right. */
  pan: number;
  distance: number;
}

/**
 * Inverse-distance roll-off from a listener, faded to silence at `maxDistance`,
 * with a stereo pan from the listener's right vector.
 */
export function place(
  out: Placement,
  lx: number,
  ly: number,
  lz: number,
  rightX: number,
  rightY: number,
  rightZ: number,
  sx: number,
  sy: number,
  sz: number,
  refDistance = 8,
  maxDistance = 90,
): Placement {
  const dx = sx - lx;
  const dy = sy - ly;
  const dz = sz - lz;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!Number.isFinite(distance)) {
    out.gain = 1;
    out.pan = 0;
    out.distance = 0;
    return out;
  }
  const rolloff = distance <= refDistance ? 1 : refDistance / (refDistance + 0.8 * (distance - refDistance));
  const fadeStart = maxDistance * 0.7;
  const fade = distance <= fadeStart ? 1 : Math.max(0, (maxDistance - distance) / (maxDistance - fadeStart));
  const rightLength = Math.hypot(rightX, rightY, rightZ) || 1;
  const side = distance > 1e-6 ? (dx * rightX + dy * rightY + dz * rightZ) / (distance * rightLength) : 0;
  // A source almost on top of the listener should not jump from ear to ear.
  const width = Math.min(1, distance / 4) * 0.85;
  out.gain = rolloff * fade;
  out.pan = Math.max(-1, Math.min(1, side)) * width;
  out.distance = distance;
  return out;
}

/** Rejects a key that was already accepted less than `window` seconds ago. */
export class Deduper {
  private last = new Map<string, number>();

  constructor(private window = 0.04) {}

  accept(key: string, now: number, window = this.window): boolean {
    const previous = this.last.get(key);
    if (previous !== undefined && now - previous < window && now >= previous) return false;
    this.last.set(key, now);
    return true;
  }

  clear(): void {
    this.last.clear();
  }
}

/** Low-pass for a sound heard from afar or from behind rock, Hz; 0 for none. */
export function airCutoff(distance: number, refDistance: number, occluded: boolean): number {
  const far = distance > refDistance ? Math.max(1500, 16000 / (1 + (distance - refDistance) / 18)) : 0;
  if (!occluded) return far;
  return far > 0 ? Math.min(900, far) : 900;
}

/** True when the ground rises into the straight line between listener and source. */
export function blocked(
  heightAt: (x: number, z: number) => number,
  lx: number,
  ly: number,
  lz: number,
  sx: number,
  sy: number,
  sz: number,
): boolean {
  for (let i = 1; i <= 3; i++) {
    const k = i / 4;
    if (heightAt(lx + (sx - lx) * k, lz + (sz - lz) * k) > ly + (sy + 1 - ly) * k + 0.3) return true;
  }
  return false;
}
