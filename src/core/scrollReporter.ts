/**
 * Reports scroll direction to a parent page when the game is shown inside a
 * frame (the owner's portfolio "Time Machine"). Does nothing when the game is
 * the top-level page, which includes the Android app.
 */
export function startScrollReporter(): void {
  if (window.parent === window) return;
  const last = new WeakMap<object, number>();
  last.set(document, window.scrollY);
  window.addEventListener(
    'scroll',
    (event) => {
      const target = event.target as (Document | Element) | null;
      if (!target) return;
      const y = target === document ? window.scrollY : (target as Element).scrollTop;
      if (typeof y !== 'number') return;
      const before = last.get(target);
      if (before === undefined) {
        last.set(target, y);
        return;
      }
      const moved = y - before;
      if (Math.abs(moved) < 8) return;
      last.set(target, y);
      const dir = moved > 0 ? 'down' : 'up';
      window.parent.postMessage({ type: 'time-machine:scroll', dir }, '*');
    },
    { capture: true, passive: true },
  );
}
