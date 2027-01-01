/** A frightened yak herd comes thundering along the trail. Real animals: they turn, jostle and throw whoever stands there. */
import * as THREE from 'three';
import type { CreatureInfo } from '../../core/types';
import { clamp } from '../../core/noise';
import { settle } from '../layout';
import { herdSize } from '../spawner';
import { STAMPEDE } from './plan';
import { SetPiece } from './piece';

export class Stampede extends SetPiece {
  override readonly sources = ['yak'] as const;
  private readonly herd: CreatureInfo[] = [];
  private bolted = false;
  private rumble = 0;
  private readonly from = new THREE.Vector3();

  override focus(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.from);
  }

  start(): void {
    const { ctx, plan } = this;
    const towards = plan.side < 0;
    const z0 = this.origin.z + (towards ? STAMPEDE.ahead : -STAMPEDE.behind);
    this.from.set(this.centre(z0), this.ground(this.centre(z0), z0), z0);
    const count = herdSize(ctx.render.tier === 'low', plan.difficulty);
    for (let i = 0; i < count && !this.guest; i++) {
      const z = z0 + Math.floor(i / 3) * 4.4 * (towards ? 1 : -1) + this.rng.range(-0.8, 0.8);
      const x = this.centre(z) + ((i % 3) - 1) * 3.1 + this.rng.range(-0.6, 0.6);
      const spot = settle(ctx.world, x, z, 1.1);
      this.herd.push(ctx.creatures.spawn('yak', new THREE.Vector3(spot.x, this.ground(spot.x, spot.z), spot.z), { difficulty: plan.difficulty }));
    }
    ctx.render.addCameraShake(0.3);
    if (!towards) ctx.events.emit('thrill:cinematic', { kind: 'setPiece', target: this.from.clone(), seconds: 1.3 });
  }

  step(dt: number): boolean {
    this.time += dt;
    const { ctx, plan } = this;
    const hero = ctx.player.position;
    if (this.guest) {
      this.herd.length = 0;
      for (const c of ctx.creatures.list()) if (c.kind === 'yak') this.herd.push(c);
    }
    if (!this.bolted && this.time > STAMPEDE.warning) {
      this.bolted = true;
      // Startled from the far side, so the whole herd takes the trail towards the hero.
      const z = this.from.z - plan.side * 12;
      ctx.creatures.scare(this.p.set(this.centre(z), 0, z), 26, STAMPEDE.seconds);
    }
    let nearest = 99;
    let done = true;
    for (const yak of this.herd) {
      if (yak.health <= 0) continue;
      const ahead = (yak.position.z - hero.z) * -plan.side;
      if (ahead > -10) done = false;
      nearest = Math.min(nearest, Math.hypot(yak.position.x - hero.x, yak.position.z - hero.z));
    }
    this.danger = clamp(1.1 - nearest / 45, 0.2, 0.9);
    this.rumble -= dt;
    if (this.rumble <= 0) {
      this.rumble = 0.09;
      ctx.render.addCameraShake(0.16 * clamp(1 - nearest / 50, 0, 1));
      const yak = this.herd[this.rng.int(0, this.herd.length - 1)];
      if (this.bolted && yak) this.puff('dust', yak.position.x, yak.position.y + 0.5, yak.position.z + plan.side * -1.5, 9, 3);
    }
    return this.time > STAMPEDE.warning + 1 && (done || this.time > STAMPEDE.seconds + 2);
  }
}
