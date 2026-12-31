/** Third-person follow camera, menu orbit, and the pull-back when the hero is down. */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { GameContext } from '../core/types';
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
}

const BASE_FOV = 56;
const SPRINT_FOV = 6;
const DISTANCE = 4.6;
const DOWN_DISTANCE = 6.4;
const REST_PITCH = 0.24;
/** Seconds without a look gesture before the camera drifts back behind the hero. */
const RECENTRE_AFTER = 1.6;
const PROBES = 6;

const probe = new THREE.Vector3();
const dir = new THREE.Vector3();
const pivot = new THREE.Vector3();
const aim = new THREE.Vector3();

export class CameraRig {
  yaw = 0;
  pitch = REST_PITCH;
  mode: 'follow' | 'orbit' = 'orbit';
  readonly target = new THREE.Vector3();
  /** Heading the orbit is centred on, so faces are towards the camera. */
  orbitFront = Math.PI;
  private orbitTime = 0;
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
  }

  setMode(mode: 'follow' | 'orbit', target?: THREE.Vector3): void {
    if (mode !== this.mode) this.snap = true;
    this.mode = mode;
    if (target) this.target.copy(target);
  }

  update(dt: number, s: CameraSubject): void {
    if (this.mode === 'orbit') this.updateOrbit(dt);
    else this.updateFollow(dt, s);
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
    const camera = ctx.render.camera;
    probe.set(target.x + Math.sin(angle) * radius, 0, target.z + Math.cos(angle) * radius);
    probe.y = Math.max(target.y + height, ctx.world.heightAt(probe.x, probe.z) + 0.7);
    if (this.snap) camera.position.copy(probe);
    else {
      camera.position.x = damp(camera.position.x, probe.x, 3, dt);
      camera.position.y = damp(camera.position.y, probe.y, 3, dt);
      camera.position.z = damp(camera.position.z, probe.z, 3, dt);
    }
    this.snap = false;
    aim.copy(target);
    aim.y += 0.1;
    camera.up.set(0, 1, 0);
    camera.lookAt(aim);
    this.setFov(44, dt);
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
    f.x = damp(f.x, s.position.x, 22, dt);
    f.z = damp(f.z, s.position.z, 22, dt);
    const wantY = s.position.y + s.lift;
    f.y = damp(f.y, wantY, Math.min(45, 9 + Math.abs(wantY - f.y) * 40), dt);

    const height = s.down ? lerp(1.35, 0.5, smoothstep(0, 1.5, this.downTime)) : 1.62 - s.low;
    pivot.set(f.x, f.y + height, f.z);
    const cp = Math.cos(this.pitch);
    dir.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    const wanted = s.down ? lerp(DISTANCE, DOWN_DISTANCE, smoothstep(0, 2.4, this.downTime)) : DISTANCE;
    const clear = this.clearDistance(wanted);
    // In at once, out slowly.
    this.distance = this.snap ? clear : damp(this.distance, clear, clear < this.distance ? 16 : 2.4, dt);

    const camera = ctx.render.camera;
    camera.position.copy(pivot).addScaledVector(dir, this.distance);
    const floor = ctx.world.heightAt(camera.position.x, camera.position.z) + 0.38;
    if (camera.position.y < floor) camera.position.y = floor;
    // Aim above and ahead of the hero: he or she sits slightly below the centre.
    const ahead = s.down ? 0 : 1.4;
    aim.set(pivot.x + Math.sin(this.yaw) * ahead, pivot.y + (s.down ? 0 : 0.12), pivot.z + Math.cos(this.yaw) * ahead);
    camera.up.set(0, 1, 0);
    camera.lookAt(aim);
    this.snap = false;

    this.setFov(BASE_FOV + (s.sprinting ? SPRINT_FOV : 0) + clamp(s.rush - 0.7, 0, 0.3) * 20, dt);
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

  private setFov(fov: number, dt: number): void {
    const camera = this.ctx.render.camera;
    this.fov = this.snap ? fov : damp(this.fov, fov, 5, dt);
    if (Math.abs(camera.fov - this.fov) > 0.02) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
  }
}
