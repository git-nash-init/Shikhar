import * as THREE from 'three';
import type { HazardKind } from '../../core/types';
import type { HazardPlacement } from '../layout';
import { Avalanche, Icicles, Rockfall } from './falling';
import { Crevasse, RopeBridge, ThinIce } from './ground';
import type { Hazard, HazardWorld } from './hazard';
import { RiverCurrent, SpikeTrap } from './traps';

const MAKERS: Record<HazardKind, new (world: HazardWorld, place: HazardPlacement) => Hazard> = {
  crevasse: Crevasse,
  thinIce: ThinIce,
  ropeBridge: RopeBridge,
  rockfall: Rockfall,
  avalanche: Avalanche,
  icicles: Icicles,
  spikeTrap: SpikeTrap,
  riverCurrent: RiverCurrent,
};

/** How far ahead of the hero obstacles are drawn, per tier. */
const VIEW = { low: 62, medium: 80, high: 100 } as const;
const BEHIND = 26;
const SIMULATE = 46;

/** Builds the run's obstacles while loading; draws and updates only those near the hero. */
export class HazardField {
  readonly root = new THREE.Group();
  readonly list: Hazard[] = [];

  constructor(private readonly world: HazardWorld) {
    this.root.name = 'hazards';
  }

  build(places: readonly HazardPlacement[]): void {
    for (const place of places) {
      const hazard = new MAKERS[place.kind](this.world, place);
      hazard.group.visible = false;
      this.list.push(hazard);
      this.root.add(hazard.group);
    }
  }

  update(dt: number): void {
    const z = this.world.ctx.player.position.z;
    const view = VIEW[this.world.ctx.render.tier] ?? VIEW.medium;
    for (const hazard of this.list) {
      const ahead = hazard.position.z - z;
      const reach = hazard.place.size;
      hazard.group.visible = ahead < view + reach && ahead > -BEHIND - reach;
      if (Math.abs(ahead) < SIMULATE + reach) hazard.update(dt);
    }
  }

  clear(): void {
    for (const hazard of this.list) hazard.dispose();
    this.list.length = 0;
  }
}
