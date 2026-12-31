/** Sheru on the trail: keeps close to the hero, never in the way. */
import * as THREE from 'three';
import { clamp, damp } from '../core/noise';
import type { GameContext } from '../core/types';
import { DogRig } from './dogRig';
import { Pace, bodyRate, faceRate, inView } from './attention';
import { FigureMaterials, gradeFor } from './figure';
import { angleDelta, dampAngle } from './movement';

const NEAR = 2.3;
const FAR = 3.4;
const MAX_SPEED = 10.5;
/** Beyond this he quietly reappears behind the camera's back. */
const LOST = 32;

const goal = new THREE.Vector3();

export class Companion {
  private rig: DogRig | null = null;
  private speed = 0;
  private side = 1;
  private moving = false;
  private still = 0;
  private face = new THREE.Vector3();
  private pace = new Pace(0.4);

  constructor(private ctx: GameContext, private materials: () => FigureMaterials) {}

  get active(): boolean {
    return this.rig !== null;
  }

  show(hero: THREE.Vector3, facing: number): void {
    this.hide();
    this.rig = new DogRig(this.materials(), gradeFor(this.ctx, 'dog'));
    this.rig.ground = this.ground;
    this.warp(hero, facing);
    this.ctx.render.scene.add(this.rig.object);
  }

  private ground = (x: number, z: number): number => this.ctx.world.heightAt(x, z);

  private warp(hero: THREE.Vector3, facing: number): void {
    const p = this.rig!.object.position;
    p.set(hero.x + Math.cos(facing) * 2.1 * this.side - Math.sin(facing) * 0.6, 0, hero.z - Math.sin(facing) * 2.1 * this.side - Math.cos(facing) * 0.6);
    p.y = this.ctx.world.heightAt(p.x, p.z);
    this.rig!.object.rotation.y = facing;
    this.speed = 0;
  }

  hide(): void {
    this.rig?.dispose();
    this.rig = null;
  }

  update(frame: number, hero: THREE.Vector3, heroVelocity: THREE.Vector3, facing: number, down: boolean, threat: THREE.Vector3 | null = null): void {
    const rig = this.rig;
    if (!rig) return;
    const { camera, tier } = this.ctx.render;
    const at = rig.object.position;
    const distance = camera.position.distanceTo(at);
    const seen = inView(camera, at.x, at.y + 0.5, at.z, 1);
    const dt = this.pace.step(frame, bodyRate(tier, distance, seen, this.moving));
    if (dt < 0) return;
    rig.faceRate = faceRate({ tier, distance, fov: camera.fov, onScreen: seen, towards: 0, running: true });
    this.face.set(hero.x, hero.y + 1.5, hero.z);
    rig.setGaze(threat ?? (this.speed < 0.25 ? this.face : null));
    rig.setExpression(down ? 'afraid' : threat ? 'angry' : this.speed > 5.5 ? 'strained' : this.speed < 0.25 ? 'joy' : 'calm', down ? 0.6 : 0.9);
    const { world } = this.ctx;
    const p = rig.object.position;
    const heroSpeed = Math.hypot(heroVelocity.x, heroVelocity.z);
    const rightX = Math.cos(facing), rightZ = -Math.sin(facing);
    // Stay on whichever side he already is, slightly behind.
    const across = (p.x - hero.x) * rightX + (p.z - hero.z) * rightZ;
    if (Math.abs(across) > 0.8) this.side = Math.sign(across);
    const back = down ? 0.3 : heroSpeed > 1 ? 1.2 : 0.3;
    const out = down ? 1.3 : 2.1;
    goal.set(hero.x + rightX * out * this.side - Math.sin(facing) * back, 0, hero.z + rightZ * out * this.side - Math.cos(facing) * back);
    const gx = goal.x - p.x, gz = goal.z - p.z;
    const toGoal = Math.hypot(gx, gz);
    const dx = hero.x - p.x, dz = hero.z - p.z;
    const toHero = Math.hypot(dx, dz);
    if (toHero > LOST) this.warp(hero, facing);

    if (this.moving) {
      if (toGoal < 0.5 || (heroSpeed < 0.4 && toHero < NEAR && !down)) this.moving = false;
    } else if (toHero > FAR || (heroSpeed > 1 && toGoal > 1.2) || (down && toGoal > 1)) this.moving = true;

    const wanted = this.moving ? clamp(heroSpeed * 0.9 + (toGoal - 0.4) * 2.2, 1.2, MAX_SPEED) : 0;
    this.speed = damp(this.speed, wanted, this.moving ? 5 : 8, dt);
    let yaw = rig.object.rotation.y;
    if (this.speed > 0.25) {
      if (this.moving) yaw = dampAngle(yaw, Math.atan2(gx, gz), 7, dt);
      p.x += Math.sin(yaw) * this.speed * dt;
      p.z += Math.cos(yaw) * this.speed * dt;
      this.still = 0;
    } else {
      this.speed = 0;
      this.still += dt;
      if (toHero > 0.5) yaw = dampAngle(yaw, Math.atan2(dx, dz), 1.5, dt);
    }
    rig.object.rotation.y = yaw;

    // Give way if the hero comes too close, then keep out of rocks and trees.
    if (toHero < 1.0 && toHero > 0.01) {
      p.x -= (dx / toHero) * (1.0 - toHero);
      p.z -= (dz / toHero) * (1.0 - toHero);
    }
    world.resolveCollision(p, 0.32);
    const water = world.waterDepthAt(p.x, p.z);
    const floor = world.heightAt(p.x, p.z) + Math.max(0, water - 0.45);
    p.y = Math.abs(floor - p.y) > 2 ? floor : damp(p.y, floor, 18, dt);

    const sx = Math.sin(yaw) * 0.35, sz = Math.cos(yaw) * 0.35;
    rig.slope = damp(rig.slope, clamp((world.heightAt(p.x + sx, p.z + sz) - world.heightAt(p.x - sx, p.z - sz)) / 0.7, -1, 1), 10, dt);
    rig.speed = this.speed;
    if (this.speed > 0.25) rig.setClip('gait', 0.2);
    else if (this.still > (down ? 0.6 : 2.4)) rig.setClip('sit', 0.45);
    else if (rig.clip !== 'sit') rig.setClip('idle');
    rig.wag = down ? 0.02 : this.speed > 0.25 ? 0.3 : 0.65;
    rig.update(dt);
  }
}
