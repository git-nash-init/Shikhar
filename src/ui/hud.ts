/** The in-run display. Every write to the DOM is skipped unless the value changed. */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import type { CreatureInfo, GameEvents, HazardKind } from '../core/types';
import { classToggler, h, iconEl, styleSetter, textSetter } from './dom';
import { icon } from './icons';
import type { Kit } from './kit';
import { flashesOnDamage, hitAngle, percent, projectThreat, wantsThreatMarker, type ArrowPlacement, type EdgeInsets } from './logic';

const ARROWS = 6;
const INSETS: EdgeInsets = { left: 30, right: 30, top: 78, bottom: 84 };

interface Meter {
  root: (on: boolean) => void;
  fill: (value: string) => void;
  label: HTMLElement;
}

interface Arrow {
  el: HTMLElement;
  move: (value: string) => void;
  turn: (value: string) => void;
  show: (on: boolean) => void;
  sensed: (on: boolean) => void;
  boss: (on: boolean) => void;
}

export class Hud {
  readonly element = h('div', 'sk-hud');
  /** Full-screen tints, under the controls. */
  readonly effects = h('div', 'sk-effects');
  private meters: Record<'health' | 'warmth' | 'stamina', Meter>;
  private progressFill: (value: string) => void;
  private ticks = h('div', 'sk-ticks');
  private tickKey = '';
  private biome: (value: string) => void;
  private stones: (value: string) => void;
  private rope = h('div', 'sk-chip sk-rope', iconEl('rope'));
  private ropeShow: (on: boolean) => void;
  private pause: HTMLButtonElement;
  private boss = h('div', 'sk-boss');
  private bossName: (value: string) => void;
  private bossFill: (value: string) => void;
  private bossShow: (on: boolean) => void;
  private arrows: Arrow[] = [];
  private banner = h('div', 'sk-banner');
  private bannerTimer = 0;
  private pendingStage: number | null = null;
  private frost: (value: string) => void;
  private damage = h('div', 'sk-damage');
  private direction = h('div', 'sk-hitdir');
  private lastHit = 0;
  private hazard = h('div', 'sk-hazard');
  private hazardText = h('span');
  private hazardTime = 0;
  private hazardAt = new THREE.Vector3();
  private camera = new THREE.Vector3();
  private placement: ArrowPlacement = { onScreen: false, x: 0, y: 0, angle: 0 };

  constructor(private kit: Kit) {
    const meter = (id: 'health' | 'warmth' | 'stamina', iconName: 'heart' | 'snow' | 'bolt'): [HTMLElement, Meter] => {
      const fill = h('i');
      const bar = h('div', 'sk-bar', fill);
      const row = h('div', `sk-meter is-${id}`, iconEl(iconName), bar);
      row.setAttribute('role', 'progressbar');
      row.setAttribute('aria-valuemin', '0');
      row.setAttribute('aria-valuemax', '100');
      return [row, { root: classToggler(row, 'is-low'), fill: styleSetter(fill, 'transform'), label: row }];
    };
    const [healthRow, health] = meter('health', 'heart');
    const [warmthRow, warmth] = meter('warmth', 'snow');
    const [staminaRow, stamina] = meter('stamina', 'bolt');
    this.meters = { health, warmth, stamina };

    const fill = h('i');
    this.progressFill = styleSetter(fill, 'transform');
    const biome = h('span', 'sk-biome-name');
    this.biome = textSetter(biome);
    const progress = h('div', 'sk-progress', h('div', 'sk-track', fill, this.ticks), biome);

    const stones = h('b');
    this.stones = textSetter(stones);
    this.pause = kit.button({
      action: 'pause',
      icon: 'pause',
      className: 'sk-icon-btn sk-pause-btn',
      onTap: () => kit.ctx.flow.pause(),
    });

    const bossFill = h('i');
    const bossName = h('b');
    this.boss.append(bossName, h('div', 'sk-bar', bossFill));
    this.bossName = textSetter(bossName);
    this.bossFill = styleSetter(bossFill, 'transform');
    this.bossShow = classToggler(this.boss, 'is-on');

    this.ropeShow = classToggler(this.rope, 'is-on');
    this.rope.setAttribute('role', 'img');
    this.element.append(
      h('div', 'sk-meters', healthRow, warmthRow, staminaRow),
      progress,
      h('div', 'sk-hud-right', this.rope, h('div', 'sk-chip sk-stones', iconEl('stone'), stones), this.pause),
      this.boss,
      this.banner,
    );

    for (let i = 0; i < ARROWS; i++) {
      const el = h('div', 'sk-arrow');
      el.innerHTML = icon('chevron');
      this.arrows.push({
        el,
        move: styleSetter(el, 'transform'),
        turn: styleSetter(el.firstElementChild as SVGElement, 'transform'),
        show: classToggler(el, 'is-on'),
        sensed: classToggler(el, 'is-sensed'),
        boss: classToggler(el, 'is-boss'),
      });
      this.element.append(el);
    }
    this.hazard.append(iconEl('warn'), this.hazardText);
    this.element.append(this.hazard);

    const frost = h('div', 'sk-frost');
    this.frost = styleSetter(frost, 'opacity');
    this.effects.append(frost, this.damage, this.direction);
    this.relabel();
  }

  relabel(): void {
    const t = (key: string) => this.kit.t(key);
    this.meters.health.label.setAttribute('aria-label', t('ui.hud.health'));
    this.meters.warmth.label.setAttribute('aria-label', t('ui.hud.warmth'));
    this.meters.stamina.label.setAttribute('aria-label', t('ui.hud.stamina'));
    this.pause.setAttribute('aria-label', t('ui.hud.pause'));
    this.rope.setAttribute('aria-label', t('ui.hud.rope'));
    this.tickKey = '';
  }

  /** A new run: clear what belonged to the old one. */
  reset(): void {
    this.hazardTime = 0;
    this.hazard.classList.remove('is-on');
    this.banner.classList.remove('is-on');
    this.damage.classList.remove('is-on');
    this.direction.classList.remove('is-on');
    this.bannerTimer = 0;
    this.pendingStage = null;
    this.tickKey = '';
    this.bossShow(false);
    this.ropeShow(false);
    for (const arrow of this.arrows) arrow.show(false);
    this.frost('0');
  }

  stageEntered(index: number): void {
    this.pendingStage = index;
  }

  onDamage(event: GameEvents['player:damaged']): void {
    // Cold drains second by second; the frost tint already says so.
    if (!flashesOnDamage(event.source, event.amount)) return;
    const now = performance.now();
    if (now - this.lastHit < 120) return;
    this.lastHit = now;
    this.restart(this.damage);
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
    this.direction.style.setProperty('--angle', `${angle}rad`);
    this.restart(this.direction);
  }

  onHazard(kind: HazardKind, position: THREE.Vector3): void {
    if (position.distanceTo(this.kit.ctx.player.position) > 16) return;
    this.hazardAt.copy(position);
    this.hazardTime = 1.6;
    this.hazardText.textContent = this.kit.name(`hazard.${kind}.name`) || this.kit.name(`cause.${kind}`, kind);
    this.hazard.classList.add('is-on');
  }

  private restart(element: HTMLElement): void {
    element.classList.remove('is-on');
    void element.offsetWidth; // one reflow per hit, to replay the animation
    element.classList.add('is-on');
  }

  private setMeter(meter: Meter, value: number, max: number): number {
    const p = percent(value, max);
    meter.fill(`scaleX(${p / 100})`);
    meter.label.ariaValueNow !== String(p) && (meter.label.ariaValueNow = String(p));
    meter.root(p <= 30);
    return p;
  }

  update(dt: number): void {
    const ctx = this.kit.ctx;
    const run = ctx.gameplay.run;
    if (!run) return;
    const v = ctx.vitals;
    this.setMeter(this.meters.health, v.health, v.maxHealth);
    const warmth = this.setMeter(this.meters.warmth, v.warmth, v.maxWarmth);
    this.setMeter(this.meters.stamina, v.stamina, v.maxStamina);
    this.frost((Math.round(Math.max(0, Math.min(1, (40 - warmth) / 40)) * 20) / 20).toString());

    const plan = run.plan;
    const tickKey = `${plan.seed}:${plan.stages.length}`;
    if (tickKey !== this.tickKey) {
      this.tickKey = tickKey;
      this.ticks.replaceChildren();
      for (const stage of plan.stages) {
        const tick = h('span');
        tick.style.left = `${(stage.zEnd / plan.length) * 100}%`;
        this.ticks.append(tick);
      }
    }
    const progress = Math.max(0, Math.min(1, run.distance / plan.length || 0));
    this.progressFill(`scaleX(${Math.round(progress * 400) / 400})`);
    const passed = Math.min(plan.stages.length - 1, run.stageIndex);
    for (let i = 0; i < this.ticks.children.length; i++) {
      const tick = this.ticks.children[i] as HTMLElement;
      const reached = i < passed;
      if (tick.classList.contains('is-passed') !== reached) tick.classList.toggle('is-passed', reached);
    }
    const stage = plan.stages[passed];
    if (stage) this.biome(this.kit.name(`biome.${stage.biome}.name`, stage.biome));
    this.stones(this.kit.num(run.stones));
    this.ropeShow(run.tools.rope > 0);

    if (this.pendingStage !== null) {
      const index = this.pendingStage;
      this.pendingStage = null;
      const entered = plan.stages[index];
      if (entered) {
        this.banner.replaceChildren(
          h('small', '', this.kit.t('ui.hud.stage', { n: index + 1, total: plan.stages.length })),
          h('b', '', this.kit.name(`biome.${entered.biome}.name`, entered.biome)),
          this.kit.flags(),
        );
        this.banner.classList.add('is-on');
        this.bannerTimer = 2.6;
      }
    }
    if (this.bannerTimer > 0 && (this.bannerTimer -= dt) <= 0) this.banner.classList.remove('is-on');

    this.updateThreats(getCharacterDef(run.characterId).perk.senseRadius);
    this.updateHazard(dt);
  }

  private project(point: THREE.Vector3): ArrowPlacement {
    const camera = this.kit.ctx.render.camera;
    const local = this.camera.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const tan = Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom || 1);
    return projectThreat(local.x, local.y, local.z, tan, camera.aspect, window.innerWidth, window.innerHeight, INSETS, this.placement);
  }

  private updateThreats(senseRadius: number): void {
    const ctx = this.kit.ctx;
    const hero = ctx.player.position;
    ctx.render.camera.updateMatrixWorld();
    const list = ctx.creatures.list();
    let used = 0;
    let boss: CreatureInfo | null = null;
    // Alerted creatures claim the arrows first; merely sensed ones take what is left.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.health <= 0 || c.alerted !== (pass === 0)) continue;
        if (c.boss && c.alerted) boss = c;
        if (used >= ARROWS) continue;
        const dx = c.position.x - hero.x;
        const dz = c.position.z - hero.z;
        const sensed = dx * dx + dz * dz <= senseRadius * senseRadius;
        if (!c.alerted && !sensed) continue;
        const p = this.project(c.position);
        if (!wantsThreatMarker(c.kind, c.alerted, sensed, p.onScreen)) continue;
        const arrow = this.arrows[used++];
        arrow.move(`translate(${Math.round(p.x)}px, ${Math.round(p.y) - (p.onScreen ? 28 : 0)}px)`);
        arrow.turn(`rotate(${(p.onScreen ? Math.PI / 2 : p.angle).toFixed(2)}rad)`);
        arrow.sensed(!c.alerted);
        arrow.boss(c.boss);
        arrow.show(true);
      }
    }
    for (let i = used; i < ARROWS; i++) this.arrows[i].show(false);
    this.bossShow(boss !== null);
    if (boss) {
      this.bossName(this.kit.name(`creature.${boss.kind}.name`, boss.kind));
      this.bossFill(`scaleX(${percent(boss.health, boss.maxHealth) / 100})`);
    }
  }

  private updateHazard(dt: number): void {
    if (this.hazardTime <= 0) return;
    this.hazardTime -= dt;
    if (this.hazardTime <= 0) {
      this.hazard.classList.remove('is-on');
      return;
    }
    const p = this.project(this.hazardAt);
    const x = Math.max(70, Math.min(window.innerWidth - 70, p.x));
    const y = Math.max(100, Math.min(window.innerHeight - 110, p.y - 40));
    this.hazard.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
}
