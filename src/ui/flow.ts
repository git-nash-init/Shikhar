/**
 * Flow, score, chain and point pops during a run, and the mission that is nearest to done.
 * Read at the pace of the rest of the display. Every line that can appear is made once.
 */
import type { MissionView, Pop } from '../meta';
import { classToggler, fillSetter, h, iconEl, moment, textSetter } from './dom';
import type { Kit } from './kit';

const LINES = 3;
/** Seconds a line of points stays, and how long stones keep adding up in one line. */
const LINE_SECONDS = 1.15;
const JOIN_SECONDS = 0.5;
/** Seconds the name of a step, and the mission, stay after a change. */
const NAME_SECONDS = 1.5;
const MISSION_SECONDS = 4.5;
/** The chain is worth a word from this many links. */
const CHAIN_FROM = 3;

interface PopLine {
  points: (value: string) => void;
  text: (value: string) => void;
  kind: (big: boolean) => void;
  play: () => void;
  calm: () => void;
  grow: () => void;
  /** Seconds left on the screen. */
  left: number;
  sum: number;
  stone: boolean;
  at: number;
}

/** What a pop is worth in looks: the rare ones are larger. */
const BIG = new Set<string>(['relic', 'setPiece', 'boss', 'cairn', 'teamRevive', 'cleanStage']);
const QUIET = new Set<string>(['stepUp', 'stepDown', 'saved', 'tokenReady']);

export class FlowDisplay {
  readonly element = h('div', 'sk-flow');
  readonly pops = h('div', 'sk-pops');
  private show = classToggler(this.element, 'is-on');
  private fever = classToggler(this.element, 'is-fever');
  private badge = h('b', 'sk-flow-badge');
  private badgeText = textSetter(this.badge);
  private score: (value: string) => void;
  private stepName: (value: string) => void;
  private stepShow: (on: boolean) => void;
  private fill: (percent: number) => void;
  private chainText: (value: string) => void;
  private chainFill: (percent: number) => void;
  private chainShow: (on: boolean) => void;
  private tokenFill: (percent: number) => void;
  private tokenReady: (on: boolean) => void;
  private mission = h('div', 'sk-flow-mission');
  private missionShow = classToggler(this.mission, 'is-on');
  private missionDone = classToggler(this.mission, 'is-done');
  private missionText: (value: string) => void;
  private missionCount: (value: string) => void;
  private lines: PopLine[] = [];
  private seen = 0;
  private multiplier = 0;
  private shownScore = -1;
  private shownChain = 0;
  private chainSpan = 1;
  private nameLeft = 0;
  private missionLeft = 0;
  private missions: MissionView[] = [];
  /** Progress last told, per mission; -1 for one that was done before this run. */
  private told: number[] = [];
  private look = 0;
  private greeted = false;
  /** The close call that is shown in its own place and gets no line here. */
  private taken = 0;
  private playUp: () => void;
  private playDown: () => void;
  private playToken: () => void;

  constructor(private kit: Kit) {
    const score = h('b', 'sk-num sk-flow-score');
    const step = h('span', 'sk-flow-step');
    const fill = h('i');
    const pipFill = h('i');
    const pip = h('span', 'sk-flow-token', pipFill);
    const chain = h('b', 'sk-num');
    const chainBar = h('i');
    const chainBox = h('div', 'sk-flow-chain', iconEl('stone'), chain, h('span', 'sk-flow-chainbar', chainBar));
    const missionText = h('span');
    const missionCount = h('b', 'sk-num');
    this.score = textSetter(score);
    this.stepName = textSetter(step);
    this.stepShow = classToggler(step, 'is-on');
    this.fill = fillSetter(fill);
    this.tokenFill = fillSetter(pipFill);
    this.tokenReady = classToggler(pip, 'is-ready');
    this.chainText = textSetter(chain);
    this.chainFill = fillSetter(chainBar);
    this.chainShow = classToggler(chainBox, 'is-on');
    this.missionText = textSetter(missionText);
    this.missionCount = textSetter(missionCount);
    this.mission.append(iconEl('star', 'is-goal'), iconEl('check', 'is-tick'), missionText, missionCount);
    this.element.append(h('div', 'sk-flow-card', this.badge, score, step, h('span', 'sk-flow-bar', fill), pip), chainBox, this.mission);
    const grow = [{ transform: 'none' }, { transform: 'scale(1.38)', offset: 0.35 }, { transform: 'none' }];
    this.playUp = moment(this.badge, grow, 260);
    this.playDown = moment(this.badge, [{ transform: 'none' }, { transform: 'scale(0.78)', offset: 0.4 }, { transform: 'none' }], 300);
    this.playToken = moment(pip, [{ transform: 'rotate(45deg)' }, { transform: 'rotate(45deg) scale(2.1)', offset: 0.35 }, { transform: 'rotate(45deg)' }], 420);
    for (let i = 0; i < LINES; i++) {
      const points = h('b', 'sk-num');
      const text = h('span');
      const el = h('div', 'sk-pop', points, text);
      const ms = LINE_SECONDS * 1000;
      this.lines.push({
        points: textSetter(points),
        text: textSetter(text),
        kind: classToggler(el, 'is-big'),
        play: moment(el, [
          { opacity: 0, transform: 'translateY(12px) scale(0.8)' }, { opacity: 1, transform: 'translateY(0) scale(1.08)', offset: 0.1 },
          { opacity: 1, transform: 'none', offset: 0.18 }, { opacity: 1, transform: 'none', offset: 0.72 }, { opacity: 0, transform: 'translateY(-10px)' },
        ], ms),
        calm: moment(el, [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], ms),
        grow: moment(points, [{ transform: 'scale(1.3)' }, { transform: 'none' }], 160),
        left: 0, sum: 0, stone: false, at: 0,
      });
      this.pops.append(el);
    }
  }

  /** A run is about to start: today's missions are read here, behind the loading screen. */
  begin(): void {
    this.reset();
    const { progress, save } = this.kit.ctx;
    this.missions = progress && save.data.tutorialDone ? progress.camp(progress.today()).missions : [];
    this.told = this.missions.map((m) => (m.done ? -1 : m.progress));
  }

  reset(): void {
    this.seen = this.taken = 0;
    this.greeted = false;
    this.multiplier = 0;
    this.shownScore = -1;
    this.shownChain = 0;
    this.nameLeft = this.missionLeft = 0;
    this.look = 0;
    this.stepShow(false);
    this.chainShow(false);
    this.missionShow(false);
    this.fever(false);
    this.show(false);
    for (const line of this.lines) line.left = 0;
  }

  relabel(): void {
    this.shownChain = 0;
    this.missionLeft = 0;
    this.missionShow(false);
  }

  /** Words and points of the close call that just happened, or null. Taken here, it gets no line of its own. */
  takeCloseCall(): string | null {
    const hud = this.kit.ctx.progress?.hud;
    if (!hud || !this.kit.ctx.save.data.tutorialDone) return null;
    for (let seq = hud.popCount; seq > Math.max(this.seen, hud.popCount - 3); seq--) {
      const pop = hud.pops[(seq - 1) % hud.pops.length];
      if (pop.kind !== 'nearMiss' && pop.kind !== 'perfectDodge') continue;
      this.taken = seq;
      return `${this.kit.t(pop.key)}  +${this.kit.num(pop.points)}`;
    }
    return null;
  }

  /** `dt`: seconds since the last reading. */
  update(dt: number): void {
    const { progress, save } = this.kit.ctx;
    const hud = progress?.hud;
    // Nothing of this while the first steps are being taught.
    if (!hud || !hud.active || !save.data.tutorialDone) return this.show(false);
    this.show(true);
    const { calm } = this.kit;
    for (const line of this.lines) if (line.left > 0) line.left -= dt;

    const { multiplier } = hud;
    if (multiplier !== this.multiplier) {
      const up = multiplier > this.multiplier;
      const first = this.multiplier === 0;
      this.multiplier = multiplier;
      this.badgeText(`×${multiplier}`);
      this.badge.dataset.step = String(multiplier);
      this.fever(multiplier >= 5);
      if (!first) {
        if (!calm) (up ? this.playUp : this.playDown)();
        // One note up the scale for each step; a soft low one on the way down.
        if (up) this.kit.play('flowStep', 0.8, 2 ** ([0, 0, 2, 4, 7, 9][multiplier] / 12));
        else this.kit.play('flowStep', 0.45, 0.6);
        if (up) this.kit.haptic(12);
        this.stepName(this.kit.t(hud.stepKey));
        this.stepShow(true);
        this.nameLeft = NAME_SECONDS;
      }
    }
    if (this.nameLeft > 0 && (this.nameLeft -= dt) <= 0) this.stepShow(false);
    this.fill(Math.round(hud.stepFill * 50) * 2);
    if (hud.score !== this.shownScore) {
      this.shownScore = hud.score;
      this.score(this.kit.num(hud.score));
    }
    this.tokenReady(hud.token > 0);
    this.tokenFill(Math.round(hud.tokenFill * 100));

    const chain = hud.chain >= CHAIN_FROM ? hud.chain : 0;
    if (chain !== this.shownChain) {
      this.shownChain = chain;
      this.chainShow(chain > 0);
      if (chain > 0) this.chainText(this.kit.t('meta.chain', { n: chain }));
    }
    if (chain > 0) {
      if (hud.chainLeft > this.chainSpan || hud.chain === CHAIN_FROM) this.chainSpan = Math.max(hud.chainLeft, 1);
      this.chainFill(Math.round((hud.chainLeft / this.chainSpan) * 25) * 4);
    }

    if (hud.popCount < this.seen) this.seen = 0;
    for (let seq = Math.max(this.seen + 1, hud.popCount - hud.pops.length + 1); seq <= hud.popCount; seq++) {
      if (seq !== this.taken) this.take(hud.pops[(seq - 1) % hud.pops.length], calm);
    }
    this.seen = hud.popCount;
    this.goals(dt);
  }

  private take(pop: Readonly<Pop>, calm: boolean): void {
    if (pop.kind === 'tokenReady' || pop.kind === 'saved') {
      if (!calm) this.playToken();
      this.kit.play('flowToken', 0.8, pop.kind === 'saved' ? 0.67 : 1);
      this.kit.haptic(pop.kind === 'saved' ? 25 : 12);
      // The step's place is free: a saved step did not change.
      this.stepName(this.kit.t(pop.key));
      this.stepShow(true);
      this.nameLeft = NAME_SECONDS;
    }
    if (QUIET.has(pop.kind)) return;
    const stone = pop.kind === 'stone';
    if (stone) {
      for (const line of this.lines) {
        if (!line.stone || line.left <= 0 || pop.at - line.at > JOIN_SECONDS) continue;
        line.sum += pop.points;
        line.at = pop.at;
        line.points(`+${this.kit.num(line.sum)}`);
        line.left = LINE_SECONDS;
        if (calm) line.calm();
        else {
          line.play();
          line.grow();
        }
        return;
      }
    }
    // The first free line, else the one that has been up longest.
    let line = this.lines[0];
    for (const other of this.lines) {
      if (other.left <= 0) {
        line = other;
        break;
      }
      if (other.left < line.left) line = other;
    }
    line.stone = stone;
    line.sum = pop.points;
    line.at = pop.at;
    line.left = LINE_SECONDS;
    line.points(`+${this.kit.num(pop.points)}`);
    line.text(this.kit.t(pop.key));
    line.kind(BIG.has(pop.kind));
    if (calm) line.calm();
    else line.play();
  }

  /** At the start, and whenever a mission has moved a good step or is done, one line says so. */
  private goals(dt: number): void {
    if (this.missionLeft > 0 && (this.missionLeft -= dt) <= 0) this.missionShow(false);
    if (this.missions.length === 0 || (this.look += dt) < 1) return;
    this.look = 0;
    const { progress } = this.kit.ctx;
    if (!this.greeted) {
      this.greeted = true;
      let best = -1;
      for (let i = 0; i < this.told.length; i++) if (this.told[i] >= 0 && (best < 0 || this.share(i) > this.share(best))) best = i;
      if (best >= 0) this.say(best, this.told[best]);
      return;
    }
    for (let i = 0; i < this.missions.length; i++) {
      const { target } = this.missions[i];
      if (this.told[i] < 0) continue;
      const now = Math.min(target, progress!.missionNow(i));
      const done = now >= target;
      if (!done && (this.missionLeft > 0 || now - this.told[i] < target * 0.34)) continue;
      this.say(i, now);
      this.told[i] = done ? -1 : now;
      if (done) this.kit.play('uiToast', 0.7);
      return;
    }
  }

  private share(i: number): number {
    return this.told[i] / this.missions[i].target;
  }

  private say(i: number, now: number): void {
    const { kit } = this;
    const { text, target } = this.missions[i];
    this.missionText(kit.line(text));
    this.missionCount(kit.t('meta.progress', { n: kit.num(now), target: kit.num(target) }));
    this.missionDone(now >= target);
    this.missionShow(true);
    this.missionLeft = MISSION_SECONDS;
  }
}
