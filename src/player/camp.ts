/** The people around the camp fire while the menu or the camp is open. */
import * as THREE from 'three';
import { damp } from '../core/noise';
import type { CharacterId, GameContext } from '../core/types';
import type { CameraSitter } from './cameraRig';
import { DogRig } from './dogRig';
import { Pace, bodyRate, faceRate, inView } from './attention';
import { FigureMaterials, gradeFor } from './figure';
import { HumanRig } from './humanRig';
import { angleDelta } from './movement';
import { outfitOf } from './outfit';
import { getHumanSpec } from './skeleton';

/**
 * Places around the fire: angle from the far side, distance. The camera sweeps the
 * near side (-Z) and sees +X on its left, so the climber stands right of the fire,
 * clear of everyone, where the close framing has fire and friends behind.
 */
const SPOTS = { climber: { a: -0.88, r: 1.95 }, tenzin: { a: 0.02, r: 1.95 }, pema: { a: 0.98, r: 1.85 }, sheru: { a: 0.5, r: 2.5 } } as const;
/** Way the climber faces: mostly towards the camera, a little towards the fire. */
const CLIMBER_FACING = 3.02;

export class Camp {
  active = false;
  readonly fire = new THREE.Vector3();
  private tier = '';
  private climberId: CharacterId | null = null;
  private worn = '';
  private climber: HumanRig | null = null;
  private pema: HumanRig | null = null;
  private tenzin: HumanRig | null = null;
  private sheru: DogRig | null = null;
  private time = 0;
  /** Seconds since the climber on show changed. */
  private fresh = 0;
  private flames = new THREE.Vector3();
  private distance = new THREE.Vector3();
  private heads = { climber: new THREE.Vector3(), pema: new THREE.Vector3(), tenzin: new THREE.Vector3() };
  private seat: CameraSitter = { position: new THREE.Vector3(), facing: 0, eyes: 1.6 };

  constructor(private ctx: GameContext, private materials: () => FigureMaterials) {}

  show(): void {
    if (this.active && this.tier === this.ctx.render.tier) {
      this.refreshClimber();
      return;
    }
    this.hide();
    this.active = true;
    this.tier = this.ctx.render.tier;
    this.time = 0;
    const { ctx } = this;
    const fire = ctx.world.features.find((feature) => feature.kind === 'campfire');
    if (fire) this.fire.copy(fire.position);
    else this.fire.set(0, ctx.world.heightAt(0, 0), 0);
    const materials = this.materials();
    const grade = gradeFor(ctx, 'company');
    this.pema = new HumanRig('pema', materials, grade, 'none');
    this.tenzin = new HumanRig('tenzin', materials, grade, 'none');
    this.sheru = new DogRig(materials, gradeFor(ctx, 'dog'));
    this.place(this.pema, SPOTS.pema);
    this.place(this.tenzin, SPOTS.tenzin);
    this.place(this.sheru, SPOTS.sheru);
    this.tenzin.play('sit');
    this.sheru.play('sit');
    this.pema.play('idle');
    this.flames.set(this.fire.x, this.fire.y + 0.45, this.fire.z);
    this.head(this.pema, this.heads.pema, 1.55);
    this.head(this.tenzin, this.heads.tenzin, 0.95);
    this.refreshClimber();
  }

  private head(rig: HumanRig, out: THREE.Vector3, up: number): void {
    out.copy(rig.object.position);
    out.y += up;
  }

  /** Where the close camera finds the climber. */
  get sitter(): CameraSitter | null {
    return this.climber ? this.seat : null;
  }

  /** Returns true when another climber took the place. */
  refreshClimber(): boolean {
    if (!this.active) return false;
    const id = this.ctx.save.data.selectedCharacter;
    const wear = outfitOf(this.ctx);
    if (this.climber && this.climberId === id && this.worn === wear.key) return false;
    const change = this.climber !== null;
    this.climber?.dispose();
    this.climberId = id;
    this.worn = wear.key;
    this.climber = new HumanRig(id, this.materials(), gradeFor(this.ctx, 'close'), 'none', wear);
    this.place(this.climber, SPOTS.climber);
    this.climber.object.rotation.y = CLIMBER_FACING;
    this.climber.headShare = 0.62;
    this.seat.position.copy(this.climber.object.position);
    this.seat.facing = CLIMBER_FACING;
    this.seat.eyes = 1.6 * getHumanSpec(id).scale;
    this.head(this.climber, this.heads.climber, this.seat.eyes);
    this.climber.play(change ? 'wave' : 'idle');
    this.fresh = change ? 0 : 10;
    return true;
  }

  /** The climber shows a gesture from the wardrobe. False for one that has no movement yet. */
  emote(id: string): boolean {
    const { climber } = this;
    if (!this.active || !climber) return false;
    if (id === 'emote.wave') climber.play('wave');
    else if (id === 'emote.sit') climber.play('sit');
    else if (id === 'emote.salute') {
      climber.progress = 0;
      climber.setClip('cheer', 0.25);
    } else return false;
    this.fresh = 0;
    return true;
  }

  private place(rig: HumanRig | DogRig, spot: { a: number; r: number }): void {
    const { world } = this.ctx;
    const p = rig.object.position;
    p.set(this.fire.x + Math.sin(spot.a) * spot.r, 0, this.fire.z + Math.cos(spot.a) * spot.r);
    p.y = world.heightAt(p.x, p.z);
    world.resolveCollision(p, 0.4);
    p.y = world.heightAt(p.x, p.z);
    // Half towards the fire, half towards the camera.
    const toFire = Math.atan2(this.fire.x - p.x, this.fire.z - p.z);
    const heading = toFire + angleDelta(toFire, Math.PI) * 0.4;
    rig.object.rotation.y = heading;
    const dx = Math.sin(heading) * 0.3, dz = Math.cos(heading) * 0.3;
    rig.slope = (world.heightAt(p.x + dx, p.z + dz) - world.heightAt(p.x - dx, p.z - dz)) / 0.6;
    rig.ground = this.ground;
    this.ctx.render.scene.add(rig.object);
  }

  private ground = (x: number, z: number): number => this.ctx.world.heightAt(x, z);

  hide(): void {
    if (!this.active) return;
    this.active = false;
    this.climber?.dispose();
    this.pema?.dispose();
    this.tenzin?.dispose();
    this.sheru?.dispose();
    this.climber = this.pema = this.tenzin = null;
    this.sheru = null;
    this.climberId = null;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.time += dt;
    const { climber, pema, tenzin, sheru } = this;
    if (!climber || !pema || !tenzin || !sheru) return;
    this.fresh += dt;
    if (this.climber?.clip === 'cheer') this.climber.progress = Math.min(1, this.fresh / 0.9);
    const camera = this.ctx.render.camera.position;
    // A small round of talk: Pema, then Tenzin, then a pause.
    const turn = this.time % 26;
    const pemaTalks = turn > 5 && turn < 11, tenzinTalks = turn > 12.5 && turn < 19;
    this.cue(pema, pemaTalks ? 'talk' : 'idle');
    this.cue(tenzin, tenzinTalks ? 'talk' : 'sit');

    pema.setGaze(tenzinTalks ? this.heads.tenzin : turn < 3 ? camera : turn > 21 ? this.flames : this.heads.climber);
    pema.setExpression(pemaTalks || turn < 3 ? 'joy' : 'calm', pemaTalks ? 0.55 : turn < 3 ? 0.4 : 0.9);
    pema.warm = damp(pema.warm, turn > 20 ? 1 : 0, 3, dt);
    tenzin.setGaze(pemaTalks ? this.heads.pema : tenzinTalks ? this.heads.climber : turn > 22 ? camera : this.flames);
    tenzin.setExpression('calm', 1);

    // The climber: a greeting when picked, then mostly easy company, with a look at the player now and then.
    if (this.fresh > 2.4 && this.fresh - dt <= 2.4) climber.play('idle');
    const beat = this.time % 19;
    if (this.fresh < 3.6) {
      climber.setGaze(camera);
      climber.setExpression('joy', 0.8);
    } else if (beat < 6.5) {
      climber.setGaze(camera);
      climber.setExpression(beat > 2 && beat < 5 ? 'joy' : 'calm', beat > 2 && beat < 5 ? 0.45 : 0.9);
    } else if (beat < 10) {
      climber.setGaze(pemaTalks ? this.heads.pema : tenzinTalks ? this.heads.tenzin : this.flames);
      climber.setExpression('calm', 0.8);
    } else if (beat < 13.5) {
      // Up to the peak: the reason for coming here.
      this.distance.set(this.fire.x + 4, this.fire.y + 5.5, this.fire.z - 14);
      climber.setGaze(this.distance);
      climber.setExpression('focused', 0.55);
    } else {
      climber.setGaze(camera);
      climber.setExpression('calm', 1);
    }
    sheru.setGaze(beat < 7 ? camera : this.heads.climber);
    sheru.setExpression(pemaTalks || this.fresh < 4 ? 'joy' : 'calm', 0.8);
    sheru.wag = pemaTalks || this.fresh < 4 ? 0.9 : 0.25;
    this.advance(climber, this.paces[0], dt, this.seat.eyes);
    this.advance(pema, this.paces[1], dt, 1.5);
    this.advance(tenzin, this.paces[2], dt, 0.9);
    this.advance(sheru, this.paces[3], dt, 0.6);
  }

  private paces = [new Pace(0), new Pace(0.25), new Pace(0.5), new Pace(0.75)];

  /** Moves a figure as often as it can be seen: the one the camera is on every frame, company less. */
  private advance(rig: HumanRig | DogRig, pace: Pace, dt: number, eyes: number): void {
    const { camera, tier } = this.ctx.render;
    const p = rig.object.position, eye = camera.position;
    const distance = Math.hypot(p.x - eye.x, p.y + eyes - eye.y, p.z - eye.z);
    const seen = inView(camera, p.x, p.y + eyes * 0.6, p.z, 1);
    const close = rig === this.climber && distance < 3;
    const step = pace.step(dt, close && seen ? Infinity : bodyRate(tier, distance, seen, false));
    if (step < 0) return;
    const yaw = rig.object.rotation.y;
    const towards = ((eye.x - p.x) * Math.sin(yaw) + (eye.z - p.z) * Math.cos(yaw)) / Math.max(0.1, distance);
    const rate = faceRate({ tier, distance, fov: camera.fov, onScreen: seen, towards, running: false });
    if (rig instanceof HumanRig) rig.face.rate = rate;
    else rig.faceRate = rate;
    rig.update(step);
  }

  private current = new WeakMap<object, string>();
  private cue(rig: HumanRig, animation: 'idle' | 'talk' | 'sit'): void {
    if (this.current.get(rig) === animation) return;
    this.current.set(rig, animation);
    rig.play(animation);
  }

  dispose(): void {
    this.hide();
  }
}
