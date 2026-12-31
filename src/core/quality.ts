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
  if (isPhoneOrTablet()) {
    // Memory and core counts say nothing about a phone's graphics chip: an 8 GB, 8-core
    // phone can have a slow one. Phones start on low; the renderer raises the quality
    // itself only after it has measured spare time (see RenderApi.setAutoQuality).
    return 'low';
  }
  // Nor do they about a desktop's: an office machine has both and draws in its processor. Desktops
  // start in the middle, which looks good at once, and climb when they prove they can.
  return memory < 4 || cores < 4 ? 'low' : 'medium';
}

export function isPhoneOrTablet(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return true;
  // iPadOS reports itself as a Mac with a touch screen.
  return navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent);
}
