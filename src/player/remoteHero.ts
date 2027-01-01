/**
 * A teammate's figure. The same climber and the same poses as one's own hero, led by what the
 * network says instead of by the fingers. Built behind the loading screen; nothing is made in play.
 */
import * as THREE from 'three';
import { clamp, damp } from '../core/noise';
import type { CharacterId, GameContext, PlayerMoveState, RemoteHero } from '../core/types';
import type { HeroSample } from '../net';
import { Pace, bodyRate, faceRate, inView } from './attention';
import { gradeFor, type FigureMaterials } from './figure';
import { HumanRig } from './humanRig';
import { Showing } from './gestures';
import { Snowball } from './snowball';
import { ATTACK, DODGE, angleDelta } from './movement';

const COLLAPSE_SECONDS = 1.2;
const RISE_SECONDS = 1.15;
/** Within this much of the local ground the feet are on it: the two games differ by a hair. */
const PLANT = 0.5;
/** Teammates are heard, but under one's own steps. */
const QUIETER = 0.5;
const HEARD = 22;

/** What a figure is to do with the newest state. Apart from the model, so that it can be tested. */
export class RemoteMotion {
  strike = -1;
  dodge = -1;
  fallen = -1;
  rising = -1;
  /** Set for one step when the blow, the roll or the knock begins. */
  began: 'attack' | 'dodge' | 'hurt' | null = null;
  private seq = -1;
  private last: PlayerMoveState = 'idle';

  step(dt: number, v: Pick<HeroSample, 'state' | 'stateSeq' | 'down'>): void {
    this.began = null;
    if (this.strike >= 0 && (this.strike += dt) > ATTACK.duration) this.strike = -1;
    if (this.dodge >= 0 && (this.dodge += dt) > DODGE.duration) this.dodge = -1;
    if (this.rising >= 0 && (this.rising += dt) > RISE_SECONDS) this.rising = -1;
    // The number wraps at 16, so only "different" means anything. The first one is where we came in.
    const again = this.seq >= 0 && v.stateSeq !== this.seq;
    const entered = v.state !== this.last;
    this.seq = v.stateSeq;
    this.last = v.state;
    if (v.down) {
      this.fallen = this.fallen < 0 ? 0 : this.fallen + dt;
      this.strike = this.dodge = this.rising = -1;
      return;
    }
    if (this.fallen >= 0) {
      this.fallen = -1;
      this.rising = 0;
    }
    if (!again && !entered) return;
    if (v.state === 'attack') {
      this.strike = 0;
      this.began = 'attack';
    } else if (v.state === 'dodge') {
      this.dodge = 0;
      this.strike = -1;
      this.began = 'dodge';
    } else if (v.state === 'hurt') this.began = 'hurt';
  }

  reset(): void {
    this.strike = this.dodge = this.fallen = this.rising = -1;
    this.began = null;
    this.seq = -1;
    this.last = 'idle';
  }
}

export class TeammateFigure implements RemoteHero {
  readonly group = new THREE.Group();
  readonly motion = new RemoteMotion();
  private readonly rig: HumanRig;
  private readonly pace = new Pace(0.3);
  private sprinting = false;
  private heading = 0;
  private known = false;
  private readonly mouth = new THREE.Vector3();
  /** A gesture of the whole body. */
  private readonly show = new Showing();
  /** Made with the figure, behind the loading screen: nothing is built at the first throw. */
  private readonly ball: Snowball;

  constructor(private readonly ctx: GameContext, id: CharacterId, materials: FigureMaterials) {
    this.group.name = `teammate:${id}`;
    this.rig = new HumanRig(id, materials, gradeFor(ctx, 'company'), 'axe');
    this.rig.anchor = this.group;
    this.rig.ground = (x, z) => ctx.world.heightAt(x, z);
    this.rig.onStep = () => this.footfall();
    this.group.add(this.rig.object);
    this.ball = new Snowball(ctx, this.rig.ground);
    this.ball.enter(ctx.render.scene);
  }

  place(x: number, y: number, z: number, facing: number): void {
    this.group.position.set(x, y, z);
    this.group.rotation.y = this.heading = facing;
    this.motion.reset();
    this.show.stop();
    this.rig.resetMotion();
    this.rig.update(0);
    this.known = false;
  }

  update(frame: number, view: HeroSample, fresh: boolean): void {
    const { rig, group, motion, ctx } = this;
    const { world, render } = ctx;
    const at = group.position;
    motion.step(frame, view);
    if (motion.began === 'attack') this.sound('axeSwing', 1);
    else if (motion.began === 'dodge') this.sound('dodge', 1);
    else if (motion.began === 'hurt') rig.flinch(-7, 2);

    // A jump in place (a teleport, a rejoin) must not read as a sprint.
    const leap = !this.known || Math.hypot(view.x - at.x, view.z - at.z) > 6;
    at.x = view.x;
    at.z = view.z;
    const ground = world.heightAt(view.x, view.z);
    const planted = view.grounded && Math.abs(view.y - ground) < PLANT;
    at.y = planted ? ground : view.y;
    group.rotation.y = view.facing;
    if (leap) rig.resetMotion();
    this.known = true;

    const { camera, tier } = render;
    const distance = camera.position.distanceTo(at);
    const seen = inView(camera, at.x, at.y + 0.9, at.z, 1.3);
    // Gone quiet: they stand where they were last seen instead of walking on the spot.
    const speed = fresh && !view.busy ? Math.hypot(view.vx, view.vz) : 0;
    const moving = speed > 0.3 || motion.strike >= 0 || motion.dodge >= 0 || motion.fallen >= 0 || motion.rising >= 0 || !view.grounded;
    const dt = this.pace.step(frame, bodyRate(tier, distance, seen, moving));
    if (dt < 0) return;

    this.sprinting = view.state === 'sprint';
    rig.speed = damp(rig.speed, speed, 18, dt);
    rig.verticalSpeed = view.vy;
    rig.strike = motion.strike;
    rig.lantern = damp(rig.lantern, view.lantern && !view.down ? 1 : 0, 8, dt);
    rig.effort = damp(rig.effort, view.down ? 0 : clamp(1 - view.stamina * 1.4, 0, 1), 2.2, dt);
    rig.weak = damp(rig.weak, !view.down && planted && motion.dodge < 0 ? clamp(0.9 - view.health * 2.2, 0, 1) : 0, 4, dt);
    const turn = clamp(angleDelta(this.heading, view.facing) / Math.max(dt, 1e-3), -6, 6);
    this.heading = view.facing;
    rig.bank = damp(rig.bank, clamp(-turn * speed * 0.011, -0.3, 0.3), 9, dt);
    if (planted) {
      const ahead = world.heightAt(at.x + Math.sin(view.facing) * 0.6, at.z + Math.cos(view.facing) * 0.6);
      rig.slope = damp(rig.slope, clamp((ahead - ground) / 0.6, -1, 1), 10, dt);
    }

    if (motion.fallen >= 0) {
      rig.progress = Math.min(1, motion.fallen / COLLAPSE_SECONDS);
      rig.setClip('die', 0.08);
    } else if (motion.rising >= 0) {
      const k = Math.min(1, motion.rising / RISE_SECONDS);
      rig.progress = 1 - k * k * (3 - 2 * k);
      rig.setClip('rise', 0.05);
    } else if (motion.dodge >= 0) {
      rig.progress = clamp(motion.dodge / DODGE.duration, 0, 1);
      rig.setClip('roll', 0.05);
    } else if (view.state === 'slide') rig.setClip('slide', 0.2);
    else if (!planted && (view.state === 'jump' || view.state === 'fall' || !view.grounded)) rig.setClip('air', view.vy > 0 ? 0.09 : 0.2);
    else if (view.state === 'climb') {
      rig.speed = Math.max(rig.speed, 0.8);
      rig.setClip('scramble', 0.14);
    } else if (rig.speed > 0.3) rig.setClip('gait', 0.13);
    else if (this.show.clip && !view.down && motion.strike < 0) {
      rig.calm = ctx.save.data.settings.reduceMotion === true;
      rig.setClip(this.show.clip, 0.3);
    } else rig.setClip('idle', 0.2);
    this.show.step(dt, rig.showing);

    rig.setExpression(view.down ? 'hurt' : this.show.clip ? 'joy' : view.health < 0.3 ? 'strained' : this.sprinting ? 'strained' : 'calm', 0.8);
    const dx = camera.position.x - at.x, dz = camera.position.z - at.z;
    rig.face.rate = faceRate({ tier, distance, fov: camera.fov, onScreen: seen, towards: (dx * Math.sin(view.facing) + dz * Math.cos(view.facing)) / (Math.hypot(dx, dz) || 1), running: true });
    rig.update(dt);
    this.ball.update(rig, dt);
  }

  /** A preset gesture. */
  gesture(kind: 'wave' | 'cheer' | 'dance' | 'snowball'): void {
    if (kind === 'dance' || kind === 'snowball') {
      this.show.ask(kind);
      // Again from the start when asked twice.
      if (this.rig.clip === kind) this.rig.setClip('idle', 0.1);
      if (kind === 'snowball') this.ball.start();
    } else this.rig.wantWave = true;
    this.rig.setExpression('joy', 1);
  }
  endGesture(): void {
    this.rig.wantWave = false;
  }

  private near(): number {
    return this.group.position.distanceTo(this.ctx.player.position);
  }

  private sound(id: 'axeSwing' | 'dodge' | 'stepRock' | 'stepSnow', volume: number): void {
    if (this.near() > HEARD) return;
    this.mouth.copy(this.group.position);
    this.ctx.audio.play(id, { volume: volume * QUIETER, position: this.mouth });
  }

  private footfall(): void {
    if (this.near() > HEARD) return;
    const { world, render } = this.ctx;
    const at = this.group.position;
    const snow = world.surfaceAt(at.x, at.z) === 'snow';
    this.sound(snow ? 'stepSnow' : 'stepRock', this.sprinting ? 0.9 : 0.6);
    if (snow && render.tier !== 'low') {
      this.mouth.y += 0.05;
      render.spawnParticles('footSnow', this.mouth, { count: 3, scale: 0.8 });
    }
  }

  dispose(): void {
    this.ball.dispose();
    this.rig.dispose();
    this.group.removeFromParent();
  }
}
