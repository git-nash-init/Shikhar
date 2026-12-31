/** The end of a run: revive offer, the quiet hold, and the results. */
import type { RunResult } from '../core/types';
import { h, iconEl, textSetter } from './dom';
import type { Kit } from './kit';
import { formatTime } from './logic';

const REVIVE_SECONDS = 10;

export class RunOverUi {
  private remaining = REVIVE_SECONDS;
  private last = 0;
  waiting = false;
  private failed = false;
  private expired = false;
  private ring: SVGCircleElement | null = null;
  private setSeconds: ((value: string) => void) | null = null;
  private setCount: ((value: string) => void) | null = null;
  private tipKey: string | null = null;

  constructor(
    private kit: Kit,
    private rerender: () => void,
  ) {}

  /** A new phase started. */
  begin(phase: 'reviveOffer' | 'results'): void {
    if (phase === 'reviveOffer') {
      this.remaining = REVIVE_SECONDS;
      this.waiting = false;
      this.failed = false;
      this.expired = false;
      this.last = performance.now();
    } else {
      const tips = this.kit.ctx.content.getTips().filter((key) => this.kit.ctx.i18n.has(key));
      this.tipKey = tips.length ? tips[Math.floor(Math.random() * tips.length)] : null;
    }
  }

  build(): HTMLElement {
    this.ring = null;
    this.setSeconds = null;
    const flow = this.kit.ctx.flow;
    if (flow.runOverPhase === 'reviveOffer') return this.offer();
    if (flow.runOverPhase === 'results' && flow.lastResult) return this.results(flow.lastResult);
    return this.hold();
  }

  update(): void {
    const flow = this.kit.ctx.flow;
    if (flow.state !== 'runOver' || flow.runOverPhase !== 'reviveOffer') return;
    const now = performance.now();
    // Time spent in the background does not count against the player.
    const step = Math.min(0.5, (now - this.last) / 1000);
    this.last = now;
    if (this.waiting || this.expired || document.hidden) return;
    this.remaining = Math.max(0, this.remaining - step);
    const seconds = Math.ceil(this.remaining);
    this.setSeconds?.(String(seconds));
    this.setCount?.(this.kit.t('ui.revive.countdown', { s: seconds }));
    if (this.ring) this.ring.style.strokeDashoffset = String((1 - this.remaining / REVIVE_SECONDS) * 100);
    if (this.remaining <= 0) {
      this.expired = true;
      void flow.declineRevive('timeout');
    }
  }

  private hold(): HTMLElement {
    return h(
      'div',
      'sk-screen sk-dim sk-center sk-hold',
      h('h2', '', this.kit.t('ui.over.hold')),
      this.kit.flags(),
      h('p', 'sk-sub', this.kit.t('ui.over.holdSub')),
    );
  }

  private cause(result: RunResult | null): string {
    const cause = result?.cause ?? this.lastCause;
    if (!cause) return '';
    return this.kit.name(`cause.${cause}`, cause);
  }

  lastCause: string | undefined;

  private offer(): HTMLElement {
    const kit = this.kit;
    const flow = kit.ctx.flow;
    const seconds = Math.ceil(this.remaining);
    const dial = h('div', 'sk-countdown');
    dial.innerHTML =
      '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" class="track"/><circle cx="20" cy="20" r="17" class="fill" pathLength="100"/></svg>';
    const number = h('b', '', String(seconds));
    dial.append(number);
    const count = h('span', 'sk-sr', kit.t('ui.revive.countdown', { s: seconds }));
    count.setAttribute('aria-live', 'polite');
    this.ring = dial.querySelector('.fill');
    if (this.ring) this.ring.style.strokeDashoffset = String((1 - this.remaining / REVIVE_SECONDS) * 100);
    this.setSeconds = textSetter(number);
    this.setCount = textSetter(count);

    // The web demo has no ads, so the revive there is simply free.
    const free = kit.ctx.monetization.adsRemoved || !kit.ctx.monetization.available;
    const accept = kit.button({
      action: 'revive-accept',
      label: kit.t(this.waiting ? 'ui.revive.waiting' : free ? 'ui.revive.free' : 'ui.revive.ad'),
      icon: 'heart',
      className: 'sk-primary sk-big',
      disabled: this.waiting,
      onTap: () => void this.accept(),
    });
    const decline = kit.button({
      action: 'revive-decline',
      label: kit.t('ui.revive.no'),
      sound: 'uiBack',
      disabled: this.waiting,
      onTap: () => {
        this.expired = true;
        void flow.declineRevive();
      },
    });
    const cause = this.cause(flow.lastResult);
    return h(
      'div',
      'sk-screen sk-dim sk-center',
      h(
        'section',
        'sk-panel sk-revive',
        dial,
        count,
        h('h2', '', kit.t('ui.revive.title')),
        cause ? h('p', 'sk-accent', cause) : null,
        h('p', 'sk-sub', kit.t(this.failed ? 'ui.revive.failed' : 'ui.revive.sub')),
        h('div', 'sk-actions', decline, accept),
      ),
    );
  }

  private async accept(): Promise<void> {
    if (this.waiting || this.expired) return;
    this.waiting = true;
    this.failed = false;
    this.rerender();
    let ok = false;
    try {
      ok = await this.kit.ctx.flow.acceptRevive();
    } catch (error) {
      console.warn('[ui] revive failed', error);
    }
    this.waiting = false;
    this.last = performance.now();
    if (ok || this.kit.ctx.flow.runOverPhase !== 'reviveOffer') return;
    this.failed = true;
    this.remaining = Math.max(this.remaining, 6);
    this.kit.play('uiError');
    this.rerender();
  }

  private results(result: RunResult): HTMLElement {
    const kit = this.kit;
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);
    const summit = result.outcome === 'summit';
    const headline = summit ? t('ui.result.summit') : t('ui.result.fell', { p: Math.min(99, Math.floor(result.progress * 100)) });
    const cause = summit ? '' : this.cause(result);
    let used = false;
    const once = (fn: () => Promise<void>) => () => {
      if (used) return;
      used = true;
      void fn();
    };

    const stat = (label: string, value: string) => h('div', 'sk-stat', h('small', '', label), h('b', '', value));
    const extras = h('div', 'sk-extras');
    const pages = kit.ctx.content.getJournalPages();
    for (const id of result.journalPages) {
      const page = pages.find((p) => p.id === id);
      extras.append(
        h('p', 'sk-found', iconEl('book'), h('span', '', h('small', '', t('ui.result.page')), h('b', '', kit.name(page?.titleKey ?? `journal.${id}.title`, id)))),
      );
    }
    for (const key of result.newUnlocks) {
      const parts = key.split('.');
      const fallback = parts.length > 1 ? parts[parts.length - 2] : key;
      extras.append(
        h('p', 'sk-found is-unlock', iconEl('lock'), h('span', '', h('small', '', t('ui.result.unlocked')), h('b', '', kit.name(key, fallback)))),
      );
    }
    if (this.tipKey) extras.append(h('p', 'sk-tip', h('b', '', t('ui.tip')), h('span', '', t(this.tipKey))));

    return h(
      'div',
      'sk-screen sk-dim sk-center',
      h(
        'section',
        `sk-panel sk-parchment sk-results${summit ? ' is-summit' : ''}`,
        h(
          'div',
          'sk-results-main',
          h('h2', '', headline),
          kit.flags(),
          cause ? h('p', 'sk-cause', cause) : null,
          h(
            'div',
            'sk-score',
            h('small', '', t('ui.result.score')),
            h('strong', '', kit.num(result.score)),
            result.isBest ? h('em', '', t('ui.result.best')) : null,
          ),
          h(
            'div',
            'sk-actions',
            kit.button({ action: 'to-camp', label: t('ui.result.camp'), onTap: once(() => kit.ctx.flow.toCamp()) }),
            kit.button({ action: 'retry', label: t('ui.result.retry'), className: 'sk-primary', onTap: once(() => kit.ctx.flow.retry()) }),
          ),
        ),
        h(
          'div',
          'sk-results-side sk-scroll',
          h(
            'div',
            'sk-stats',
            stat(t('ui.result.stones'), `+${kit.num(result.stones)}`),
            stat(t('ui.result.relics'), kit.num(result.relics)),
            stat(t('ui.result.kills'), kit.num(result.kills)),
            stat(t('ui.result.time'), formatTime(result.elapsed)),
            stat(t('ui.result.distance'), t('ui.metres', { n: kit.num(result.distance) })),
          ),
          extras,
        ),
      ),
    );
  }
}
