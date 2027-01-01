/**
 * Mouse and keyboard: what stands on the screen in place of the touch controls.
 * KEYS is the only list of bindings in the interface. It mirrors `attachDesktop` in
 * src/core/input.ts: when a key changes there, change its row here and every hint follows.
 */
import { classToggler, h, iconEl, textSetter } from './dom';
import type { IconName } from './icons';
import type { Kit } from './kit';

export type KeyId = 'move' | 'walkLock' | 'look' | 'sprint' | 'jump' | 'attack' | 'dodge' | 'interact' | 'flare' | 'tea' | 'lantern' | 'pause';

export interface KeyHint {
  /** Caps to draw. Names of keys are the same in every language. */
  keys: readonly string[];
  icon?: IconName;
  /** What it does (a key in strings.ts). */
  label: string;
}

/** Inside another page's frame the mouse is never captured: there one drags. */
const framed = typeof window !== 'undefined' && window.parent !== window;

export const KEYS: Record<KeyId, KeyHint> = {
  move: { keys: ['W', 'A', 'S', 'D'], label: 'ui.key.move' },
  walkLock: { keys: ['R'], label: 'ui.act.walkLock' },
  look: { keys: [], icon: 'mouse', label: framed ? 'ui.key.lookDrag' : 'ui.key.look' },
  sprint: { keys: ['Shift'], label: 'ui.act.sprint' },
  jump: { keys: ['Space'], label: 'ui.act.jump' },
  attack: { keys: ['J'], icon: 'mouseLeft', label: 'ui.act.attack' },
  dodge: { keys: ['Q'], icon: 'mouseRight', label: 'ui.act.dodge' },
  interact: { keys: ['E'], label: 'ui.act.interact' },
  flare: { keys: ['1'], label: 'ui.act.flare' },
  tea: { keys: ['2'], label: 'ui.act.tea' },
  lantern: { keys: ['3'], label: 'ui.act.lantern' },
  pause: { keys: ['Esc'], label: 'ui.pause' },
};

const ALWAYS: readonly KeyId[] = ['move', 'look', 'sprint', 'jump', 'attack', 'dodge', 'pause'];
const TOOLS = ['flare', 'tea', 'lantern'] as const;

export function keycaps(id: KeyId): HTMLElement {
  const { keys, icon } = KEYS[id];
  return h('span', 'sk-caps', icon ? iconEl(icon) : null, ...keys.map((key) => h('kbd', '', key)));
}

/** Caps and what they do, as one line. */
export function keyLine(kit: Kit, id: KeyId, tag: 'span' | 'li' = 'span'): HTMLElement {
  return h(tag, 'sk-key', keycaps(id), h('span', '', kit.t(KEYS[id].label)));
}

/** The strip along the lower edge, the tools with their counts, and the prompt to use something. */
export class KeyHints {
  readonly element = h('div', 'sk-keys');
  private tools: { id: (typeof TOOLS)[number]; text: HTMLElement; shown: number; empty: (on: boolean) => void; lit: (on: boolean) => void }[] = [];
  private prompt = h('div', 'sk-key-prompt');
  private promptOn = classToggler(this.prompt, 'is-on');
  private promptText: (value: string) => void = () => {};
  private hint: string | null | undefined;

  constructor(private kit: Kit) {
    this.build();
  }

  build(): void {
    const { kit } = this;
    this.tools = [];
    const tools = h('div', 'sk-key-tools');
    for (const id of TOOLS) {
      const text = h('b', 'sk-badge');
      const tool = h('div', 'sk-key-tool', iconEl(id), text, keycaps(id));
      tool.setAttribute('aria-label', kit.t(KEYS[id].label));
      this.tools.push({ id, text, shown: -1, empty: classToggler(tool, 'is-empty'), lit: classToggler(tool, 'is-lit') });
      tools.append(tool);
    }
    const label = h('span');
    this.promptText = textSetter(label);
    this.prompt.replaceChildren(keycaps('interact'), label);
    this.hint = undefined;
    this.element.replaceChildren(h('div', 'sk-key-strip', ...ALWAYS.map((id) => keyLine(kit, id))), tools, this.prompt);
  }

  update(): void {
    const { gameplay } = this.kit.ctx;
    const { run } = gameplay;
    if (!run) return;
    for (const tool of this.tools) {
      const count = Math.max(0, Math.ceil(run.tools?.[tool.id] ?? 0));
      if (count !== tool.shown) {
        tool.shown = count;
        tool.text.textContent = String(count);
      }
      const lit = tool.id === 'lantern' && run.lanternOn;
      tool.lit(lit);
      tool.empty(count === 0 && !lit);
    }
    const hint = (gameplay as { interactHint?: string | null }).interactHint || null;
    if (hint === this.hint) return;
    this.hint = hint;
    if (hint) this.promptText(this.kit.name(hint) || this.kit.t('ui.act.interact'));
    this.promptOn(hint !== null);
  }
}
