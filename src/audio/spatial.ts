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
