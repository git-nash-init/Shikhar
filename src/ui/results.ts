/**
 * The results, step by step: score, grade, medals, chest, rank, missions. Every page is built
 * at once and only shown in turn, so a tap can jump to the end and the buttons work at once.
 */
import type { RunResult } from '../core/types';
import { cosmetic, type MissionView, type RunReport, type StreakCell } from '../meta';
import { h, iconEl } from './dom';
import type { IconName } from './icons';
import type { Kit } from './kit';
import { formatTime } from './logic';
import { chestArt, cosmeticArt, goalBar } from './metaParts';

interface Options {
  /** False on a redraw: everything is shown as it ends. */
  fresh: boolean;
  cause: string;
  tipKey: string | null;
  climbBar: (value: number) => HTMLElement;
}

interface Step {
  /** Seconds after the screen opened. */
  at: number;
  run: () => void;
}

const MEDAL_ICONS: Record<string, IconName> = {
  cleanStage: 'shield', untouched: 'heart', flawlessBoss: 'claw', swift: 'clock', pacifist: 'valley', allRelics: 'relic', unbroken: 'stone', fever: 'flame',
  closeShave: 'bolt', steadfast: 'summit',
};
const UNLOCK_ICONS: Record<string, IconName> = { missions: 'star', wardrobe: 'person', daily: 'map', weekly: 'star' };

export class Results {
  readonly element: HTMLElement;
  private side = h('div', 'sk-results-side sk-scroll');
  private steps: Step[] = [];
  private began = performance.now();
  private done = false;
  private report: RunReport | null;
  /** What each number ends on, for a tap that skips ahead. */
  private settle: (() => void)[] = [];
  private page: HTMLElement | null = null;

  constructor(private kit: Kit, private result: RunResult, private options: Options) {
    this.report = result.outcome === 'abandoned' ? null : (kit.ctx.progress?.report ?? null);
    this.element = this.build();
    if (!options.fresh || !this.report || kit.calm) this.finish();
  }

  /** Runs the steps that are due. Called every frame while the screen is up. */
  update(): void {
    if (this.done) return;
    const now = (performance.now() - this.began) / 1000;
    while (this.steps.length && this.steps[0].at <= now) this.steps.shift()!.run();
    if (!this.steps.length) this.finish();
  }

  stop(): void {
    this.done = true;
    this.steps.length = 0;
  }

  /** Everything as it ends, at once. */
  private finish(): void {
    if (this.done) return;
    this.stop();
    for (const set of this.settle) set();
    this.page?.classList.remove('is-now');
    this.element.classList.remove('is-playing', 'is-fresh');
    this.element.classList.add('is-over');
    for (const el of this.element.querySelectorAll('.is-wait')) el.classList.remove('is-wait');
    this.side.scrollTop = 0;
  }

  private at(seconds: number, run: () => void): void {
    this.steps.push({ at: seconds, run });
  }

  /** Something that stays hidden until its moment, then stamps or rises into place. */
  private later(el: HTMLElement, at: number, run?: () => void): HTMLElement {
    el.classList.add('is-wait');
    this.at(at, () => {
      el.classList.remove('is-wait');
      run?.();
    });
    return el;
  }

  private count(el: HTMLElement, from: number, to: number, format: (n: number) => string, ms: number, at: number): HTMLElement {
    el.textContent = format(from);
    this.at(at, () => this.kit.countUp(el, from, to, format, ms));
    // A count still running writes once more after this, but only ever towards the same number.
    this.settle.push(() => {
      const last = h('b', el.className, format(to));
      el.replaceWith(last);
    });
    return el;
  }

  private turnTo(page: HTMLElement, at: number): void {
    this.at(at, () => {
      this.page?.classList.remove('is-now');
      this.page = page;
      page.classList.add('is-now');
    });
  }

  private build(): HTMLElement {
    const { kit, result, report, options } = this;
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);
    const summit = result.outcome === 'summit';
    const climbed = summit ? 100 : Math.min(99, Math.floor(result.progress * 100));
    const headline = t(summit ? 'ui.result.summit' : result.outcome === 'abandoned' ? 'ui.result.abandoned' : 'ui.result.fellTitle');
    let end = 0.4;
    if (report) end = this.pages(report);
    this.summary();
    // Ended by the host: what the party did is the news, so it stands first.
    if (!report) this.partyTally(0, true);

    const near = h('div', 'sk-nearly');
    if (report?.nearMisses.length) {
      for (const line of report.nearMisses.slice(0, 3)) near.append(h('p', '', iconEl('next'), h('span', '', kit.line(line))));
      this.later(near, end);
    }
    const score = report ? this.scoreRow(report) : null;
    this.steps.sort((a, b) => a.at - b.at);

    const again = kit.party?.results()?.again;
    let used = false;
    const once = (fn: () => Promise<void>) => () => {
      if (used) return;
      used = true;
      this.stop();
      void fn();
    };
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
          options.cause && !summit ? h('p', 'sk-cause', options.cause) : null,
          h('div', 'sk-climbed', options.climbBar(climbed / 100), h('small', 'sk-num', t('ui.revive.kept', { p: climbed }))),
          score,
          near.childElementCount ? near : null,
        ),
        this.side,
        h(
          'div',
          'sk-actions',
          kit.button({ action: 'to-camp', icon: 'tent', label: t('ui.result.camp'), onTap: once(() => kit.ctx.flow.toCamp()) }),
          kit.button({
            action: 'retry',
            icon: again ? 'friends' : 'replay',
            label: again ?? t('ui.result.retry'),
            className: 'sk-primary sk-hero',
            onTap: once(() => {
              if (!kit.ctx.coop) kit.loadingRoute = result.routeId;
              return kit.ctx.flow.retry();
            }),
          }),
        ),
      ),
    );
    if (options.fresh) screen.classList.add('is-fresh');
    if (report) screen.classList.add('is-playing');
    // One tap anywhere but on a button shows the rest at once.
    screen.addEventListener('click', (event) => {
      if (!(event.target as Element).closest('button')) this.finish();
    });
    return screen;
  }

  /** Points, grade and what is missing for the next one. */
  private scoreRow(report: RunReport): HTMLElement {
    const { kit } = this;
    const score = h('b', 'sk-num sk-score-big');
    this.count(score, 0, report.score, (n) => kit.num(n), 1000, 0.4);
    const notes = h('div', 'sk-score-notes');
    if (report.flowBonus > 0) notes.append(this.later(h('small', '', kit.t('meta.flowBonus', { n: kit.num(report.flowBonus) })), 1.2));
    const row = h('div', 'sk-score', h('div', '', h('small', '', kit.t('meta.score')), score, notes));
    if (!report.grade) return row;
    const grade = h('div', 'sk-grade', h('b', '', report.grade));
    grade.dataset.grade = report.grade;
    grade.setAttribute('aria-label', `${kit.t('meta.grade')} ${report.grade}`);
    const fine = report.grade === 'A' || report.grade === 'S';
    this.later(grade, 1.6, () => {
      kit.play('gradeStamp');
      kit.haptic(25);
    });
    if (fine) this.at(1.75, () => kit.play('rankUp', 0.6, report.grade === 'S' ? 1.2 : 1));
    row.append(grade);
    if (report.nextGradeAt !== null) {
      const next = ({ D: 'C', C: 'B', B: 'A', A: 'S', S: '' } as const)[report.grade];
      // Points enough for S but no pass: say what is really missing.
      const text = report.score >= report.nextGradeAt ? kit.t('meta.grade.sNeedsPass') : kit.t('meta.grade.next', { n: kit.num(report.nextGradeAt), grade: next });
      notes.append(this.later(h('small', 'is-next', text), 1.8));
    }
    return row;
  }

  private section(title: string, className: string, ...children: (Node | null)[]): HTMLElement {
    const el = h('div', `sk-step ${className}`, title ? h('h3', '', title) : null, ...children);
    this.side.append(el);
    return el;
  }

  /** Builds the pages and books their moments. Returns when the last one has been shown. */
  private pages(report: RunReport): number {
    const { kit } = this;
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);

    const rows = h('div', 'sk-breakdown');
    const most = Math.max(1, ...report.breakdown.map((r) => r.points));
    report.breakdown.filter((r) => r.points > 0).forEach((r, i) => {
      const bar = h('i');
      bar.style.transform = `scaleX(${Math.max(0.02, r.points / most)})`;
      rows.append(this.later(h('p', '', h('span', '', kit.line(r.text)), h('span', 'sk-goal-bar', bar), h('b', 'sk-num', kit.num(r.points))), 0.4 + i * 0.13));
    });
    const extra = [];
    if (report.bestMultiplier > 1) extra.push(t('meta.best.multiplier', { n: report.bestMultiplier }));
    if (report.longestChain > 2) extra.push(t('meta.best.chain', { n: report.longestChain }));
    this.turnTo(this.section(t('meta.score'), 'is-breakdown', rows, extra.length ? h('p', 'sk-sub', extra.join(' · ')) : null), 0);
    let at = 2.2;

    if (report.medals.length || report.bests.length) {
      const medals = h('div', 'sk-medals');
      const about = h('p', 'sk-sub sk-earned-about');
      report.medals.forEach((medal, i) => {
        const button = h('button', 'sk-earned', iconEl(MEDAL_ICONS[medal.id] ?? 'star'), h('span', '', kit.line(medal.name)));
        button.type = 'button';
        button.dataset.action = `medal-${medal.id}`;
        button.addEventListener('click', () => {
          kit.play('uiTick');
          about.textContent = kit.line(medal.text);
        });
        medals.append(this.later(button, at + 0.05 + i * 0.12, () => {
          kit.play('medalTap', 1, 2 ** (Math.min(i, 7) / 12));
          kit.haptic(10);
        }));
      });
      const bests = h('div', 'sk-bests');
      const bestAt = at + 0.25 + report.medals.length * 0.12;
      report.bests.forEach((best, i) => {
        const say = best.kind === 'time' ? formatTime : best.kind === 'distance' ? (n: number) => t('ui.metres', { n: kit.num(n) }) : (n: number) => kit.num(n);
        bests.append(this.later(
          h('p', 'sk-newbest', iconEl('trophy'), h('span', '', h('b', '', t(`meta.best.${best.kind}`)), best.before > 0 ? h('small', '', t('meta.best.before', { n: say(best.before) })) : null), h('b', 'sk-num', say(best.value))),
          bestAt + i * 0.15,
          i === 0 ? () => kit.play('uiBest', 0.8) : undefined,
        ));
      });
      this.turnTo(this.section(report.medals.length ? t('meta.medals') : t('ui.result.best'), 'is-medals', report.medals.length ? medals : null, report.medals.length ? about : null, report.bests.length ? bests : null), at);
      at = bestAt + report.bests.length * 0.15 + 0.4;
    }

    if (report.chest) {
      const { chest } = report;
      const cards = h('div', 'sk-loot');
      const box = chestArt(chest.tier);
      const page = this.section(t(`meta.chest.${chest.tier}`), `is-chest is-${chest.tier}`, h('div', 'sk-chest-row', box, cards));
      this.turnTo(page, at);
      this.at(at + 0.25, () => {
        box.classList.add('is-open');
        kit.play('chestOpen', 1, 1 + chest.tierIndex * 0.04);
        kit.haptic(25);
      });
      this.settle.push(() => box.classList.add('is-open'));
      let when = at + 0.6;
      const pitch = { common: 1, fine: 1.19, rare: 1.5, treasure: 2 } as const;
      for (const card of chest.cards) {
        const piece = card.cosmeticId;
        const el = h(
          'div',
          `sk-loot-card is-${card.rarity}`,
          piece ? cosmeticArt(cosmetic(piece) ?? null) : iconEl(card.kind === 'thread' ? 'rope' : 'stone'),
          h('span', '', t(card.key, { n: kit.num(card.value) }), piece ? h('b', '', t(`meta.cos.${piece}`)) : null),
        );
        cards.append(this.later(el, when, () => kit.play(card.rarity === 'treasure' ? 'uiBest' : 'flowStep', 0.8, card.rarity === 'treasure' ? 1 : pitch[card.rarity])));
        when += card.hold;
      }
      at = when;
    }

    at = this.partyTally(at);
    at = this.rank(report, at);
    at = this.moved(report, at);
    return at;
  }

  /**
   * Everyone's part in a shared run (src/ui/party/tally.ts). Alone there is none. It also stands when
   * the host ended the climb, which brings no other pages.
   */
  private partyTally(at: number, first = false): number {
    const shared = this.kit.party?.results();
    if (!shared) return at;
    const page = this.section(this.kit.t('party.tally'), 'is-party', shared.tally);
    if (first) this.side.prepend(page);
    this.turnTo(page, at);
    return at + 2.4;
  }

  private rank(report: RunReport, at: number): number {
    const { kit } = this;
    const { before, after, gained } = report.xp;
    if (gained <= 0) return at;
    const name = (r: { rank: number; stars: number }) => kit.t('meta.rank', { n: r.rank }) + (r.stars > 0 ? ` · ${kit.t('meta.rank.star', { n: r.stars })}` : '');
    const label = h('b', '', name(before));
    const into = h('small', 'sk-num');
    const bar = goalBar(before.into / before.need);
    const fill = bar.firstElementChild as HTMLElement;
    const rewards = h('div', 'sk-rewards');
    const page = this.section('', 'is-rank', h('div', 'sk-rank-row', iconEl('summit'), label, h('span', 'sk-xp', `+${kit.num(gained)}`), into), bar, rewards);
    const say = (r: { into: number; need: number }) => (into.textContent = `${kit.num(r.into)} / ${kit.num(r.need)}`);
    say(before);
    this.turnTo(page, at);
    let when = at + 0.25;
    const ups = report.rankUps.slice(-3);
    for (const up of ups) {
      this.at(when, () => (fill.style.transform = 'scaleX(1)'));
      when += 0.55;
      const card = h('div', 'sk-reward', h('b', '', kit.t('meta.rank.up'), ' ', name(up)));
      if (up.stones) card.append(h('span', '', iconEl('stone'), kit.t('meta.rank.stones', { n: kit.num(up.stones) })));
      if (up.discount) card.append(h('span', '', iconEl('pack'), kit.t('meta.rank.discount', { n: up.discount })));
      for (const id of up.cosmetics) card.append(h('span', '', cosmeticArt(cosmetic(id) ?? null), kit.t('meta.wardrobe.new', { name: kit.t(`meta.cos.${id}`) })));
      rewards.append(this.later(card, when, () => {
        label.textContent = name(up);
        fill.classList.add('is-still-bar');
        fill.style.transform = 'scaleX(0)';
        kit.play('rankUp');
        kit.haptic(25);
      }));
      when += 0.15;
      this.at(when, () => fill.classList.remove('is-still-bar'));
      when += 0.55;
    }
    this.at(when, () => {
      fill.style.transform = `scaleX(${after.into / after.need})`;
      say(after);
    });
    this.settle.push(() => {
      label.textContent = name(after);
      fill.classList.remove('is-still-bar');
      fill.style.transform = `scaleX(${after.into / after.need})`;
      say(after);
    });
    return when + 0.7;
  }

  /** Only what moved: missions, streak, relics, sets, achievements, and what opened. */
  private moved(report: RunReport, at: number): number {
    const { kit } = this;
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);
    const page = h('div', 'sk-moved');
    let n = 0;
    const add = (el: HTMLElement, run?: () => void) => page.append(this.later(el, at + 0.1 + n++ * 0.14, run));
    const mission = (m: MissionView) => {
      const bar = goalBar((m.before ?? 0) / m.target);
      const fill = bar.firstElementChild as HTMLElement;
      const set = () => (fill.style.transform = `scaleX(${Math.min(1, m.progress / m.target)})`);
      this.settle.push(set);
      add(
        h('div', `sk-moved-goal${m.done ? ' is-done' : ''}`, iconEl(m.done ? 'check' : 'star'), h('span', '', kit.line(m.text), bar), h('b', 'sk-num', t('meta.progress', { n: kit.num(Math.min(m.progress, m.target)), target: kit.num(m.target) }))),
        () => {
          set();
          if (m.done && !((m.before ?? 0) >= m.target)) kit.play('uiToast', 0.9);
        },
      );
    };
    for (const m of report.missions) if (m.progress > (m.before ?? 0)) mission(m);
    for (const m of report.weekly) if (m.progress > (m.before ?? 0)) mission(m);
    if (report.streak && report.streak.change.kind !== 'same') {
      const { change, count, cells } = report.streak;
      const words = change.kind === 'started' ? t('meta.streak.started') : change.kind === 'halved' ? t('meta.streak.halved', { n: count }) : t('meta.streak.extended', { n: count });
      add(h('div', 'sk-moved-streak', h('b', '', words), change.kind === 'rested' ? h('small', '', t('meta.streak.rested')) : change.restEarned ? h('small', '', t('meta.streak.restEarned')) : null, streakCells(kit, cells)));
    }
    const line = (icon: IconName, label: string, name: string, className = '') => add(h('p', `sk-found ${className}`, iconEl(icon), h('span', '', h('small', '', label), h('b', '', name))));
    for (const id of report.relics.found) line('relic', t('ui.result.relics'), t(`meta.relic.${id}`));
    for (const set of report.collectionsDone) line('book', kit.line(set.name), kit.line(set.perk), 'is-unlock');
    for (const a of report.achievements) line('trophy', t('meta.ach.done'), `${kit.line(a.name)} · ${t(`meta.ach.${a.tier}`)}`, 'is-unlock');
    for (const feature of report.unlocks) line(UNLOCK_ICONS[feature] ?? 'unlock', t('ui.result.unlocked'), t(`meta.unlock.${feature}`), 'is-unlock');
    // A first climb opens something: a piece that came with it is said by name.
    for (const id of report.cosmetics) {
      if (report.chest?.cards.some((c) => c.cosmeticId === id) || report.rankUps.some((up) => up.cosmetics.includes(id))) continue;
      line('person', t('meta.wardrobe'), t(`meta.cos.${id}`), 'is-unlock');
    }
    if (!n) return at;
    const section = this.section('', 'is-moved', page);
    this.turnTo(section, at);
    return at + 0.3 + n * 0.14 + 0.6;
  }

  /** The plain numbers of the run, as before. They close the list. */
  private summary(): void {
    const { kit, result, report } = this;
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);
    const tiles = h('div', 'sk-tiles');
    const total = result.stones + (report?.stones.total ?? 0);
    const stat = (icon: IconName, label: string, value: string, tag: 'div' | 'button' = 'div') => {
      const el = h(tag, `sk-stat is-${icon}`, iconEl(icon), h('b', 'sk-num', value), h('small', '', label));
      tiles.append(el);
      return el;
    };
    const parts = h('ul', 'sk-parts');
    parts.hidden = true;
    const from: [string, number][] = [['trail', result.stones], ...(report ? (Object.entries(report.stones).filter(([key]) => key !== 'total') as [string, number][]) : [])];
    for (const [key, n] of from) if (n > 0) parts.append(h('li', '', h('span', '', t(`ui.result.from.${key}`)), h('b', 'sk-num', `+${kit.num(n)}`)));
    const stones = stat('stone', t('ui.result.stones'), `+${kit.num(total)}`, 'button') as HTMLButtonElement;
    stones.type = 'button';
    stones.dataset.action = 'stone-parts';
    stones.setAttribute('aria-expanded', 'false');
    stones.addEventListener('click', () => {
      parts.hidden = !parts.hidden;
      stones.setAttribute('aria-expanded', String(!parts.hidden));
      kit.play('uiTick');
    });
    stat('trail', t('ui.result.distance'), t('ui.metres', { n: kit.num(result.distance) }));
    stat('clock', t('ui.result.time'), formatTime(result.elapsed));
    stat('claw', t('ui.result.kills'), kit.num(result.kills));
    stat('relic', t('ui.result.relics'), kit.num(result.relics));

    const extras = h('div', 'sk-extras');
    const found = (icon: IconName, label: string, name: string, className = '') =>
      extras.append(h('p', `sk-found ${className}`, iconEl(icon), h('span', '', h('small', '', label), h('b', '', name))));
    for (const key of result.newUnlocks) {
      const names = key.split('.');
      found('unlock', t('ui.result.unlocked'), kit.name(key, names.length > 1 ? names[names.length - 2] : key), 'is-unlock');
    }
    const pages = kit.ctx.content.getJournalPages();
    for (const id of result.journalPages) {
      const page = pages.find((p) => p.id === id);
      found('book', t('ui.result.page'), kit.name(page?.titleKey ?? `journal.${id}.title`, id));
    }
    if (this.options.tipKey) extras.append(h('p', 'sk-tip', iconEl('bulb'), h('span', '', h('b', 'sk-sr', t('ui.tip')), t(this.options.tipKey))));
    this.side.prepend(h('div', 'sk-step is-summary', tiles, parts, extras.childElementCount ? extras : null));
  }
}

/** Seven days as knots on a line: done, today, ahead. */
export function streakCells(kit: Kit, cells: readonly StreakCell[]): HTMLElement {
  const row = h('ol', 'sk-streak');
  for (const cell of cells) {
    const el = h('li', `is-${cell.state}`, h('small', 'sk-num', kit.t('meta.streak.day', { n: cell.day })), iconEl(cell.state === 'done' ? 'check' : cell.rest ? 'tent' : 'stone'), h('b', 'sk-num', `+${kit.num(cell.stones)}`));
    row.append(el);
  }
  return row;
}
