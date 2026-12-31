/**
 * PLACEHOLDER world: one strip of noisy terrain with a valley down the middle
 * and no scenery. The world owner replaces the internals (chunks, biomes,
 * props, water, weather) while keeping `createWorld` and the WorldApi contract.
 */
import * as THREE from 'three';
import { CLIMB_PER_STAGE, CORRIDOR_HALF_WIDTH, STAGE_LENGTH } from '../core/constants';
import { Noise2D, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import type { BiomeId, GameContext, RunPlan, SpawnKind, SurfaceKind, WeatherState, WorldApi, WorldFeature } from '../core/types';

export function createWorld(ctx: GameContext): WorldApi {
  const root = new THREE.Group();
  root.name = 'world';
  let noise = new Noise2D(1);
  let plan: RunPlan | null = null;
  let seed = 1;
  const features: WorldFeature[] = [];
  const weather: WeatherState = { kind: 'clear', intensity: 0, wind: { x: 1, z: 0 }, temperature: 2, visibility: 420 };
  const bounds = { minZ: -20, maxZ: 60, halfWidth: CORRIDOR_HALF_WIDTH };

  const pathCenterX = (z: number) => (plan ? Math.sin(z * 0.012) * 18 + Math.sin(z * 0.031 + 1.7) * 6 : 0);

  const heightAt = (x: number, z: number) => {
    if (!plan) return noise.fbm(x * 0.02, z * 0.02, 3) * 1.5;
    const lateral = Math.abs(x - pathCenterX(z));
    const walls = smoothstep(14, CORRIDOR_HALF_WIDTH + 30, lateral) * 70;
    const climb = (z / STAGE_LENGTH) * CLIMB_PER_STAGE;
    return climb + walls + noise.fbm(x * 0.015, z * 0.015, 4) * 6 * (0.3 + walls / 70);
  };

  const biomeAt = (_x: number, z: number): BiomeId => {
    if (!plan) return 'camp';
    const index = Math.min(plan.stages.length - 1, Math.max(0, Math.floor(z / STAGE_LENGTH)));
    return plan.stages[index].biome;
  };

  const clear = () => {
    for (const child of [...root.children]) {
      root.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
    }
    features.length = 0;
  };

  const buildStrip = (minZ: number, maxZ: number, halfWidth: number) => {
    const width = halfWidth * 2;
    const depth = maxZ - minZ;
    const segX = Math.round(width / 4);
    const segZ = Math.round(depth / 4);
    const geometry = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 0, (minZ + maxZ) / 2);
    const position = geometry.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(position.count * 3);
    const color = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const z = position.getZ(i);
      const y = heightAt(x, z);
      position.setY(i, y);
      const biome = biomeAt(x, z);
      color.set(biome === 'glacier' ? 0xe8eef5 : biome === 'ruins' ? 0x8f8a78 : biome === 'forest' ? 0x3e5f34 : 0x5f7d42);
      colors.set([color.r, color.g, color.b], i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, ctx.render.materials.terrain());
    mesh.receiveShadow = true;
    root.add(mesh);
  };

  const api: WorldApi = {
    root,
    features,
    weather,
    bounds,
    init() {
      ctx.render.scene.add(root);
    },
    async buildRun(next) {
      clear();
      plan = next;
      seed = next.seed;
      noise = new Noise2D(seed);
      bounds.minZ = 0;
      bounds.maxZ = next.length;
      buildStrip(-40, next.length + 60, CORRIDOR_HALF_WIDTH + 60);
      for (const stage of next.stages) {
        const z = stage.zEnd - 8;
        const x = pathCenterX(z);
        features.push({
          kind: stage.index === next.stages.length - 1 ? 'shrine' : 'gate',
          position: new THREE.Vector3(x, heightAt(x, z), z),
          radius: 6,
          stageIndex: stage.index,
        });
      }
    },
    async buildCamp() {
      clear();
      plan = null;
      noise = new Noise2D(7);
      bounds.minZ = -40;
      bounds.maxZ = 40;
      buildStrip(-80, 80, 80);
      features.push({ kind: 'campfire', position: new THREE.Vector3(0, heightAt(0, 0), 0), radius: 2, stageIndex: 0 });
    },
    clear,
    update() {},
    heightAt,
    normalAt(x, z, out) {
      const e = 0.5;
      out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e));
      return out.normalize();
    },
    surfaceAt(x, z): SurfaceKind {
      const biome = biomeAt(x, z);
      return biome === 'glacier' ? 'snow' : biome === 'ruins' ? 'stone' : 'grass';
    },
    waterDepthAt: () => 0,
    biomeAt,
    pathCenterX,
    resolveCollision: () => false,
    getSpawnPoints(kind: SpawnKind, stageIndex: number, count: number) {
      const rng = new Rng(seed).fork(`${kind}:${stageIndex}`);
      const points: THREE.Vector3[] = [];
      const zStart = stageIndex * STAGE_LENGTH;
      for (let i = 0; i < count; i++) {
        const z = zStart + 30 + ((i + rng.next()) / count) * (STAGE_LENGTH - 60);
        const spread = kind === 'onPath' ? 4 : 22;
        const x = pathCenterX(z) + rng.range(-spread, spread);
        points.push(new THREE.Vector3(x, heightAt(x, z), z));
      }
      return points;
    },
    setWeather(kind, intensity) {
      weather.kind = kind;
      weather.intensity = intensity;
      ctx.events.emit('weather:changed', { weather });
    },
  };
  return api;
}
