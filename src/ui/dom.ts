import { icon, type IconName } from './icons';

export type Child = Node | string | null | undefined | false;

/** Tiny element builder. Text is always set as text, never as markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  for (const child of children) if (child || child === '') element.append(child);
  return element;
}

export function iconEl(name: IconName, className = ''): HTMLElement {
  const span = h('span', 'sk-ic');
  span.innerHTML = icon(name, className);
  return span;
}

/** Writes text only when it changes. */
export function textSetter(element: Element): (value: string) => void {
  let last: string | null = null;
  return (value) => {
    if (value === last) return;
    last = value;
    element.textContent = value;
  };
}

export function classToggler(element: Element, name: string): (on: boolean) => void {
  let last: boolean | null = null;
  return (on) => {
    if (on === last) return;
    last = on;
    element.classList.toggle(name, on);
  };
}

/** Moves something along x by a whole-number share of its size (0..100); writes only on a change. */
export function fillSetter(element: HTMLElement): (percent: number) => void {
  let last = -1;
  return (percent) => {
    if (percent === last) return;
    last = percent;
    element.style.transform = `scaleX(${percent / 100})`;
  };
}

export function styleSetter(element: HTMLElement | SVGElement, property: string): (value: string) => void {
  let last: string | null = null;
  return (value) => {
    if (value === last) return;
    last = value;
    element.style.setProperty(property, value);
  };
}

/** Attribute writer that skips repeats. */
export function attrSetter(element: Element, name: string): (value: string) => void {
  let last: string | null = null;
  return (value) => {
    if (value === last) return;
    last = value;
    element.setAttribute(name, value);
  };
}

/**
 * A short animation that can be played again and again. Uses the animation API rather than a
 * class, so a replay needs no forced layout. Keep the keyframes to transform and opacity.
 */
export function moment(element: Element, frames: Keyframe[], duration: number, easing = 'ease-out'): () => void {
  let animation: Animation | null = null;
  return () => {
    if (typeof element.animate !== 'function') return;
    if (animation) {
      animation.currentTime = 0;
      animation.play();
    } else animation = element.animate(frames, { duration, easing });
  };
}
