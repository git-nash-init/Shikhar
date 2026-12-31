import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { REALISM_LAYERS, type QualityTier } from '../../src/core/types';
import { SKY_HEIGHT, SKY_WIDTH, computeSky, sampleSky, sunTransmittance } from '../../src/render/atmosphere';
import { DETAIL_LAYERS, generateTile } from '../../src/render/detailTextures';
import { DynamicResolution } from '../../src/render/dynamicResolution';
import { EnvironmentModel } from '../../src/render/environment';
import { patchShadowChunk } from '../../src/render/shared';
import { snapToTexels } from '../../src/render/shadows';
import { keyLightAt, moonDirectionAt, sunDirectionAt } from '../../src/render/sun';
import { LAYER_MODES, TIERS } from '../../src/render/tiers';
import { refineWaterGeometry } from '../../src/render/water';

const length = (d: { x: number; y: number; z: number }) => Math.hypot(d.x, d.y, d.z);

describe('detail textures', () => {
  const size = 64;
  for (const layer of DETAIL_LAYERS) {
    it(`${layer} tiles without a seam and varies`, () => {
      const data = generateTile(layer, size, 5);
      expect(data.length).toBe(size * size * 4);
      const at = (x: number, y: number, c: number) => data[(((y + size) % size) * size + ((x + size) % size)) * 4 + c];
      // The step across the border must look like any step inside the tile.
      const step = (column: number, c: number) => {
        let sum = 0;
        for (let y = 0; y < size; y++) sum += Math.abs(at(column, y, c) - at(column + 1, y, c));
        return sum / size;
      };
      const rowStep = (row: number, c: number) => {
        let sum = 0;
        for (let x = 0; x < size; x++) sum += Math.abs(at(x, row, c) - at(x, row + 1, c));
        return sum / size;
      };
      for (const measure of [step, rowStep]) {
        let largest = 0;
        for (let i = 0; i < size - 1; i++) largest = Math.max(largest, measure(i, 3));
        expect(measure(size - 1, 3)).toBeLessThanOrEqual(largest * 1.3 + 2);
      }
      let min = 255;
      let max = 0;
      let nx = 0;
      let ny = 0;
      for (let i = 0; i < size * size; i++) {
        min = Math.min(min, data[i * 4 + 3]);
        max = Math.max(max, data[i * 4 + 3]);
        nx += data[i * 4];
        ny += data[i * 4 + 1];
      }
      expect(max - min).toBeGreaterThan(30);
      // Slopes of a repeating surface average out to flat.
      expect(Math.abs(nx / (size * size) - 127.5)).toBeLessThan(6);
      expect(Math.abs(ny / (size * size) - 127.5)).toBeLessThan(6);
    });
  }

  it('is deterministic per seed', () => {
    expect(generateTile('rock', 32, 9)).toEqual(generateTile('rock', 32, 9));
    expect(generateTile('rock', 32, 9)).not.toEqual(generateTile('rock', 32, 10));
  });
});

describe('sun and moon', () => {
  const d = { x: 0, y: 0, z: 0 };
  it('is unit length, high at noon, low and opposite in the evening', () => {
    for (let hour = 0; hour < 24; hour += 0.5) {
      sunDirectionAt(hour, d);
      expect(length(d)).toBeCloseTo(1, 5);
    }
    sunDirectionAt(12, d);
    expect(d.y).toBeGreaterThan(0.75);
    sunDirectionAt(8, d);
    const morning = d.x;
    sunDirectionAt(17, d);
    expect(Math.sign(d.x)).toBe(-Math.sign(morning));
    expect(d.y).toBeGreaterThan(0.1);
    expect(d.y).toBeLessThan(0.4);
    sunDirectionAt(0, d);
    expect(d.y).toBeLessThan(0);
  });
  it('always gives a key light above the horizon and fades through the sun/moon switch', () => {
    let before = keyLightAt(0, d);
    for (let hour = 0; hour <= 24; hour += 0.01) {
      const key = keyLightAt(hour % 24, d);
      expect(d.y).toBeGreaterThan(0.1);
      expect(length(d)).toBeCloseTo(1, 4);
      if (key.day !== before.day) expect(Math.max(key.strength, before.strength)).toBeLessThan(0.05);
      before = key;
    }
    moonDirectionAt(0, d);
    expect(d.y).toBeGreaterThan(0.4);
  });
});

describe('atmosphere', () => {
  it('is blue overhead by day and red along the horizon at sunset', () => {
    const sky = new Float32Array(SKY_WIDTH * SKY_HEIGHT * 4);
    const d = { x: 0, y: 0, z: 0 };
    sunDirectionAt(12, d);
    computeSky(d, sky);
    for (const value of sky) expect(Number.isFinite(value) && value >= 0).toBe(true);
    const noon = sampleSky(sky, 1, 1, []);
    expect(noon[2]).toBeGreaterThan(noon[0] * 2);
    sunDirectionAt(17.8, d);
    computeSky(d, sky);
    const dusk = sampleSky(sky, 0.02, 0.1, []);
    expect(dusk[0]).toBeGreaterThan(dusk[2]);
    expect(sunTransmittance(0.05, [])[2]).toBeLessThan(sunTransmittance(0.8, [])[2]);
  });
});

describe('environment', () => {
  const make = (hour: number, kind: 'clear' | 'blizzard', visibility: number) => ({
    timeOfDay: hour,
    biome: 'glacier' as const,
    weather: { kind, intensity: 1, wind: { x: 8, z: 0 }, temperature: -10, visibility },
  });
  it('applies the first state at once and later ones smoothly', () => {
    const env = new EnvironmentModel();
    env.set(make(10, 'clear', 500));
    expect(env.hour).toBeCloseTo(10);
    const clearFog = env.fogFar;
    env.set(make(16, 'blizzard', 60));
    env.advance(1 / 30);
    expect(env.fogFar).toBeGreaterThan(clearFog * 0.9);
    let last = env.fogFar;
    for (let i = 0; i < 600; i++) {
      env.advance(1 / 30);
      expect(Math.abs(env.fogFar - last)).toBeLessThan(12);
      last = env.fogFar;
    }
    expect(env.hour).toBeCloseTo(16, 1);
    expect(env.fogFar).toBeLessThan(80);
    expect(env.blizzard).toBeGreaterThan(0.95);
  });
  it('crosses midnight the short way', () => {
    const env = new EnvironmentModel();
    env.set(make(23, 'clear', 500));
    env.set(make(1, 'clear', 500));
    env.advance(0.5);
    expect(env.hour > 23 || env.hour < 1).toBe(true);
  });
  it('stays readable at night in a blizzard', () => {
    const env = new EnvironmentModel();
    env.set(make(0, 'blizzard', 60));
    const fill = (env.skyTint[0] + env.skyTint[1] + env.skyTint[2]) / 3;
    expect(fill * env.exposure).toBeGreaterThan(0.06);
  });
});

describe('tiers', () => {
  it('runs every layer on high and only cheap ones on low', () => {
    for (const layer of REALISM_LAYERS) expect(LAYER_MODES.high[layer]).toBe('full');
    expect(LAYER_MODES.low.motionBlur).toBe('off');
    expect(LAYER_MODES.low.planarReflection).toBe('off');
    expect(LAYER_MODES.medium.planarReflection).toBe('full');
  });
  it('agrees with the tier configuration', () => {
    for (const tier of ['low', 'medium', 'high'] as QualityTier[]) {
      const config = TIERS[tier];
      expect(config.reflectionScale > 0).toBe(LAYER_MODES[tier].planarReflection !== 'off');
      expect(config.reflectionScale).toBeLessThanOrEqual(0.5);
      expect(config.blurTaps > 0).toBe(LAYER_MODES[tier].motionBlur !== 'off');
      expect(config.shaftTaps > 0).toBe(LAYER_MODES[tier].volumetricLight === 'full');
      expect(config.screenSpaceAO).toBe(tier === 'high');
    }
    expect(TIERS.low.shadow.mapSize).toBe(1024);
    expect(TIERS.medium.shadow.mapSize).toBe(2048);
    expect(TIERS.high.shadow.cascades).toBe(2);
  });
});

describe('dynamic resolution', () => {
  const run = (d: DynamicResolution, ms: number, seconds: number) => {
    let changes = 0;
    for (let t = 0; t < seconds * 1000; t += ms) if (d.update(ms, 33.3)) changes++;
    return changes;
  };
  it('drops when slow, stays bounded and reports overload', () => {
    const d = new DynamicResolution();
    run(d, 60, 20);
    expect(d.scale).toBe(0.6);
    expect(d.overloaded).toBe(true);
  });
  it('recovers slowly when there is headroom', () => {
    const d = new DynamicResolution();
    run(d, 45, 2);
    const low = d.scale;
    expect(low).toBeLessThan(1);
    run(d, 33.3, 60);
    expect(d.scale).toBe(1);
  });
  it('holds still at the target and ignores hitches', () => {
    const d = new DynamicResolution();
    expect(run(d, 33.3, 20)).toBe(0);
    expect(d.update(4000, 33.3)).toBe(false);
    expect(d.scale).toBe(1);
  });
  it('backs off instead of oscillating', () => {
    const d = new DynamicResolution();
    let changes = 0;
    // Full resolution is too slow, one step down is fine.
    for (let i = 0; i < 30 * 180; i++) if (d.update(d.scale > 0.95 ? 42 : 33.3, 33.3)) changes++;
    expect(changes).toBeLessThan(18);
  });
});

describe('shadows and shaders', () => {
  it('snaps the shadow centre in whole texels', () => {
    const light = new THREE.Vector3(0.4, 0.7, 0.3).normalize();
    const texel = 0.05;
    const a = snapToTexels(new THREE.Vector3(10, 3, 50), light, texel);
    const b = snapToTexels(new THREE.Vector3(10.001, 3.001, 50.001), light, texel);
    expect(a.distanceTo(b)).toBeLessThan(1e-6);
    const c = snapToTexels(new THREE.Vector3(12.3, 3, 51.7), light, texel);
    const right = new THREE.Vector3(0, 1, 0).cross(light).normalize();
    const moved = c.sub(a).dot(right) / texel;
    expect(Math.abs(moved - Math.round(moved))).toBeLessThan(1e-3);
  });
  it('still finds the shadow filter in this version of three', () => {
    const source = (THREE.ShaderChunk as unknown as Record<string, string>).shadowmap_pars_fragment;
    const patched = patchShadowChunk(source);
    expect(patched).not.toBe(source);
    expect(patched.split('{').length).toBe(patched.split('}').length);
  });
});

describe('water geometry', () => {
  it('refines coarse input, keeps its area and respects the cap', () => {
    const plane = new THREE.PlaneGeometry(20, 20);
    plane.rotateX(-Math.PI / 2);
    const refined = refineWaterGeometry(plane, 2, 6000);
    expect(refined.index!.count / 3).toBeGreaterThan(200);
    expect(refined.index!.count / 3).toBeLessThanOrEqual(6000);
    refined.computeBoundingBox();
    expect(refined.boundingBox!.max.x).toBeCloseTo(10);
    const fine = new THREE.PlaneGeometry(4, 4, 8, 8);
    fine.rotateX(-Math.PI / 2);
    expect(refineWaterGeometry(fine, 2, 6000)).toBe(fine);
  });
});
