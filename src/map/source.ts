/** Where the painter reads the mountain from: the built world, or a height field made just for a preview. */
import type { BiomeId, RunPlan, SurfaceKind, WorldApi, WorldFeature } from '../core/types';
import { TerrainField } from '../world/terrain';
import { BEYOND_END, BEFORE_START } from './projection';

export interface GroundSource {
  centreX(z: number): number;
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): SurfaceKind;
  waterDepthAt(x: number, z: number): number;
}

export type FeatureLike = { kind: WorldFeature['kind']; position: { x: number; z: number }; radius: number };

export function worldSource(world: WorldApi): GroundSource {
  return {
    centreX: (z) => world.pathCenterX(z),
    heightAt: (x, z) => world.heightAt(x, z),
    surfaceAt: (x, z) => world.surfaceAt(x, z),
    waterDepthAt: (x, z) => world.waterDepthAt(x, z),
  };
}

/** Rows of the height table are 2 m apart; the painter reads every second one. */
export const ROW_STEP = 4;

/**
 * The same mountain without building the world: the pure height field of the world module,
 * filled only where the map looks. Runs as steps.
 */
export function* previewSource(plan: RunPlan, out: { source?: GroundSource; features?: FeatureLike[] }): Generator<void> {
  const field = new TerrainField({ seed: plan.seed, stages: plan.stages, length: plan.length });
  yield;
  for (let z = -BEFORE_START; z <= plan.length + BEYOND_END + ROW_STEP; z += ROW_STEP) {
    field.fillRow(Math.min(field.rows - 1, field.rowOf(z)));
    yield;
  }
  const { sites } = field;
  const at = (kind: FeatureLike['kind'], u: number, z: number, radius: number): FeatureLike => ({ kind, position: { x: field.pathCenterX(z) + u, z }, radius });
  const features: FeatureLike[] = [];
  for (const c of sites.crossings) {
    features.push(at('river', 0, c.z, 6));
    if (c.kind === 'bridge') features.push(at('bridge', 0, c.z, 11));
  }
  for (const l of sites.lakes) features.push(at('lake', l.u, l.z, Math.min(l.ru, l.rz) * 0.92));
  for (const p of sites.pads) features.push(at('ruin', p.u, p.z, 9));
  for (const c of sites.caves) features.push(at('cave', c.u - c.side * 2.5, c.z, 4));
  for (const f of sites.fires) features.push(at('campfire', f.u, f.z, 3));
  features.push(at('shrine', 0, plan.length - 13, 5));
  out.features = features;
  out.source = {
    centreX: (z) => field.pathCenterX(z),
    heightAt: (x, z) => field.groundAt(x, z),
    waterDepthAt: (x, z) => field.waterDepthAt(x, z),
    surfaceAt: (x, z): SurfaceKind => {
      const biome: BiomeId = field.biomeAt(z);
      if (biome === 'glacier') return field.lakeAt(x, z) >= 0 ? 'ice' : 'snow';
      return 'grass';
    },
  };
}
