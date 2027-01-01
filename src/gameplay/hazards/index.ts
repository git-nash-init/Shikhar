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
const VIEW = { low: 46, medium: 70, high: 95 } as const;
const BEHIND = { low: 14, medium: 20, high: 26 } as const;
/** Beyond this an obstacle sleeps, unless it is in the middle of something. */
const SIMULATE = 30;
/** How far past an obstacle's edge the hero has to be for it to count as cleared. */
const PAST = 3;

/** The longest that anything set off by a teammate goes on, and the step in which a late start is made up. */
const RUNS_ON = 12;
const CATCH_UP = 0.05;

/** Builds the run's obstacles while loading; draws and updates only those near the hero. */
export class HazardField {
  readonly root = new THREE.Group();
  readonly list: Hazard[] = [];

  constructor(private readonly world: HazardWorld) {
    this.root.name = 'hazards';
    world.ctx.events.on('player:damaged', ({ source }) => {
      const { z } = world.ctx.player.position;
      for (const h of this.list) if (h.kind === source && !h.cleared && Math.abs(h.position.z - z) < h.place.size + 12) h.touched = true;
    });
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
    const { tier } = this.world.ctx.render;
    const view = VIEW[tier] ?? VIEW.medium;
    const behind = BEHIND[tier] ?? BEHIND.medium;
    for (let i = 0; i < this.list.length; i++) {
      const hazard = this.list[i];
      const ahead = hazard.position.z - z;
      const reach = hazard.place.size;
      hazard.show(ahead < view + reach && ahead > -behind - reach);
      const busy = hazard.phase === 'warning' || hazard.phase === 'active';
      if (hazard.running > 0) hazard.running -= dt;
      if (Math.abs(ahead) < (busy ? SIMULATE + 20 : SIMULATE) + reach || hazard.running > 0) hazard.update(dt);
      if (!hazard.cleared && ahead < -reach - PAST && this.world.heroActive) {
        hazard.cleared = true;
        this.world.ctx.events.emit('hazard:cleared', { kind: hazard.kind, untouched: !hazard.touched });
      }
    }
  }

  /** Playing together: a teammate set this one off `late` seconds ago. */
  spring(index: number, x: number, z: number, late: number): void {
    const hazard = this.list[index];
    if (!hazard || hazard.phase !== 'idle') return;
    hazard.spring(x, z);
    hazard.running = RUNS_ON;
    for (let left = Math.min(late, RUNS_ON); left > 1e-3; left -= CATCH_UP) hazard.update(Math.min(left, CATCH_UP));
  }

  clear(): void {
    for (const hazard of this.list) hazard.dispose();
    this.list.length = 0;
  }
}
