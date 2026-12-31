/** The people around the camp fire while the menu or the camp is open. */
import * as THREE from 'three';
import type { CharacterId, GameContext } from '../core/types';
import { DogRig } from './dogRig';
import { FigureMaterials, detailFor } from './figure';
import { HumanRig } from './humanRig';
import { angleDelta } from './movement';

/** Places around the fire: angle from the far side, distance. The camera sweeps the near side (-Z). */
const SPOTS = { climber: { a: 0.32, r: 1.75 }, tenzin: { a: -0.52, r: 1.95 }, pema: { a: 1.18, r: 1.8 }, sheru: { a: -1.2, r: 2.05 } } as const;

export class Camp {
  active = false;
  readonly fire = new THREE.Vector3();
  private tier = '';
  private climberId: CharacterId | null = null;
  private climber: HumanRig | null = null;
  private pema: HumanRig | null = null;
  private tenzin: HumanRig | null = null;
  private sheru: DogRig | null = null;
  private time = 0;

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
    const detail = detailFor(ctx, false);
    this.pema = new HumanRig('pema', materials, detail, 'none');
    this.tenzin = new HumanRig('tenzin', materials, detail, 'none');
    this.sheru = new DogRig(materials, detail);
    this.place(this.pema, SPOTS.pema);
    this.place(this.tenzin, SPOTS.tenzin);
    this.place(this.sheru, SPOTS.sheru);
    this.tenzin.play('sit');
    this.sheru.play('sit');
    this.pema.play('idle');
    this.refreshClimber();
  }

  refreshClimber(): void {
    if (!this.active) return;
    const id = this.ctx.save.data.selectedCharacter;
    if (this.climber && this.climberId === id) return;
    const change = this.climber !== null;
    this.climber?.dispose();
    this.climberId = id;
    this.climber = new HumanRig(id, this.materials(), detailFor(this.ctx, false), 'none');
    this.place(this.climber, SPOTS.climber);
    this.climber.play(change ? 'wave' : 'idle');
    this.time = change ? 100 : 0;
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
    // A small round of talk: Pema, then Tenzin, then a pause.
    const turn = this.time % 26;
    this.cue(pema, turn > 5 && turn < 11 ? 'talk' : 'idle');
    this.cue(tenzin, turn > 12.5 && turn < 19 ? 'talk' : 'sit');
    pema.lookAt = turn > 4.5 && turn < 20 ? 0.4 : 0;
    tenzin.lookAt = turn > 5.5 && turn < 11 ? -0.55 : 0;
    climber.lookAt = turn > 5 && turn < 11 ? -0.5 : turn > 12.5 && turn < 19 ? 0.55 : 0;
    // The wave after a new climber is picked ends on its own.
    if (this.time > 102.4 && this.time < 103) this.cue(climber, 'idle');
    sheru.wag = turn > 5 && turn < 12 ? 0.9 : 0.25;
    climber.update(dt);
    pema.update(dt);
    tenzin.update(dt);
    sheru.update(dt);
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
