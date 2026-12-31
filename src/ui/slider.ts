/**
 * A row that slides. The browser does the scrolling and the snapping (so it stays smooth
 * while the page is busy); this adds what it lacks: an elastic pull and bounce at both
 * ends, dots, arrow buttons, dragging with a mouse, and "which card is in focus".
 *
 * Nothing here reads layout while the row moves: sizes come from a ResizeObserver, the
 * position from the scroll event.
 */
import { h } from './dom';
import type { Kit } from './kit';
import { restingIndex, rubberBand } from './logic';

export interface SliderOptions {
  items: HTMLElement[];
  className?: string;
  label: string;
  /** 'center' keeps one card in focus, larger than its neighbours; 'start' just pages along. */
  align: 'center' | 'start';
  /** Card in focus when the row first appears. */
  start?: number;
  dots?: boolean;
  arrows?: { prev: string; next: string; prevLabel: string; nextLabel: string };
  /** The row has come to rest on another card (never called for `start`). */
  onSettle?: (index: number) => void;
  /** Another card is passing through focus. */
  onMove?: (index: number) => void;
}

/** Furthest the row follows a finger past its end, px. */
const STRETCH = 84;
const SCROLL_END = typeof window !== 'undefined' && 'onscrollend' in window;

export class Slider {
  readonly element: HTMLElement;
  readonly scroller: HTMLElement;
  index: number;
  private dots: HTMLElement | null = null;
  private prev: HTMLButtonElement | null = null;
  private next: HTMLButtonElement | null = null;
  private settled: number;
  private stops = 1;
  private pitch = 0;
  private width = 0;
  private max = 0;
  private left = 0;
  private speed = 0;
  private lastScroll = 0;
  private quiet = 0;
  /** Finger or mouse button on the row. */
  private touching = false;
  private touchId = -1;
  private touchX = 0;
  private pullFrom: number | null = null;
  private stretch = 0;
  private stretchTo = 0;
  private stretchSpeed = 0;
  private frame = 0;
  private lastFrame = 0;
  private dragged = false;

  constructor(
    private kit: Kit,
    private options: SliderOptions,
  ) {
    const { items, align } = options;
    this.index = this.settled = Math.max(0, Math.min(items.length - 1, options.start ?? 0));
    this.scroller = h('div', `sk-slides ${options.className ?? ''}`, ...items);
    this.scroller.setAttribute('role', 'group');
    this.scroller.setAttribute('aria-label', options.label);
    this.element = h('div', `sk-slider is-${align}`, h('div', 'sk-slider-clip', this.scroller));
    if (options.arrows) {
      const arrow = (step: number, action: string, aria: string, icon: 'back' | 'next') =>
        kit.button({ action, icon, aria, className: `sk-round sk-slider-arrow is-${icon}`, sound: null, onTap: () => this.step(step) });
      this.prev = arrow(-1, options.arrows.prev, options.arrows.prevLabel, 'back');
      this.next = arrow(1, options.arrows.next, options.arrows.nextLabel, 'next');
      this.element.append(this.prev, this.next);
    }
    if (options.dots !== false) {
      this.dots = h('div', 'sk-dots');
      this.dots.setAttribute('aria-hidden', 'true');
      this.element.append(this.dots);
    }
    this.scroller.addEventListener('scroll', this.onScroll, { passive: true });
    if (SCROLL_END) this.scroller.addEventListener('scrollend', this.onRest, { passive: true });
    this.scroller.addEventListener('touchstart', this.onTouch, { passive: true });
    this.scroller.addEventListener('touchmove', this.onTouch, { passive: true });
    this.scroller.addEventListener('touchend', this.onRelease, { passive: true });
    this.scroller.addEventListener('touchcancel', this.onRelease, { passive: true });
    this.scroller.addEventListener('pointerdown', this.onMouseDown);
    this.scroller.addEventListener('click', this.onClick, { capture: true });
    // Fires when the row enters the page and on every resize: the only place sizes are read.
    new ResizeObserver(() => this.measure()).observe(this.scroller);
    this.mark();
  }

  /** Slides to a card. */
  go(index: number, smooth = true): void {
    const to = Math.max(0, Math.min(this.stops - 1, index));
    if (this.pitch === 0) {
      this.index = this.settled = index;
      return;
    }
    this.scroller.scrollTo({ left: Math.min(this.max, to * this.pitch), behavior: smooth && !this.kit.calm ? 'smooth' : 'instant' });
  }

  /** One card on or back; bumps against the end when there is none. */
  step(by: number): void {
    const to = this.index + by;
    if (to < 0 || to >= this.stops) {
      this.bump(by * -9);
      return;
    }
    this.go(to);
  }

  private measure(): void {
    const { scroller, options } = this;
    const width = scroller.clientWidth;
    if (width === 0) {
      // Taken out of the page: the browser forgets the scroll position, we do not.
      this.width = 0;
      return;
    }
    const [first, second] = options.items;
    if (!first) return;
    const pitch = second ? second.offsetLeft - first.offsetLeft : first.offsetWidth;
    this.max = Math.max(0, scroller.scrollWidth - width);
    if (width === this.width && pitch === this.pitch) return;
    this.width = width;
    this.pitch = pitch;
    this.stops = options.align === 'center' ? options.items.length : Math.max(1, Math.ceil(this.max / Math.max(1, pitch) - 0.05) + 1);
    // Hiding the dots gives the row more height, so not from inside the size observer.
    const still = this.max < 2;
    requestAnimationFrame(() => this.element.classList.toggle('is-still-row', still));
    if (this.dots && this.dots.childElementCount !== this.stops) {
      this.dots.replaceChildren(...Array.from({ length: this.stops }, () => h('i')));
    }
    this.index = Math.min(this.index, this.stops - 1);
    this.left = Math.min(this.max, this.index * pitch);
    scroller.scrollTo({ left: this.left, behavior: 'instant' });
    this.mark();
  }

  private mark(): void {
    if (this.dots) {
      const { children } = this.dots;
      for (let i = 0; i < children.length; i++) children[i].classList.toggle('on', i === this.index);
    }
    this.prev?.classList.toggle('is-end', this.index <= 0);
    this.next?.classList.toggle('is-end', this.index >= this.stops - 1);
  }

  private onScroll = (event: Event): void => {
    if (this.pitch === 0) return;
    const left = this.scroller.scrollLeft;
    const now = event.timeStamp;
    const gap = now - this.lastScroll;
    if (gap > 0) this.speed = gap < 120 ? (left - this.left) / gap : 0;
    this.lastScroll = now;
    const before = this.left;
    this.left = left;
    const at = left >= this.max - 1 ? this.stops - 1 : Math.max(0, Math.min(this.stops - 1, Math.round(left / this.pitch)));
    if (at !== this.index) {
      this.index = at;
      this.mark();
      this.kit.tick(0.5);
      this.options.onMove?.(at);
    }
    // A fling that runs into the end carries on a little and comes back.
    if (!this.touching && before !== left && Math.abs(this.speed) > 0.5) {
      if (left <= 0.5) this.bump(-this.speed * 9);
      else if (left >= this.max - 0.5) this.bump(-this.speed * 9);
    }
    if (SCROLL_END) return;
    clearTimeout(this.quiet);
    this.quiet = window.setTimeout(this.onRest, 140);
  };

  private onRest = (): void => {
    if (this.touching || this.pitch === 0) return;
    // A finger that stops, waits and lifts can leave the row between two cards: finish the move.
    const target = Math.min(this.max, this.index * this.pitch);
    if (Math.abs(target - this.left) > 2 && !this.scroller.classList.contains('is-dragging')) this.go(this.index);
    if (this.index === this.settled) return;
    this.settled = this.index;
    this.options.onSettle?.(this.index);
  };

  /** Follows the finger only for what the browser will not scroll: the pull past an end. */
  private onTouch = (event: TouchEvent): void => {
    let touch: Touch | null = null;
    for (let i = 0; i < event.touches.length; i++) if (event.touches[i].identifier === this.touchId) touch = event.touches[i];
    if (event.type === 'touchstart' || !touch) {
      touch = event.targetTouches[0] ?? null;
      if (!touch) return;
      this.touchId = touch.identifier;
      this.touchX = touch.clientX;
      this.touching = true;
      this.pullFrom = null;
      return;
    }
    this.pull(touch.clientX);
  };

  private pull(x: number): void {
    const moving = x - this.touchX;
    this.touchX = x;
    if (this.pullFrom === null) {
      const atStart = this.left <= 0.5 && moving > 0;
      const atEnd = this.left >= this.max - 0.5 && moving < 0;
      if (!atStart && !atEnd) return;
      this.pullFrom = x - moving;
    }
    const past = x - this.pullFrom;
    const outward = this.left <= 0.5 ? past > 0 : past < 0;
    if (!outward) {
      this.pullFrom = null;
      this.stretchTo = 0;
    } else this.stretchTo = this.kit.calm ? 0 : rubberBand(past * 0.6, STRETCH);
    this.animate();
  }

  private onRelease = (event: TouchEvent): void => {
    if (event.touches.length > 0 && Array.from(event.touches).some((t) => t.identifier === this.touchId)) return;
    this.letGo();
  };

  private letGo(): void {
    this.touching = false;
    this.pullFrom = null;
    this.stretchTo = 0;
    this.animate();
    // Lifted without a fling: the row may already be at rest, and then no event follows.
    clearTimeout(this.quiet);
    this.quiet = window.setTimeout(() => performance.now() - this.lastScroll > 120 && this.onRest(), 260);
  }

  /** Gives the row a push (px per frame at 60 Hz); the spring brings it back. */
  private bump(push: number): void {
    if (this.kit.calm || this.stretch !== 0) return;
    this.stretchSpeed = Math.max(-22, Math.min(22, push)) * 60;
    this.animate();
  }

  private animate(): void {
    if (this.frame !== 0) return;
    this.lastFrame = 0;
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    const dt = this.lastFrame ? Math.min(0.034, (now - this.lastFrame) / 1000) : 1 / 60;
    this.lastFrame = now;
    if (this.touching && this.pullFrom !== null) {
      // Chase the finger: its moves may arrive less often than frames.
      this.stretch += (this.stretchTo - this.stretch) * Math.min(1, dt * 28);
      this.stretchSpeed = 0;
    } else {
      // A slightly loose spring: one soft bounce, then still. Two half steps keep it stable.
      for (let i = 0; i < 2; i++) {
        this.stretchSpeed += (-300 * (this.stretch - this.stretchTo) - 21 * this.stretchSpeed) * (dt / 2);
        this.stretch += this.stretchSpeed * (dt / 2);
      }
    }
    const resting = !this.touching && Math.abs(this.stretch) < 0.3 && Math.abs(this.stretchSpeed) < 8;
    if (resting || !this.scroller.isConnected) {
      this.stretch = this.stretchSpeed = 0;
      this.frame = 0;
      this.scroller.style.transform = '';
      return;
    }
    this.scroller.style.transform = `translate3d(${this.stretch.toFixed(1)}px,0,0)`;
    this.frame = requestAnimationFrame(this.tick);
  };

  /** A mouse cannot swipe, so it drags. Fingers and pens are left to the browser. */
  private onMouseDown = (event: PointerEvent): void => {
    this.dragged = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || this.max < 2) return;
    const { scroller } = this;
    const from = event.clientX;
    const origin = this.left;
    let last = event.clientX;
    let lastTime = event.timeStamp;
    let speed = 0;
    this.touching = true;
    this.touchX = from;
    const move = (e: PointerEvent) => {
      if (!this.dragged && Math.abs(e.clientX - from) < 6) return;
      if (!this.dragged) {
        this.dragged = true;
        scroller.classList.add('is-dragging');
      }
      const gap = e.timeStamp - lastTime;
      if (gap > 0) speed = (last - e.clientX) / gap;
      last = e.clientX;
      lastTime = e.timeStamp;
      scroller.scrollLeft = origin + from - e.clientX;
      this.pull(e.clientX);
    };
    const up = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this.letGo();
      if (!this.dragged) return;
      const to = restingIndex(this.left, e.timeStamp - lastTime > 80 ? 0 : speed, this.pitch, this.stops);
      const target = Math.min(this.max, to * this.pitch);
      const done = () => scroller.classList.remove('is-dragging');
      if (Math.abs(target - this.left) < 1) {
        done();
        this.onRest();
        return;
      }
      // Snapping comes back once the row has slid there, or it would jump.
      scroller.scrollTo({ left: target, behavior: this.kit.calm ? 'instant' : 'smooth' });
      if (SCROLL_END) scroller.addEventListener('scrollend', done, { once: true });
      else window.setTimeout(done, 500);
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', up, { passive: true });
  };

  /** The click that ends a mouse drag is not a choice. */
  private onClick = (event: Event): void => {
    if (!this.dragged) return;
    this.dragged = false;
    event.preventDefault();
    event.stopPropagation();
  };
}
