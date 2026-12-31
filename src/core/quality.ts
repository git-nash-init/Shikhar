import type { QualityTier } from './types';

/**
 * First guess at a quality tier from what the browser reports. The renderer
 * refines this at runtime (dynamic resolution, stepping down when frames are
 * slow); this only picks a sensible starting point.
 */
export function detectTier(): QualityTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const memory = nav.deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  if (!mobile) return memory >= 8 && cores >= 8 ? 'high' : 'medium';
  if (memory <= 4 || cores <= 4) return 'low';
  if (memory >= 8 && cores >= 8) return 'high';
  return 'medium';
}
