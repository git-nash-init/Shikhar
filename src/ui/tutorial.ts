/** First-run coach marks. They wait for the player and never block the controls. */
import { classToggler, h, iconEl } from './dom';
import type { IconName } from './icons';
import { keyLine } from './keys';
import type { Kit } from './kit';
import { TUTORIAL_STEPS, TutorialProgress, type TutorialStep } from './logic';
import type { ControlId, TouchControls } from './touch';

const BUTTON_FOR: Partial<Record<TutorialStep, ControlId>> = {
  sprint: 'sprint',
  jump: 'jump',
  attack: 'attack',
  dodge: 'dodge',
  tea: 'tea',
};

const ICON_FOR: Record<TutorialStep, IconName> = {
  move: 'trail',
  look: 'eye',
  sprint: 'sprint',
  jump: 'jump',
  attack: 'axe',
  dodge: 'roll',
  tea: 'tea',
  meters: 'heart',
};

export class Tutorial {
  readonly element = h('div', 'sk-tutorial');
  private progress = new TutorialProgress();
  private shown: string | null = null;
  private visible: (on: boolean) => void;
  /** A card is on the screen (it may be waiting for new words, see `relabel`). */
  private up = false;

  constructor(
    private kit: Kit,
    private touch: TouchControls,
  ) {
    this.visible = classToggler(this.element, 'is-on');
    // The key itself counts: the flask is full on a first run, so no tea is actually drunk.
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Digit2') this.record('tea');
    });
    // A mouse looks around by itself; the touch controls never hear of it.
    window.addEventListener(
      'mousemove',
      (event) => {
        if (this.shown === 'look' && this.kit.keyboard && (event.buttons & 1 || document.pointerLockElement)) this.record('look', Math.abs(event.movementX));
      },
      { passive: true },
    );
  }

  get active(): boolean {
    return !this.kit.ctx.save.data.tutorialDone;
  }

  record(step: TutorialStep, amount = 1): void {
    if (!this.active || this.kit.ctx.flow.state !== 'run') return;
    if (this.progress.record(step, amount)) {
      this.kit.play('uiTap');
      if (this.progress.done) this.finish();
    }
  }

  /** Forces the text to be rebuilt (language or layout changed). */
  relabel(): void {
    this.shown = null;
  }

  private finish(): void {
    const { ctx } = this.kit;
    ctx.save.data.tutorialDone = true;
    ctx.save.commit();
    this.hide();
    this.progress = new TutorialProgress();
  }

  hide(): void {
    this.up = false;
    this.visible(false);
    this.element.parentElement?.classList.remove('has-coach');
    this.touch.highlight(null);
    this.shown = null;
  }

  update(dt: number): void {
    const { ctx } = this.kit;
    const run = ctx.gameplay.run;
    if (!this.active || ctx.flow.state !== 'run' || !run || run.down) {
      if (this.up) this.hide();
      return;
    }
    const input = ctx.input;
    const moving = Math.hypot(input.moveX, input.moveY) > 0.4;
    if (moving) this.record('move', dt);
    if (moving && input.sprint) this.record('sprint', dt);
    const step = this.progress.step;
    if (step && this.shown !== step) this.render(step);
  }

  private render(step: TutorialStep): void {
    const kit = this.kit;
    this.shown = step;
    const left = kit.ctx.save.data.settings.leftHanded;
    const { keyboard } = kit;
    let key = `ui.tut.${step}`;
    if ((step === 'move' || step === 'look') && left) key += 'L';
    else if (step === 'sprint' && kit.prefs().sprintToggle) key += 'T';
    const card = h('div', 'sk-coach');
    card.setAttribute('role', 'status');
    // With keys the whole list stands there from the start and is ticked off as it is tried.
    const list = () =>
      h(
        'ul',
        'sk-coach-keys',
        ...TUTORIAL_STEPS.flatMap((s, i) => {
          if (s === 'meters') return [];
          const row = keyLine(kit, s, 'li');
          row.classList.toggle('is-done', i < this.progress.index);
          row.classList.toggle('is-now', i === this.progress.index);
          return [row];
        }),
      );
    card.append(
      h('small', '', `${keyboard && step !== 'meters' ? `${kit.t('ui.key.title')}  ` : ''}${this.progress.index + 1} / ${TUTORIAL_STEPS.length}`),
      step === 'meters'
        ? h(
            'ul',
            '',
            h('li', 'is-health', iconEl('heart'), kit.t('ui.tut.health')),
            h('li', 'is-warmth', iconEl('flame'), kit.t('ui.tut.warmth')),
            h('li', 'is-stamina', iconEl('bolt'), kit.t('ui.tut.stamina')),
          )
        : keyboard
          ? list()
          : h('p', '', iconEl(ICON_FOR[step]), h('span', '', kit.t(key))),
    );
    const actions = h(
      'div',
      'sk-coach-actions',
      kit.button({
        action: 'tutorial-skip',
        label: kit.t('ui.tut.skip'),
        className: 'sk-quiet',
        sound: 'uiBack',
        onTap: () => this.finish(),
      }),
    );
    if (step === 'meters') {
      actions.append(kit.button({ action: 'tutorial-next', label: kit.t('ui.tut.got'), className: 'sk-primary', onTap: () => this.record('meters') }));
    }
    card.append(actions);
    this.element.replaceChildren(card);
    if (!keyboard && (step === 'move' || step === 'look')) {
      const onLeft = (step === 'move') !== left;
      this.element.append(h('div', `sk-ghost ${onLeft ? 'is-left' : 'is-right'} is-${step}`, h('i')));
    }
    this.touch.highlight(BUTTON_FOR[step] ?? null);
    this.up = true;
    this.visible(true);
    this.element.parentElement?.classList.add('has-coach');
  }
}
