/** The end of a run: revive offer, the quiet hold, and the results. */
import type { RunResult } from '../core/types';
import { h, iconEl, textSetter } from './dom';
import type { Kit } from './kit';
import type { IconName } from './icons';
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
  /** The numbers count up the first time the results are drawn, not on later redraws. */
  private fresh = false;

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
      this.fresh = true;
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
      className: 'sk-primary sk-hero',
      disabled: this.waiting,
      onTap: () => void this.accept(),
    });
    const decline = kit.button({
      action: 'revive-decline',
      label: kit.t('ui.revive.no'),
      className: 'sk-quiet',
      sound: 'uiBack',
      disabled: this.waiting,
      onTap: () => {
        this.expired = true;
        void flow.declineRevive();
      },
    });
    const cause = this.cause(flow.lastResult);
    const run = kit.ctx.gameplay.run;
    const climbed = run ? Math.min(99, Math.floor((run.distance / Math.max(1, run.plan.length)) * 100)) : null;
    if (run) dial.prepend(kit.portrait(run.characterId, 'is-round', 160));
    return h(
      'div',
      'sk-screen sk-dim sk-center',
      h(
        'section',
        'sk-glass sk-revive',
        dial,
        h(
          'div',
          'sk-revive-main',
          count,
          h('h2', '', kit.t('ui.revive.title')),
          cause ? h('p', 'sk-accent', cause) : null,
          climbed !== null ? h('div', 'sk-climbed', this.climbBar(climbed / 100), h('small', 'sk-num', kit.t('ui.revive.kept', { p: climbed }))) : null,
          h('p', 'sk-sub', kit.t(this.failed ? 'ui.revive.failed' : 'ui.revive.sub')),
          h('div', 'sk-actions', decline, accept),
        ),
      ),
    );
  }

  private climbBar(value: number): HTMLElement {
    const fill = h('i');
    fill.style.transform = `scaleX(${value})`;
    return h('span', 'sk-climb-bar', fill);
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
    const fresh = this.fresh;
    this.fresh = false;
    const summit = result.outcome === 'summit';
    const climbed = summit ? 100 : Math.min(99, Math.floor(result.progress * 100));
    const headline = t(summit ? 'ui.result.summit' : result.outcome === 'abandoned' ? 'ui.result.abandoned' : 'ui.result.fellTitle');
    const cause = summit ? '' : this.cause(result);
    let used = false;
    const once = (fn: () => Promise<void>) => () => {
      if (used) return;
      used = true;
      void fn();
    };
    const count = (el: HTMLElement, to: number, format: (n: number) => string, ms: number, delay: number) => {
      if (fresh) kit.countUp(el, 0, to, format, ms, delay);
      else el.textContent = format(to);
    };

    const tiles = h('div', 'sk-tiles');
    const stat = (icon: IconName, label: string, value: number, format: (n: number) => string) => {
      const number = h('b', 'sk-num');
      count(number, value, format, 600, 250 + tiles.childElementCount * 90);
      tiles.append(h('div', `sk-stat is-${icon}`, iconEl(icon), number, h('small', '', label)));
    };
    stat('stone', t('ui.result.stones'), result.stones, (n) => `+${kit.num(n)}`);
    stat('trail', t('ui.result.distance'), result.distance, (n) => t('ui.metres', { n: kit.num(n) }));
    stat('clock', t('ui.result.time'), result.elapsed, formatTime);
    stat('claw', t('ui.result.kills'), result.kills, (n) => kit.num(n));
    stat('relic', t('ui.result.relics'), result.relics, (n) => kit.num(n));

    const extras = h('div', 'sk-extras');
    const found = (icon: IconName, label: string, name: string, className = '') =>
      extras.append(h('p', `sk-found ${className}`, iconEl(icon), h('span', '', h('small', '', label), h('b', '', name))));
    for (const key of result.newUnlocks) {
      const parts = key.split('.');
      found('unlock', t('ui.result.unlocked'), kit.name(key, parts.length > 1 ? parts[parts.length - 2] : key), 'is-unlock');
    }
    const pages = kit.ctx.content.getJournalPages();
    for (const id of result.journalPages) {
      const page = pages.find((p) => p.id === id);
      found('book', t('ui.result.page'), kit.name(page?.titleKey ?? `journal.${id}.title`, id));
    }
    if (this.tipKey) extras.append(h('p', 'sk-tip', iconEl('bulb'), h('span', '', h('b', 'sk-sr', t('ui.tip')), t(this.tipKey))));

    const shared = kit.party?.results();
    const score = h('strong', 'sk-num');
    count(score, result.score, (n) => kit.num(n), 1000, 200);
    const screen = h(
      'div',
      `sk-screen sk-dim sk-center sk-outcome${summit ? ' is-summit' : ''}`,
      h(
        'section',
        'sk-glass sk-results',
        h(
          'div',
          'sk-results-main',
          h('small', 'sk-kicker', `${kit.name(`route.${result.routeId}.name`, result.routeId)}${result.daily ? ` · ${t('ui.daily')}` : ''}`),
          h('h2', '', headline),
          summit ? kit.flags() : null,
          cause ? h('p', 'sk-cause', cause) : null,
          h('div', 'sk-climbed', this.climbBar(climbed / 100), h('small', 'sk-num', t('ui.revive.kept', { p: climbed }))),
          h('div', `sk-score${result.isBest ? ' is-best' : ''}`, h('small', '', t('ui.result.score')), score, result.isBest ? h('em', '', iconEl('trophy'), t('ui.result.best')) : null),
        ),
        h('div', 'sk-results-side sk-scroll', shared?.tally, tiles, extras),
        h(
          'div',
          'sk-actions',
          kit.button({ action: 'to-camp', icon: 'tent', label: t('ui.result.camp'), onTap: once(() => kit.ctx.flow.toCamp()) }),
          kit.button({
            action: 'retry',
            icon: shared?.again ? 'friends' : 'replay',
            label: shared?.again ?? t('ui.result.retry'),
            className: 'sk-primary sk-hero',
            onTap: once(() => {
              if (!shared) kit.loadingRoute = result.routeId;
              return kit.ctx.flow.retry();
            }),
          }),
        ),
      ),
    );
    if (fresh) screen.classList.add('is-fresh');
    return screen;
  }
}
