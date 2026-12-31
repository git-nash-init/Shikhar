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
}

const BASE_FOV = 56;
const SPRINT_FOV = 6;
const DISTANCE = 4.6;
const DOWN_DISTANCE = 6.4;
const REST_PITCH = 0.24;
/** Seconds without a look gesture before the camera drifts back behind the hero. */
const RECENTRE_AFTER = 1.6;
const PROBES = 6;
const THREAT_DISTANCE = 3.75;
const CHASE_DISTANCE = 6.6;
/** Seconds to travel between the camp orbit and the close framing. */
const TRAVEL = 1.25;
/** Where the climber stands in the close framing, as a share of the half width right of centre. */
const RIGHT_OF_CENTRE = 0.47;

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
  private follow = new THREE.Vector3();
  private blur = 0;
  private fov = BASE_FOV;
  private downTime = 0;
  private settle = 0;
  private look = { x: 0, y: 0 };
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
    this.bias = this.shoulder = 0;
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

  /** Waist-up portrait of the climber in the right half of the screen, drifting slowly. */
  private updateShowcase(dt: number): void {
    const { ctx, sitter } = this;
    if (!sitter) {
      this.updateOrbit(dt);
      return;
    }
    ctx.input.consumeLook(this.look);
    this.orbitTime += dt;
    const t = this.orbitTime, drift = this.calm ? 0 : 1;
    const angle = sitter.facing + 0.5 + Math.sin(t * 0.17) * 0.09 * drift;
    const fov = 25, tall = 0.86;
    const distance = tall / 2 / Math.tan((fov * Math.PI) / 360) + Math.sin(t * 0.13 + 1) * 0.08 * drift;
    const p = sitter.position;
    const y = p.y + sitter.eyes;
    this.at.set(p.x + Math.sin(angle) * distance, y + Math.sin(t * 0.21) * 0.035 * drift, p.z + Math.cos(angle) * distance);
    const floor = ctx.world.heightAt(this.at.x, this.at.z) + 0.5;
    if (this.at.y < floor) this.at.y = floor;
    // Looking past the climber's side puts them right of the middle; less so on narrow screens.
    const camera = ctx.render.camera;
    const aside = (tall / 2) * Math.max(0, camera.aspect - 0.35) * RIGHT_OF_CENTRE * smoothstep(0.9, 1.5, camera.aspect);
    // Left of the line of sight, seen from the camera.
    this.aim.set(p.x - Math.cos(angle) * aside, y - 0.17, p.z + Math.sin(angle) * aside);
    this.lens = fov;
    ctx.render.setMotionBlur(0);
  }

  private updateOrbit(dt: number): void {
    const { ctx, target } = this;
    ctx.input.consumeLook(this.look);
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
    const { ctx, look } = this;
    const settings = ctx.save.data.settings;
    ctx.input.consumeLook(look);
    const speed = Math.hypot(s.velocity.x, s.velocity.z);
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
      const gain = settings.sensitivity * 0.0052;
      if (Math.abs(look.x) + Math.abs(look.y) > 0.01) {
        this.yaw -= look.x * gain;
        this.pitch = clampPitch(this.pitch + look.y * gain * (settings.invertY ? -1 : 1));
        this.sinceLook = this.settle = 0;
      } else this.sinceLook += dt;
      if (this.sinceLook > RECENTRE_AFTER && speed > 1) {
        // Gentle, and never when the hero runs towards the camera.
        const ease = smoothstep(RECENTRE_AFTER, RECENTRE_AFTER + 1.2, this.sinceLook) * clamp(speed / 5, 0, 1);
        const off = Math.abs(angleDelta(this.yaw, s.facing));
        const side = 1 - smoothstep(1.7, 2.5, off);
        this.yaw = dampAngle(this.yaw, s.facing, 1.05 * ease * side, dt);
        this.pitch = damp(this.pitch, REST_PITCH, 0.7 * ease, dt);
      }
    }

    // Follow point: tight sideways, softer in height so steps do not jolt.
    const f = this.follow;
    if (this.snap) f.copy(s.position);
    // A sprint pulls ahead of the camera a little; stopping lets it catch up.
    const tight = this.calm ? 22 : lerp(22, 11, clamp((speed - 4) / 4, 0, 1));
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
      turn = clamp(off, -0.5, 0.5) * 0.4 * close * (1 - smoothstep(1.2, 1.9, Math.abs(off))) * smoothstep(0.2, 1, this.sinceLook);
    }
    this.bias = damp(this.bias, turn, 2.6, dt);
    this.shoulder = damp(this.shoulder, close, 2.4, dt);
    // Screen right is (-cos, sin).
    pivot.x -= Math.cos(this.yaw) * 0.42 * this.shoulder;
    pivot.z += Math.sin(this.yaw) * 0.42 * this.shoulder;
    const cp = Math.cos(this.pitch);
    dir.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    const view = this.yaw + this.bias;
    const wanted = s.down ? lerp(DISTANCE, DOWN_DISTANCE, smoothstep(0, 2.4, this.downTime)) : s.chased ? CHASE_DISTANCE : lerp(DISTANCE, THREAT_DISTANCE, this.shoulder);
    const clear = this.clearDistance(wanted);
    // In at once, out slowly.
    this.distance = this.snap ? clear : damp(this.distance, clear, clear < this.distance ? 16 : 2.4, dt);

    const { at } = this;
    at.copy(pivot).addScaledVector(dir, this.distance);
    // Aim above and ahead of the hero: he or she sits slightly below the centre.
    const ahead = s.down ? 0 : 1.4;
    this.aim.set(pivot.x + Math.sin(view) * ahead, pivot.y + (s.down ? 0 : 0.12), pivot.z + Math.cos(view) * ahead);
    if (!this.calm) {
      const kx = this.kickX.update(0, dt), kz = this.kickZ.update(0, dt);
      at.x += kx;
      at.z += kz;
      this.aim.x += kx * 0.35;
      this.aim.z += kz * 0.35;
      // A hand holds this camera: slow drift at rest, a little more when running.
      this.swayTime += dt * (1 + clamp(speed / 8, 0, 1) * 1.4);
      const t = this.swayTime, k = 0.013 + clamp(speed / 8, 0, 1) * 0.013;
      const side = (Math.sin(t * 0.9) + Math.sin(t * 2.17 + 1.3) * 0.5) * k;
      this.aim.x -= Math.cos(this.yaw) * side;
      this.aim.z += Math.sin(this.yaw) * side;
      this.aim.y += (Math.sin(t * 1.13 + 0.6) + Math.sin(t * 2.6) * 0.45) * k * 0.8;
    }
    const floor = ctx.world.heightAt(at.x, at.z) + 0.38;
    if (at.y < floor) at.y = floor;

    const kick = this.calm ? 0 : smoothstep(3.5, 7.6, speed) * (s.sprinting ? SPRINT_FOV : SPRINT_FOV * 0.35) + clamp(s.rush - 0.7, 0, 0.3) * 20 + (s.chased ? 4 : 0);
    const fov = BASE_FOV + kick - this.shoulder * 3;
    this.fov = this.snap ? fov : damp(this.fov, fov, 5, dt);
    this.lens = this.fov;
    this.blur = damp(this.blur, s.down ? 0 : s.rush, 6, dt);
    ctx.render.setMotionBlur(this.blur < 0.01 ? 0 : this.blur);
  }

  /** How far back the camera can go before terrain or something solid is in the way. */
  private clearDistance(wanted: number): number {
    const { world } = this.ctx;
    let blocked = 0;
    for (let i = 1; i <= PROBES; i++) {
      const d = (wanted * i) / PROBES;
      probe.copy(pivot).addScaledVector(dir, d);
      const under = world.heightAt(probe.x, probe.z) + 0.32 - probe.y;
      // The camera may ride up a little over a bank; more than that pulls it in.
      if (under > 0.9 || (under > 0.25 && i <= PROBES / 2)) return Math.max(1.3, d - wanted / PROBES);
      if (i > 1 && world.resolveCollision(probe, 0.22)) {
        blocked++;
        // One thin trunk is ignored unless the camera itself would be inside it.
        if (blocked >= 2) return Math.max(1.3, d - (2 * wanted) / PROBES);
        if (i === PROBES) return Math.max(1.3, d - wanted / PROBES);
      } else blocked = 0;
    }
    return wanted;
  }
}
