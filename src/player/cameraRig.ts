/**
 * The camera: third-person follow, camp orbit, the close framing of the selected
 * climber, directed moments, and the pull-back when the hero is down. It runs on real
 * time, so slow motion and hit-stops look smooth instead of stuttering.
 */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { GameContext } from '../core/types';
import { cinematicBeat, cinematicShot, clearRise, type CinematicBeat, type CinematicKind, type Shot } from './cinematic';
import { Spring } from './figure';
import { angleDelta, clampPitch, dampAngle } from './movement';
import { avoidBlockers, type Avoidance } from './occlusion';

export interface CameraSubject {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  facing: number;
  lift: number;
  /** How far the body is crouched (sliding), in metres. */
  low: number;
  sprinting: boolean;
  down: boolean;
  /** Speed for blur: sliding and long falls count more than running. */
  rush: number;
  /** The creature that has noticed the hero, if one is close. */
  threat: THREE.Vector3 | null;
  /** Something is chasing the hero down the trail. */
  chased: boolean;
}

/** The climber shown off at camp. */
export interface CameraSitter {
  position: THREE.Vector3;
  /** Heading the climber faces. */
  facing: number;
  /** Height of the eyes above the ground. */
  eyes: number;
  /** 1 while the whole body is to be seen, 0 for the portrait. */
  wide: number;
}

const BASE_FOV = 56;
const SPRINT_FOV = 4;
const DISTANCE = 5.4;
const DOWN_DISTANCE = 6.4;
const REST_PITCH = 0.2;
/** The hero stands this far left of the middle, in metres, so the trail ahead is in the open. */
const ASIDE = 0.55;
/** How far above the shoulders the camera looks: puts the hero in the lower half. */
const AIM_UP = 0.4;
/** The camera never comes closer than this; it climbs over what is in the way instead. */
const NEAREST = 2.7;
/** Seconds without a look gesture before the camera drifts back behind the hero. */
const RECENTRE_AFTER = 1.5;
/** A mouse is let go of more often than a thumb. */
const RECENTRE_AFTER_MOUSE = 3.5;
/** Radians per CSS pixel at sensitivity 1: a thumb's sweep of 150 px turns about 45 degrees. */
export const LOOK_GAIN = 0.0052;
const PROBES = 6;
const THREAT_DISTANCE = 4.8;
/** How far the view moves over the shoulder near danger, in metres. */
const SHOULDER = 0.3;
const CHASE_DISTANCE = 6.6;
/** Seconds to travel between the camp orbit and the close framing. */
const TRAVEL = 1.25;
/** Where the climber stands in the close framing, as a share of the half width right of centre. */
const RIGHT_OF_CENTRE = 0.47;

/** What was last seen at a spot between hero and camera. */
const OPEN = 1, GROUND = 2, TRUNK = 3;

const probe = new THREE.Vector3();
const dir = new THREE.Vector3();
const pivot = new THREE.Vector3();

export class CameraRig {
  yaw = 0;
  pitch = REST_PITCH;
  mode: 'follow' | 'orbit' | 'showcase' = 'orbit';
  readonly target = new THREE.Vector3();
  /** Heading the orbit is centred on, so faces are towards the camera. */
  orbitFront = Math.PI;
  sitter: CameraSitter | null = null;
  private orbitTime = 0;
  /** How far the portrait has drawn back for a gesture, 0..1. */
  private back = 0;
  /** The view of this frame; blended and then given to the camera. */
  private at = new THREE.Vector3();
  private aim = new THREE.Vector3();
  private lens = BASE_FOV;
  private lastAt = new THREE.Vector3();
  private lastAim = new THREE.Vector3();
  private lastLens = BASE_FOV;
  private fromAt = new THREE.Vector3();
  private fromAim = new THREE.Vector3();
  private fromLens = BASE_FOV;
  private travel = 1;
  private dip = new Spring(150, 17);
  private kickX = new Spring(170, 15);
  private kickZ = new Spring(170, 15);
  private roll = new Spring(140, 14);
  private swayTime = 0;
  private bias = 0;
  private shoulder = 0;
  private lastReal = 0;
  private scene: { kind: CinematicKind; target: THREE.Vector3; seconds: number; t: number; toHero: number; rise: number } | null = null;
  private beat: CinematicBeat = { blend: 0, k: 0, done: false };
  private shot: Shot = { angle: 0, distance: 5, height: 1, aim: 1, fov: 50 };
  private distance = DISTANCE;
  private sinceLook = 0;
  /** 0 while the player turns the camera, 1 when it has been left alone: how much the camera may move by itself. */
  private free = 1;
  private avoid: Avoidance = { turn: 0, rise: 0, side: 1 };
  /** Extra height angle that lifts the view over a creature in the way. */
  private over = 0;
  private probeAt = 0;
  /** How much of the way back to the camera is blocked, 0..1. */
  private shut = 0;
  private open = new Uint8Array(PROBES + 1).fill(1);
  private follow = new THREE.Vector3();
  private blur = 0;
  private fov = BASE_FOV;
  private downTime = 0;
  private settle = 0;
  private readonly look = { x: 0, y: 0 };
  private snap = true;

  constructor(private ctx: GameContext) {}

  reset(position: THREE.Vector3, facing: number): void {
    this.yaw = facing;
    this.pitch = REST_PITCH;
    this.follow.copy(position);
    this.distance = DISTANCE;
    this.sinceLook = 0;
    this.downTime = this.settle = 0;
    this.snap = true;
    this.scene = null;
    this.travel = 1;
    this.bias = this.shoulder = this.over = this.shut = 0;
    this.free = 1;
    for (const spring of [this.dip, this.kickX, this.kickZ, this.roll]) spring.reset();
  }

  setMode(mode: 'follow' | 'orbit' | 'showcase', target?: THREE.Vector3): void {
    if (mode !== this.mode) {
      const camp = mode !== 'follow' && this.mode !== 'follow' && !this.snap;
      this.travel = camp ? 0 : 1;
      if (camp) {
        this.fromAt.copy(this.lastAt);
        this.fromAim.copy(this.lastAim);
        this.fromLens = this.lastLens;
      } else this.snap = true;
      this.scene = null;
    }
    this.mode = mode;
    if (target) this.target.copy(target);
  }

  /** Glides to a new view of the same kind, for when another climber is picked. */
  retarget(): void {
    if (this.mode !== 'showcase' || this.snap) return;
    this.travel = Math.min(this.travel, 0.35);
    this.fromAt.copy(this.lastAt);
    this.fromAim.copy(this.lastAim);
    this.fromLens = this.lastLens;
  }

  /** `facing` is the hero's heading; the target is the hero for a summit without one. */
  playCinematic(kind: CinematicKind, target: THREE.Vector3, seconds: number, hero: THREE.Vector3, facing: number): void {
    if (this.mode !== 'follow') return;
    const dx = hero.x - target.x, dz = hero.z - target.z;
    const apart = Math.hypot(dx, dz) > 0.5;
    // A creature keeps moving while it is on show: follow it, not the place it was named at.
    let live: THREE.Vector3 | null = null;
    if (kind === 'bossIntro' || kind === 'bossDown') {
      let best = 4;
      for (const c of this.ctx.creatures.list()) {
        const d = c.position.distanceTo(target);
        if (d < best) {
          best = d;
          live = c.position;
        }
      }
    }
    this.scene = { kind, target: live ?? target.clone(), seconds, t: 0, toHero: apart ? Math.atan2(dx, dz) : facing, rise: 0 };
  }

  get directing(): boolean {
    return this.scene !== null;
  }

  private get calm(): boolean {
    return this.ctx.save.data.settings.reduceMotion === true;
  }

  /** Landing: the camera sinks with the knees. */
  land(impact: number): void {
    if (!this.calm) this.dip.v -= clamp(impact * 0.11, 0, 1.7);
  }

  /** A hit from `dx`,`dz` (the way the blow travels), 0..1 strong. */
  recoil(dx: number, dz: number, strength: number): void {
    if (this.calm) return;
    this.kickX.v += dx * 3.4 * strength;
    this.kickZ.v += dz * 3.4 * strength;
    this.roll.v += (dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw)) * 0.75 * strength;
  }

  /** Play time runs slow or stands still in slow motion; the camera does not. */
  private realDelta(dt: number): number {
    const feel = this.ctx.feel;
    const now = performance.now() / 1000;
    const since = now - this.lastReal;
    this.lastReal = now;
    return feel && (feel.timeScale !== 1 || dt === 0) ? clamp(since, dt, 0.1) : dt;
  }

  /**
   * Turns the view by exactly what the finger did, before anything else happens in
   * the frame: no smoothing, no curve, no frame time in the sum.
   */
  steer(dt: number, facing: number, down: boolean): void {
    const { input, save } = this.ctx;
    const { settings } = save.data;
    input.lookOnLeft = settings.leftHanded === true;
    const { look } = this;
    input.consumeLook(look);
    if (this.mode !== 'follow' || down) return;
    if (look.x !== 0 || look.y !== 0) {
      const gain = settings.sensitivity * LOOK_GAIN;
      this.yaw -= look.x * gain;
      this.pitch = clampPitch(this.pitch + look.y * gain * (settings.invertY ? -1 : 1));
      this.sinceLook = this.settle = 0;
    } else if (input.lookHeld) this.sinceLook = 0;
    else this.sinceLook += dt;
    this.free = smoothstep(0.15, 0.9, this.sinceLook);
    const speed = Math.hypot(input.moveX, input.moveY);
    const after = input.mouseLook ? RECENTRE_AFTER_MOUSE : RECENTRE_AFTER;
    if (this.sinceLook > after && speed > 0.2) {
      // Gentle, and never when the hero runs towards the camera.
      const ease = smoothstep(after, after + 1.2, this.sinceLook) * Math.min(1, speed);
      const side = 1 - smoothstep(1.7, 2.5, Math.abs(angleDelta(this.yaw, facing)));
      this.yaw = dampAngle(this.yaw, facing, 1.3 * ease * side, dt);
      this.pitch = damp(this.pitch, REST_PITCH, 1 * ease, dt);
    }
  }

  update(play: number, s: CameraSubject): void {
    const dt = this.realDelta(play);
    this.lens = BASE_FOV;
    let roll = 0;
    if (this.mode === 'orbit') this.updateOrbit(dt);
    else if (this.mode === 'showcase') this.updateShowcase(dt);
    else {
      this.updateFollow(dt, s);
      if (!this.calm) roll = this.roll.update(0, dt);
      this.direct(dt);
    }
    if (this.travel < 1) {
      this.travel = Math.min(1, this.travel + dt / TRAVEL);
      const k = smoothstep(0, 1, this.travel);
      this.at.lerpVectors(this.fromAt, this.at, k);
      this.aim.lerpVectors(this.fromAim, this.aim, k);
      this.lens = lerp(this.fromLens, this.lens, k);
      const floor = this.ctx.world.heightAt(this.at.x, this.at.z) + 0.4;
      if (this.at.y < floor) this.at.y = floor;
    }
    const camera = this.ctx.render.camera;
    camera.position.copy(this.at);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.aim);
    if (roll !== 0) camera.rotateZ(roll);
    this.lastAt.copy(this.at);
    this.lastAim.copy(this.aim);
    this.lastLens = this.lens;
    if (Math.abs(camera.fov - this.lens) > 0.02) {
      camera.fov = this.lens;
      camera.updateProjectionMatrix();
    }
    this.snap = false;
  }

  /** Blends the directed shot over the ordinary view. */
  private direct(dt: number): void {
    const { scene, beat, shot } = this;
    if (!scene) return;
    scene.t += dt;
    cinematicBeat(scene.t, scene.seconds, beat);
    if (beat.done) {
      this.scene = null;
      return;
    }
    const { world } = this.ctx;
    cinematicShot(scene.kind, this.calm ? 0.6 : beat.k, scene.toHero, shot);
    const t = scene.target;
    probe.set(t.x + Math.sin(shot.angle) * shot.distance, t.y + shot.height, t.z + Math.cos(shot.angle) * shot.distance);
    const rise = clearRise(this.height, probe.x, probe.y, probe.z, t.x, t.y + shot.aim, t.z);
    scene.rise = scene.t <= dt ? rise : damp(scene.rise, rise, 4, dt);
    probe.y += Math.max(scene.rise, world.heightAt(probe.x, probe.z) + 0.4 - probe.y);
    if (world.resolveCollision(probe, 0.35)) probe.y = Math.max(probe.y, world.heightAt(probe.x, probe.z) + 0.4);
    pivot.set(t.x, t.y + shot.aim, t.z);
    this.at.lerp(probe, beat.blend);
    this.aim.lerp(pivot, beat.blend);
    this.lens = lerp(this.lens, shot.fov, beat.blend);
    const floor = world.heightAt(this.at.x, this.at.z) + 0.4;
    if (this.at.y < floor) this.at.y = floor;
    if (beat.blend > 0.5) this.ctx.render.setMotionBlur(0);
  }

  private height = (x: number, z: number): number => this.ctx.world.heightAt(x, z);

  /** Waist-up portrait of the climber in the right half of the screen, drifting slowly; head to boots during a dance or a throw. */
  private updateShowcase(dt: number): void {
    const { ctx, sitter } = this;
    if (!sitter) {
      this.updateOrbit(dt);
      return;
    }
    this.orbitTime += dt;
    const t = this.orbitTime, drift = this.calm ? 0 : 1;
    const angle = sitter.facing + 0.5 + Math.sin(t * 0.17) * 0.09 * drift;
    // With "Reduce motion" a cut instead of a ride.
    this.back = this.calm ? sitter.wide : damp(this.back, sitter.wide, sitter.wide > this.back ? 4.5 : 2.5, dt);
    const back = this.back;
    const fov = lerp(25, 34, back), tall = lerp(0.86, 2.95, back);
    const distance = tall / 2 / Math.tan((fov * Math.PI) / 360) + Math.sin(t * 0.13 + 1) * 0.08 * drift;
    const p = sitter.position;
    const y = p.y + sitter.eyes;
    this.at.set(p.x + Math.sin(angle) * distance, y + Math.sin(t * 0.21) * 0.035 * drift, p.z + Math.cos(angle) * distance);
    const floor = ctx.world.heightAt(this.at.x, this.at.z) + 0.5;
    if (this.at.y < floor) this.at.y = floor;
    // Looking past the climber's side puts them right of the middle; less so on narrow screens.
    const camera = ctx.render.camera;
    const aside = (tall / 2) * Math.max(0, camera.aspect - 0.35) * lerp(RIGHT_OF_CENTRE, 0.3, back) * smoothstep(0.9, 1.5, camera.aspect);
    // Left of the line of sight, seen from the camera.
    this.aim.set(p.x - Math.cos(angle) * aside, lerp(y - 0.17, p.y + 0.82, back), p.z + Math.sin(angle) * aside);
    this.lens = fov;
    ctx.render.setMotionBlur(0);
  }

  private updateOrbit(dt: number): void {
    const { ctx, target } = this;
    this.orbitTime += dt;
    const t = this.orbitTime;
    // A long, slow sweep around the front of the camp rather than a full spin.
    const angle = this.orbitFront + Math.sin(t * 0.075) * 0.85;
    const radius = 5.5 + Math.sin(t * 0.052 + 0.8) * 0.6;
    const height = 0.75 + Math.sin(t * 0.063 + 2) * 0.35;
    const { at } = this;
    probe.set(target.x + Math.sin(angle) * radius, 0, target.z + Math.cos(angle) * radius);
    probe.y = Math.max(target.y + height, ctx.world.heightAt(probe.x, probe.z) + 0.7);
    if (this.snap || this.travel < 1) at.copy(probe);
    else {
      at.x = damp(at.x, probe.x, 3, dt);
      at.y = damp(at.y, probe.y, 3, dt);
      at.z = damp(at.z, probe.z, 3, dt);
    }
    this.aim.copy(target);
    this.aim.y += 0.1;
    this.lens = 44;
    this.fov = BASE_FOV;
    ctx.render.setMotionBlur(0);
  }

  private updateFollow(dt: number, s: CameraSubject): void {
    const { ctx } = this;
    const speed = Math.hypot(s.velocity.x, s.velocity.z);
    // Everything the camera does of its own accord waits while the player is looking around.
    const own = this.free * dt;
    if (s.down) {
      this.downTime += dt;
      this.yaw += dt * 0.07;
      this.pitch = damp(this.pitch, 0.62, 1.1, dt);
    } else {
      // Just revived: come back down behind the hero before anything else.
      if (this.downTime > 0) this.settle = 1.6;
      this.downTime = 0;
      if (this.settle > 0) {
        this.settle -= dt;
        this.pitch = damp(this.pitch, REST_PITCH, 3, dt);
      }
    }

    // Follow point: tight sideways, softer in height so steps do not jolt.
    const f = this.follow;
    if (this.snap) f.copy(s.position);
    // A sprint pulls ahead of the camera a little; stopping lets it catch up.
    const tight = this.calm ? 30 : lerp(30, 21, clamp((speed - 4) / 4, 0, 1));
    f.x = damp(f.x, s.position.x, tight, dt);
    f.z = damp(f.z, s.position.z, tight, dt);
    const wantY = s.position.y + s.lift;
    f.y = damp(f.y, wantY, Math.min(45, 9 + Math.abs(wantY - f.y) * 40), dt);

    const height = s.down ? lerp(1.35, 0.5, smoothstep(0, 1.5, this.downTime)) : 1.62 - s.low;
    const dip = this.calm ? 0 : clamp(this.dip.update(0, dt), -0.3, 0.12);
    pivot.set(f.x, f.y + height + dip, f.z);
    // Danger close by: over the shoulder, turned a little so both are in the picture.
    let turn = 0, close = 0;
    if (s.threat && !s.down && !s.chased) {
      const tx = s.threat.x - f.x, tz = s.threat.z - f.z;
      const d = Math.hypot(tx, tz), off = angleDelta(this.yaw, Math.atan2(tx, tz));
      close = smoothstep(16, 9, d);
      turn = clamp(off, -0.5, 0.5) * 0.3 * close * (1 - smoothstep(1.2, 1.9, Math.abs(off)));
    }
    this.bias = damp(this.bias, this.calm ? 0 : turn, 2.2, own);
    this.shoulder = damp(this.shoulder, this.calm ? 0 : close, 2.2, own);
    // Screen right is (-cos, sin).
    const aside = s.down ? 0 : ASIDE + SHOULDER * this.shoulder;
    pivot.x -= Math.cos(this.yaw) * aside;
    pivot.z += Math.sin(this.yaw) * aside;
    if (!s.down) this.uncover(own);
    const pitch = Math.min(1.25, this.pitch + this.over);
    const cp = Math.cos(pitch);
    dir.set(-Math.sin(this.yaw) * cp, Math.sin(pitch), -Math.cos(this.yaw) * cp);
    const view = this.yaw + this.bias;
    const wanted = s.down ? lerp(DISTANCE, DOWN_DISTANCE, smoothstep(0, 2.4, this.downTime)) : s.chased ? CHASE_DISTANCE : lerp(DISTANCE, THREAT_DISTANCE, this.shoulder);
    const clear = this.clearDistance(wanted);
    // In at once, out slowly.
    this.distance = this.snap ? clear : damp(this.distance, clear, clear < this.distance ? 16 : 2.4, dt);

    const { at } = this;
    at.copy(pivot).addScaledVector(dir, this.distance);
    // Aim above and ahead of the hero: he or she sits slightly below the centre.
    const ahead = s.down ? 0 : 1.4;
    this.aim.set(pivot.x + Math.sin(view) * ahead, pivot.y + (s.down ? 0 : AIM_UP), pivot.z + Math.cos(view) * ahead);
    if (!this.calm) {
      const kx = this.kickX.update(0, dt), kz = this.kickZ.update(0, dt);
      at.x += kx;
      at.z += kz;
      this.aim.x += kx * 0.35;
      this.aim.z += kz * 0.35;
      // A hand holds this camera: slow drift at rest, a little more when running.
      this.swayTime += own * (1 + clamp(speed / 8, 0, 1) * 1.4);
      const t = this.swayTime, k = 0.008 + clamp(speed / 8, 0, 1) * 0.007;
      const side = (Math.sin(t * 0.9) + Math.sin(t * 2.17 + 1.3) * 0.5) * k;
      this.aim.x -= Math.cos(this.yaw) * side;
      this.aim.z += Math.sin(this.yaw) * side;
      this.aim.y += (Math.sin(t * 1.13 + 0.6) + Math.sin(t * 2.6) * 0.45) * k * 0.8;
    }
    const floor = ctx.world.heightAt(at.x, at.z) + 0.38;
    if (at.y < floor) at.y = floor;

    const kick = this.calm ? 0 : smoothstep(3.5, 7.6, speed) * (s.sprinting ? SPRINT_FOV : SPRINT_FOV * 0.35) + clamp(s.rush - 0.7, 0, 0.3) * 14 + (s.chased ? 3 : 0);
    const fov = BASE_FOV + kick - this.shoulder * 2;
    this.fov = this.snap ? fov : damp(this.fov, fov, 5, own);
    this.lens = this.fov;
    this.blur = damp(this.blur, s.down ? 0 : s.rush, 6, dt);
    ctx.render.setMotionBlur(this.blur < 0.01 ? 0 : this.blur);
  }

  /** Moves aside and up when a large creature stands between the camera and the hero. */
  private uncover(own: number): void {
    const { avoid } = this;
    avoidBlockers(this.ctx.creatures.list(), pivot, this.yaw, this.pitch + this.over, this.distance, avoid);
    // A real turn of the view, not an offset: the stick keeps meaning what the screen shows.
    this.yaw += avoid.turn * 1.5 * own;
    // Rock or ground behind the hero: look over it rather than into the hero's back.
    const rise = Math.max(avoid.rise * 0.42, this.shut * 0.4);
    this.over = damp(this.over, rise, rise > this.over ? 3 : 1.2, own);
  }

  /**
   * How far back the camera can go before terrain or something solid is in the way.
   * Looks at one spot along the way per frame and remembers the rest; a full scan is
   * made only when the camera jumps to a new place.
   */
  private clearDistance(wanted: number): number {
    if (this.snap) for (let i = 1; i <= PROBES; i++) this.probeSpot(i, wanted);
    else {
      this.probeAt = (this.probeAt % PROBES) + 1;
      this.probeSpot(this.probeAt, wanted);
    }
    const { open } = this;
    let clear = wanted;
    for (let i = 1; i <= PROBES; i++) {
      // One thin trunk is ignored unless the camera itself would be inside it.
      if (open[i] === OPEN || (open[i] === TRUNK && i < PROBES && open[i + 1] !== TRUNK)) continue;
      clear = (wanted * (i - 1)) / PROBES;
      break;
    }
    this.shut = 1 - clear / wanted;
    return Math.max(NEAREST, clear);
  }

  private probeSpot(i: number, wanted: number): void {
    const { world } = this.ctx;
    probe.copy(pivot).addScaledVector(dir, (wanted * i) / PROBES);
    const under = world.heightAt(probe.x, probe.z) + 0.32 - probe.y;
    // The camera may ride up a little over a bank; more than that pulls it in.
    if (under > 0.9 || (under > 0.25 && i <= PROBES / 2)) this.open[i] = GROUND;
    else this.open[i] = i > 1 && world.resolveCollision(probe, 0.22) ? TRUNK : OPEN;
  }
}
