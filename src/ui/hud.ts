/**
 * The in-run display. It is read ten times a second, not every frame: the bars and markers
 * glide between readings on the compositor. A write to the page happens only when a value
 * changed, layout is never read, and nothing is allocated per frame.
 */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import type { CharacterId, CreatureInfo, CreatureKind, ExpressionId, GameEvents, HazardKind, RunPlan, RunStatus, SetPieceKind } from '../core/types';
import { beastUrl } from './art';
import { attrSetter, classToggler, fillSetter, h, iconEl, moment, textSetter } from './dom';
import { FlowDisplay } from './flow';
import { icon } from './icons';
import type { Kit } from './kit';
import { flashesOnDamage, hitAngle, percent, projectThreat, wantsThreatMarker, type ArrowPlacement, type EdgeInsets } from './logic';

const ARROWS = 6;
const INSETS: EdgeInsets = { left: 34, right: 34, top: 92, bottom: 84 };
/** Seconds between two "close call" flourishes. */
const NEAR_MISS_GAP = 1.2;
/** Seconds between two readings; meters and markers take turns, so each gets half of them. */
const TICK = 0.05;

interface Meter {
  low: (on: boolean) => void;
  fill: (percent: number) => void;
  ghost: ((percent: number) => void) | null;
  shown: number;
  spoken: number;
  row: HTMLElement;
}

interface Arrow {
  el: HTMLElement;
  /** The creature it follows, or -1 when free. Kept, so markers never swap places. */
  id: number;
  seen: boolean;
  x: number;
  y: number;
  angle: number;
  turner: HTMLElement;
  show: (on: boolean) => void;
  sensed: (on: boolean) => void;
  boss: (on: boolean) => void;
  face: (value: string) => void;
}

const FACES = Object.fromEntries(
  (['yeti', 'wraith', 'guardian', 'crawler', 'leopard', 'wolf', 'bear', 'yak'] as CreatureKind[]).map((kind) => [kind, beastUrl(kind)]),
) as Record<CreatureKind, string>;

export class Hud {
  readonly element = h('div', 'sk-hud');
  /** Letterbox, title cards and urgent banners: stays when the display hides. */
  readonly over = h('div', 'sk-over');
  /** The direction a blow came from, under the controls. */
  readonly effects = h('div', 'sk-effects');
  private meters: Record<'health' | 'warmth' | 'stamina', Meter>;
  private progressFill: (percent: number) => void;
  private ticks = h('div', 'sk-ticks');
  private tickEls: HTMLElement[] = [];
  private plan: RunPlan | null = null;
  private stageShown = -1;
  private sense = 0;
  private due = 0;
  private turn = false;
  private width = 0;
  private height = 0;
  private biome: (value: string) => void;
  private stones: (value: string) => void;
  private rope = h('div', 'sk-chip sk-rope', iconEl('rope'));
  private ropeShow: (on: boolean) => void;
  private pause: HTMLButtonElement;
  private boss = h('div', 'sk-boss');
  private bossName: (value: string) => void;
  private bossFill: (percent: number) => void;
  private bossShow: (on: boolean) => void;
  private arrows: Arrow[] = [];
  private banner = h('div', 'sk-banner');
  private bannerTimer = 0;
  private pendingStage: number | null = null;
  private face = h('span', 'sk-portrait sk-hud-face');
  private faceImage: HTMLImageElement | null = null;
  private faces = new Map<ExpressionId, string>();
  private faceFor: CharacterId | null = null;
  private faceShown: ExpressionId | null = null;
  private vitals = h('div', 'sk-vitals');
  private shownStones = -1;
  private stonesChip: HTMLElement;
  private urgent = h('div', 'sk-urgent');
  private urgentText = h('b');
  private urgentTimer = 0;
  private piece: SetPieceKind | null = null;
  private near = h('div', 'sk-near');
  private nearText = textSetter(this.near);
  private flow: FlowDisplay;
  private lastNear = -10;
  private clock = 0;
  private cine = h('div', 'sk-cine');
  private cineTitle = h('div', 'sk-cine-title');
  private cineTimer = 0;
  private direction = h('div', 'sk-hitdir');
  private hasBoss = false;
  private playHit: () => void;
  private playJolt: () => void;
  private playNear: () => void;
  private playNearCalm: () => void;
  private playStones: () => void;
  private measure = () => {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
  };
  private lastHit = 0;
  private hazard = h('div', 'sk-hazard');
  private hazardText = h('span');
  private hazardTime = 0;
  private hazardX = -1;
  private hazardY = -1;
  private bossKind: CreatureKind | null = null;
  private hazardAt = new THREE.Vector3();
  private camera = new THREE.Vector3();
  private placement: ArrowPlacement = { onScreen: false, x: 0, y: 0, angle: 0 };

  constructor(private kit: Kit) {
    const meter = (id: 'health' | 'warmth' | 'stamina', iconName: 'heart' | 'flame' | 'bolt'): [HTMLElement, Meter] => {
      const fill = h('i');
      // Only a wound leaves a trace behind it; the other two just drain.
      const ghost = id === 'health' ? h('i', 'ghost') : null;
      const bar = h('div', 'sk-bar', ghost, fill);
      const row = h('div', `sk-meter is-${id}`, iconEl(iconName), bar);
      row.setAttribute('role', 'progressbar');
      row.setAttribute('aria-valuemin', '0');
      row.setAttribute('aria-valuemax', '100');
      return [row, { low: classToggler(row, 'is-low'), fill: fillSetter(fill), ghost: ghost && fillSetter(ghost), shown: -1, spoken: -1, row }];
    };
    const [healthRow, health] = meter('health', 'heart');
    const [warmthRow, warmth] = meter('warmth', 'flame');
    const [staminaRow, stamina] = meter('stamina', 'bolt');
    this.meters = { health, warmth, stamina };

    const fill = h('i');
    this.progressFill = fillSetter(fill);
    const biome = h('span', 'sk-biome-name');
    this.biome = textSetter(biome);
    const progress = h('div', 'sk-progress', h('div', 'sk-track', fill, this.ticks), biome);

    const stones = h('b', 'sk-num');
    this.stones = textSetter(stones);
    this.stonesChip = h('div', 'sk-chip sk-stones', iconEl('stone'), stones);
    this.pause = kit.button({
      action: 'pause',
      icon: 'pause',
      className: 'sk-round sk-pause-btn',
      onTap: () => kit.ctx.flow.pause(),
    });

    const bossFill = h('i');
    const bossName = h('b');
    const bossGhost = h('i', 'ghost');
    this.boss.append(bossName, h('div', 'sk-bar', bossGhost, bossFill));
    const setFill = fillSetter(bossFill);
    const setGhost = fillSetter(bossGhost);
    this.bossName = textSetter(bossName);
    this.bossFill = (value) => {
      setFill(value);
      setGhost(value);
    };
    this.bossShow = classToggler(this.boss, 'is-on');

    this.ropeShow = classToggler(this.rope, 'is-on');
    this.rope.setAttribute('role', 'img');
    this.element.append(
      this.vitals,
      progress,
      h('div', 'sk-hud-right', this.rope, this.stonesChip, this.pause),
      this.boss,
      this.banner,
    );
    this.vitals.append(this.face, h('div', 'sk-meters', healthRow, warmthRow, staminaRow));

    for (let i = 0; i < ARROWS; i++) {
      const el = h('div', 'sk-arrow');
      const face = h('img');
      face.alt = '';
      el.innerHTML = `<span class="sk-arrow-turn">${icon('chevron')}</span>`;
      el.append(face);
      this.arrows.push({
        el,
        id: -1,
        seen: false,
        x: -999,
        y: -999,
        angle: -9,
        turner: el.firstElementChild as HTMLElement,
        show: classToggler(el, 'is-on'),
        sensed: classToggler(el, 'is-sensed'),
        boss: classToggler(el, 'is-boss'),
        face: attrSetter(face, 'src'),
      });
      this.element.append(el);
    }
    this.flow = new FlowDisplay(kit);
    this.element.append(this.flow.element, this.flow.pops);
    this.hazard.append(iconEl('warn'), this.hazardText);
    this.element.append(this.hazard);

    // An arc drawn once and turned towards the blow; only its opacity ever animates.
    this.direction.innerHTML =
      '<svg viewBox="0 0 260 260" aria-hidden="true"><path class="wide" d="M239.500 65.500a127 127 0 0 1 0 129"/><path d="M247.300 85a126 126 0 0 1 0 90"/></svg>';
    this.effects.append(this.direction);
    this.playHit = moment(this.direction, [{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], 700);
    const shove = (x: number, offset?: number) => ({ transform: `translateX(${x}px)`, offset });
    this.playJolt = moment(this.vitals, [shove(0), shove(-5, 0.2), shove(4, 0.45), shove(-2, 0.7), shove(0)], 300);
    this.playStones = moment(this.stonesChip, [{ transform: 'none' }, { transform: 'scale(1.16)', offset: 0.35 }, { transform: 'none' }], 350);
    const near = (opacity: number, rest: string, offset?: number) => ({ opacity, offset, transform: `translateX(-50%) ${rest}` });
    this.playNear = moment(this.near, [near(0, 'scale(1.5)'), near(1, 'scale(1)', 0.16), near(1, 'scale(1)', 0.62), near(0, 'translateY(-12px)')], 850);
    this.playNearCalm = moment(this.near, [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], 850);
    // The window's size costs a layout to ask for, so it is asked for only when it changes.
    window.addEventListener('resize', this.measure);
    this.measure();

    this.urgent.append(iconEl('warn'), this.urgentText);
    this.urgent.setAttribute('role', 'alert');
    this.cine.append(h('i', 'top'), h('i', 'bottom'), this.cineTitle);
    // A tap ends the letterbox early. It is only the picture: the moment itself runs on.
    this.cine.addEventListener('pointerdown', () => this.endCinematic());
    this.over.append(this.cine, this.urgent, this.near);
    this.relabel();
  }

  relabel(): void {
    const t = (key: string) => this.kit.t(key);
    this.meters.health.row.setAttribute('aria-label', t('ui.hud.health'));
    this.meters.warmth.row.setAttribute('aria-label', t('ui.hud.warmth'));
    this.meters.stamina.row.setAttribute('aria-label', t('ui.hud.stamina'));
    this.pause.setAttribute('aria-label', t('ui.hud.pause'));
    this.rope.setAttribute('aria-label', t('ui.hud.rope'));
    this.plan = null;
    this.bossKind = null;
    this.flow.relabel();
    if (this.piece) this.urgentText.textContent = t(`ui.piece.${this.piece}`);
  }

  dispose(): void {
    window.removeEventListener('resize', this.measure);
  }

  /** The run is laid out and about to start. */
  begin(): void {
    this.flow.begin();
  }

  /** A new run: clear what belonged to the old one. */
  reset(): void {
    this.flow.reset();
    this.hazardTime = 0;
    this.hazard.classList.remove('is-on');
    this.banner.classList.remove('is-on');
    this.bannerTimer = 0;
    this.pendingStage = null;
    this.plan = null;
    this.due = 0;
    this.showBoss(false);
    this.ropeShow(false);
    for (const arrow of this.arrows) this.freeArrow(arrow);
    this.piece = null;
    this.urgentTimer = 0;
    this.setUrgent('');
    this.lastNear = -10;
    this.faceFor = null;
    this.shownStones = -1;
    this.endCinematic();
  }

  stageEntered(index: number): void {
    this.pendingStage = index;
  }

  /** A blow or a rock just missed. */
  nearMiss(): void {
    if (this.clock - this.lastNear < NEAR_MISS_GAP) return;
    this.lastNear = this.clock;
    this.nearText(this.flow.takeCloseCall() ?? this.kit.t('ui.thrill.near'));
    if (this.kit.calm) this.playNearCalm();
    else this.playNear();
    this.kit.haptic([12, 30, 12]);
  }

  cinematic(event: GameEvents['thrill:cinematic']): void {
    const { kit } = this;
    this.cineTimer = Math.max(0.6, event.seconds);
    const title = event.titleKey ? kit.name(event.titleKey) : '';
    this.cineTitle.replaceChildren();
    if (title) {
      const kicker = kit.name(`ui.cine.${event.kind}`);
      if (kicker && kicker !== title) this.cineTitle.append(h('small', 'sk-kicker', kicker));
      this.cineTitle.append(h('h2', '', title));
      if (event.kind === 'summit') this.cineTitle.append(kit.flags());
    }
    this.cine.classList.add('is-on');
    this.over.parentElement?.classList.add('is-cine');
  }

  private endCinematic(): void {
    this.cineTimer = 0;
    this.cine.classList.remove('is-on');
    this.over.parentElement?.classList.remove('is-cine');
  }

  setPieceStarted(kind: SetPieceKind): void {
    this.piece = kind;
    this.urgentText.textContent = this.kit.t(`ui.piece.${kind}`);
    this.setUrgent('is-on');
    this.urgentTimer = 2.4;
    this.kit.haptic([40, 60, 40, 60, 80]);
  }

  setPieceEnded(kind: SetPieceKind, survived: boolean): void {
    if (this.piece !== kind) return;
    this.piece = null;
    if (!survived) {
      this.setUrgent('');
      return;
    }
    this.urgentText.textContent = this.kit.t('ui.piece.survived');
    this.setUrgent('is-on is-safe');
    this.urgentTimer = 1.8;
  }

  private setUrgent(state: string): void {
    this.urgent.className = `sk-urgent ${state}`;
    this.over.parentElement?.classList.toggle('has-urgent', state !== '');
  }

  private showBoss(on: boolean): void {
    if (on === this.hasBoss) return;
    this.hasBoss = on;
    this.bossShow(on);
    this.over.parentElement?.classList.toggle('has-boss', on);
  }

  private updateUrgent(dt: number): void {
    this.clock += dt;
    if (this.cineTimer > 0 && (this.cineTimer -= dt) <= 0) this.endCinematic();
    if (this.urgentTimer <= 0 || (this.urgentTimer -= dt) > 0) return;
    // While the danger lasts the banner shrinks to a chip; afterwards it goes.
    if (this.piece) this.urgent.classList.add('is-chip');
    else this.setUrgent('');
  }

  /** The climber's face in the corner says how they are doing. */
  private updateFace(id: CharacterId, health: number, warmth: number): void {
    if (this.faceFor !== id) {
      this.faceFor = id;
      this.faceShown = null;
      this.faces.clear();
      // Drawn once up front, so no picture is ever made in the middle of a fight.
      const wanted: ExpressionId[] = this.kit.ctx.render.tier === 'low' ? ['neutral'] : ['neutral', 'strained', 'hurt', 'cold'];
      for (const expression of wanted) {
        const url = this.kit.portraitUrl(id, 160, expression === 'neutral' ? undefined : expression);
        if (url) this.faces.set(expression, url);
      }
      this.face.replaceChildren(...this.kit.portrait(id).childNodes);
      this.faceImage = this.face.querySelector('img');
    }
    const mood: ExpressionId = health <= 30 ? 'hurt' : warmth <= 25 ? 'cold' : health <= 60 ? 'strained' : 'neutral';
    if (mood === this.faceShown) return;
    this.faceShown = mood;
    const url = this.faces.get(mood);
    if (url && this.faceImage) this.faceImage.src = url;
  }

  onDamage(event: GameEvents['player:damaged']): void {
    // Cold drains second by second; the renderer's frozen edges already say so.
    if (!flashesOnDamage(event.source, event.amount)) return;
    const now = performance.now();
    if (now - this.lastHit < 120) return;
    this.lastHit = now;
    // The bar answers the blow at once, not at its next turn.
    this.due = 0;
    this.turn = false;
    if (!this.kit.calm) this.playJolt();
    this.kit.haptic(45);
    if (!event.from) return;
    const camera = this.kit.ctx.render.camera;
    camera.updateMatrixWorld();
    // Measured from the hero, not the camera: something between the two is behind.
    const hero = this.camera.copy(this.kit.ctx.player.position).applyMatrix4(camera.matrixWorldInverse);
    const heroX = hero.x;
    const heroZ = hero.z;
    const local = this.camera.copy(event.from).applyMatrix4(camera.matrixWorldInverse);
    const angle = hitAngle(local.x, local.z, heroX, heroZ);
    this.direction.style.transform = `rotate(${angle.toFixed(2)}rad)`;
    this.playHit();
  }

  onHazard(kind: HazardKind, position: THREE.Vector3): void {
    if (position.distanceTo(this.kit.ctx.player.position) > 16) return;
    this.hazardAt.copy(position);
    this.hazardTime = 1.6;
    this.hazardText.textContent = this.kit.name(`hazard.${kind}.name`) || this.kit.name(`cause.${kind}`, kind);
    this.kit.ctx.render.camera.updateMatrixWorld();
    this.placeHazard();
    this.hazard.classList.add('is-on');
  }

  private setMeter(meter: Meter, value: number, max: number): number {
    const p = percent(value, max);
    if (p === meter.shown) return p;
    meter.shown = p;
    meter.fill(p);
    meter.ghost?.(p);
    meter.low(p <= 30);
    if (Math.abs(p - meter.spoken) >= 5 || p === 0 || p === 100) {
      meter.spoken = p;
      meter.row.setAttribute('aria-valuenow', String(p));
    }
    return p;
  }

  update(dt: number): void {
    this.updateUrgent(dt);
    if (this.hazardTime > 0 && (this.hazardTime -= dt) <= 0) this.hazard.classList.remove('is-on');
    if (this.bannerTimer > 0 && (this.bannerTimer -= dt) <= 0) this.banner.classList.remove('is-on');
    if ((this.due -= dt) > 0) return;
    this.due = Math.max(0, this.due + TICK);
    const run = this.kit.ctx.gameplay.run;
    if (!run) return;
    this.turn = !this.turn;
    if (this.turn) {
      this.readRun(run);
      return;
    }
    this.readThreats();
    this.flow.update(TICK * 2);
  }

  private readRun(run: RunStatus): void {
    const v = this.kit.ctx.vitals;
    const health = this.setMeter(this.meters.health, v.health, v.maxHealth);
    const warmth = this.setMeter(this.meters.warmth, v.warmth, v.maxWarmth);
    this.setMeter(this.meters.stamina, v.stamina, v.maxStamina);
    this.updateFace(run.characterId, health, warmth);

    const plan = run.plan;
    if (plan !== this.plan) this.newPlan(plan, run.characterId);
    const progress = Math.max(0, Math.min(1, run.distance / plan.length || 0));
    this.progressFill(Math.round(progress * 200) / 2);
    const passed = Math.min(plan.stages.length - 1, run.stageIndex);
    if (passed !== this.stageShown) {
      this.stageShown = passed;
      for (let i = 0; i < this.tickEls.length; i++) this.tickEls[i].classList.toggle('is-passed', i < passed);
      const stage = plan.stages[passed];
      if (stage) this.biome(this.kit.name(`biome.${stage.biome}.name`, stage.biome));
    }
    if (run.stones !== this.shownStones) {
      if (this.shownStones >= 0 && !this.kit.calm) this.playStones();
      this.shownStones = run.stones;
      this.stones(this.kit.num(run.stones));
    }
    this.ropeShow(run.tools.rope > 0);
    if (this.pendingStage !== null) this.announceStage(plan, this.pendingStage);
  }

  /** A route seen for the first time (or in another language): its stops and its climber. */
  private newPlan(plan: RunPlan, characterId: CharacterId): void {
    this.plan = plan;
    this.stageShown = -1;
    this.sense = getCharacterDef(characterId).perk.senseRadius;
    this.tickEls = plan.stages.map((stage) => {
      const tick = h('span');
      tick.style.left = `${(stage.zEnd / plan.length) * 100}%`;
      return tick;
    });
    this.ticks.replaceChildren(...this.tickEls);
  }

  private announceStage(plan: RunPlan, index: number): void {
    this.pendingStage = null;
    const entered = plan.stages[index];
    if (!entered) return;
    this.banner.replaceChildren(
      h('small', '', this.kit.t('ui.hud.stage', { n: index + 1, total: plan.stages.length })),
      h('b', '', this.kit.name(`biome.${entered.biome}.name`, entered.biome)),
      this.kit.flags(),
    );
    this.banner.classList.add('is-on');
    this.bannerTimer = 2.6;
  }

  private project(point: THREE.Vector3): ArrowPlacement {
    const camera = this.kit.ctx.render.camera;
    const local = this.camera.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const tan = Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom || 1);
    return projectThreat(local.x, local.y, local.z, tan, camera.aspect, this.width, this.height, INSETS, this.placement);
  }

  private freeArrow(arrow: Arrow): void {
    arrow.id = -1;
    arrow.show(false);
  }

  /** The marker already following this creature, else a free one that has faded out. */
  private arrowFor(id: number): Arrow | null {
    let free: Arrow | null = null;
    for (const arrow of this.arrows) {
      if (arrow.id === id) return arrow;
      if (arrow.id === -1 && !arrow.seen) free ??= arrow;
    }
    return free;
  }

  private readThreats(): void {
    const ctx = this.kit.ctx;
    const hero = ctx.player.position;
    const list = ctx.creatures.list();
    const { arrows } = this;
    if (list.length > 0 || this.hazardTime > 0) ctx.render.camera.updateMatrixWorld();
    for (const arrow of arrows) arrow.seen = false;
    let boss: CreatureInfo | null = null;
    // Alerted creatures claim the markers first; merely sensed ones take what is left.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.health <= 0 || c.alerted !== (pass === 0)) continue;
        if (c.boss && c.alerted) boss = c;
        const dx = c.position.x - hero.x;
        const dz = c.position.z - hero.z;
        const sensed = dx * dx + dz * dz <= this.sense * this.sense;
        if (!c.alerted && !sensed) continue;
        const p = this.project(c.position);
        if (!wantsThreatMarker(c.kind, c.alerted, sensed, p.onScreen)) continue;
        const arrow = this.arrowFor(c.id);
        if (!arrow) continue;
        const known = arrow.id === c.id;
        arrow.id = c.id;
        arrow.seen = true;
        this.place(arrow, p);
        arrow.sensed(!c.alerted);
        arrow.boss(c.boss);
        arrow.face(FACES[c.kind]);
        // A new marker is put in place first and shown at the next reading, so it never flies in.
        if (known) arrow.show(true);
      }
    }
    for (const arrow of arrows) if (!arrow.seen && arrow.id !== -1) this.freeArrow(arrow);
    this.showBoss(boss !== null);
    if (boss) {
      if (boss.kind !== this.bossKind) {
        this.bossKind = boss.kind;
        this.bossName(this.kit.name(`creature.${boss.kind}.name`, boss.kind));
      }
      this.bossFill(percent(boss.health, boss.maxHealth));
    }
    if (this.hazardTime > 0) this.placeHazard();
  }

  private place(arrow: Arrow, p: ArrowPlacement): void {
    const x = Math.round(p.x);
    const y = Math.round(p.y) - (p.onScreen ? 34 : 0);
    if (Math.abs(x - arrow.x) + Math.abs(y - arrow.y) >= 2) {
      arrow.x = x;
      arrow.y = y;
      arrow.el.style.transform = `translate(${x}px, ${y}px)`;
    }
    const angle = p.onScreen ? Math.PI / 2 : p.angle;
    if (Math.abs(angle - arrow.angle) < 0.06) return;
    arrow.angle = angle;
    arrow.turner.style.transform = `rotate(${angle.toFixed(2)}rad)`;
  }

  private placeHazard(): void {
    const p = this.project(this.hazardAt);
    const x = Math.round(Math.max(70, Math.min(this.width - 70, p.x)));
    const y = Math.round(Math.max(100, Math.min(this.height - 110, p.y - 40)));
    if (x === this.hazardX && y === this.hazardY) return;
    this.hazardX = x;
    this.hazardY = y;
    this.hazard.style.transform = `translate(${x}px, ${y}px)`;
  }
}
