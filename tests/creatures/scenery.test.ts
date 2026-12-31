import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { TestWorld } from './helpers';

/** A wall across the way, 14 m long, between the creature and the hero. */
class WalledWorld extends TestWorld {
  override resolveCollision(p?: THREE.Vector3, radius = 0): boolean {
    if (!p) return false;
    const half = 0.5 + radius;
    if (Math.abs(p.x) > 7 + radius || Math.abs(p.z - 106) > half) return false;
    if (Math.abs(p.x) > 7) p.x = Math.sign(p.x) * (7 + radius);
    else p.z = p.z > 106 ? 106 + half : 106 - half;
    return true;
  }
}

describe('scenery', () => {
  it('finds a way round a long wall', () => {
    for (const kind of ['wolf', 'crawler', 'yeti'] as const) {
      for (let seed = 1; seed <= 6; seed++) {
        const w = new WalledWorld();
        w.seed = seed;
        const c = w.spawn(kind, 0, 12);
        w.runUntil(() => c.position.z < 105, 30);
      }
    }
  });
});
