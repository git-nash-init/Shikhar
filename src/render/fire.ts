/**
 * What a campfire does to the picture around it: smoke, hot air on screen and, on the
 * low tier, its light. The world draws the flames and owns the point light of the
 * higher tiers.
 */
import * as THREE from 'three';
import { smoothstep } from '../core/noise';
import type { GameContext } from '../core/types';

const REACH = 90;

export class FireSystem {
  /** The nearest fire. */
  readonly heat = { at: new THREE.Vector3(), strength: 0 };
  /** Fades later than the hot air: firelight carries further. */
  glow = 0;
  private smokeClock = 0;
  private readonly smokeAt = new THREE.Vector3();
  private readonly smokeOpts = { count: 1, scale: 1 };

  constructor(private readonly ctx: GameContext) {}

  update(dt: number, camera: THREE.Camera, smoke: (at: THREE.Vector3, opts: { count: number; scale: number }) => void): void {
    const features = this.ctx.world?.features;
    const { heat } = this;
    let nearest = REACH;
    if (features) {
      for (const feature of features) {
        if (feature.kind !== 'campfire') continue;
        const distance = feature.position.distanceTo(camera.position);
        if (distance >= nearest) continue;
        nearest = distance;
        heat.at.copy(feature.position);
      }
    }
    heat.strength = 1 - smoothstep(14, 26, nearest);
    this.glow = 1 - smoothstep(REACH - 30, REACH, nearest);
    this.smokeClock -= dt;
    if (this.smokeClock <= 0 && dt > 0 && nearest < 50) {
      this.smokeClock = 0.34;
      smoke(this.smokeAt.copy(heat.at).setY(heat.at.y + 1.2), this.smokeOpts);
    }
  }
}
