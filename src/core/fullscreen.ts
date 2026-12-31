/**
 * Web only: go full screen in landscape on the player's first tap.
 *
 * A browser never lets a page enter full screen by itself; it has to follow a tap or a
 * key press. So the first touch anywhere does it, and the orientation is locked to
 * landscape where the browser allows that (Android Chrome does, once full screen).
 * A player who leaves full screen is not pushed back into it; `enterFullscreen()` is
 * there for a button. Inside another page's frame (the portfolio) nothing is done.
 */
type LockableOrientation = ScreenOrientation & { lock?: (orientation: string) => Promise<void> };

let declined = false;

export function fullscreenSupported(): boolean {
  return typeof document !== 'undefined' && typeof document.documentElement.requestFullscreen === 'function' && document.fullscreenEnabled !== false;
}

export function isFullscreen(): boolean {
  return typeof document !== 'undefined' && document.fullscreenElement !== null;
}

/** Enters full screen and asks for landscape. Must be called from a tap or key handler. */
export async function enterFullscreen(): Promise<boolean> {
  if (!fullscreenSupported()) return false;
  try {
    if (!isFullscreen()) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    declined = false;
    try {
      await (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape');
    } catch {
      // Desktop browsers and iOS refuse the lock; the interface shows a rotate hint instead.
    }
    return true;
  } catch {
    return false;
  }
}

export async function exitFullscreen(): Promise<void> {
  declined = true;
  try {
    if (isFullscreen()) await document.exitFullscreen();
  } catch {
    // Already out.
  }
}

/** Arms the automatic full screen on touch devices. Does nothing in the Android app or in a frame. */
export function startAutoFullscreen(opts: { native: boolean }): void {
  if (opts.native || typeof window === 'undefined' || window.parent !== window) return;
  if (!fullscreenSupported()) return;
  const touch = window.matchMedia?.('(pointer: coarse)').matches === true;
  if (!touch) return;
  let wasFullscreen = false;
  document.addEventListener('fullscreenchange', () => {
    // Leaving on purpose (back gesture, Esc) is respected for the rest of the visit.
    if (wasFullscreen && !isFullscreen()) declined = true;
    wasFullscreen = isFullscreen();
  });
  const onTap = () => {
    if (declined || isFullscreen()) return;
    void enterFullscreen();
  };
  // pointerup and click both count as a user gesture; touchend covers older WebViews.
  window.addEventListener('pointerup', onTap, { passive: true });
  window.addEventListener('touchend', onTap, { passive: true });
}
