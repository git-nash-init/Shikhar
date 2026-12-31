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

/** Replays a CSS animation held by a class (one reflow). */
export function replay(element: HTMLElement, className = 'is-on'): void {
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}
