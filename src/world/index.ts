/**
 * The world: a seeded Himalayan valley climbing to a pass, and the base camp.
 *
 *   sites.ts     where crossings, cliffs, ruins, lakes, fires and caves go
 *   terrain.ts   the height table and every ground query
 *   layout.ts    props, buildings, colliders, features and spawn points
 *   shading.ts   albedo, snow / rock / wetness and baked occlusion
 *   ground.ts    chunked terrain meshes with levels of detail
 *   scenery.ts   instanced props, grass, buildings, fire
 *   rehearsal.ts draws everything once behind the loading screen
 *   water.ts, backdrop.ts, weather.ts, collision.ts
 *
 * Everything up to layout.ts is plain maths and runs without WebGL.
 */
import * as THREE from 'three';
import { CORRIDOR_HALF_WIDTH } from '../core/constants';
import { smoothstep } from '../core/noise';
import type { EnvironmentState, GameContext, RunPlan, SpawnKind, SurfaceKind, WorldApi, WorldFeature } from '../core/types';
import { buildBackdrop, placeBackdrop, trimBackdrop, type Backdrop } from './backdrop';
import { Ground } from './ground';
import { roundness } from './models/builder';
import { masonry } from './models/structures';
import { LayoutBuilder, findSpawnPoints, type Layout } from './layout';
import { SceneryLibrary } from './library';
import { Rehearsal } from './rehearsal';
import { Scenery } from './scenery';
import { TerrainField } from './terrain';
import type { TerrainSpec } from './sites';
import { buildIce, buildWater, type WaterPiece } from './water';
import { WeatherSystem } from './weather';

/** Longest stretch of work between frames while building, in milliseconds. */
const SLICE_MS = 24;
/** Real time per frame for terrain that is somehow still missing once the run has begun. */
const PLAY_SLICE_MS = 1.5;
const CAMP_HOUR = 6.9;

interface Built {
  field: TerrainField;
  layout: Layout;
  ground: Ground;
  scenery: Scenery;
  water: WaterPiece[];
  ice: THREE.Mesh[];
  backdrop: Backdrop | null;
  rehearsal: Rehearsal;
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function createWorld(ctx: GameContext): WorldApi {
  const root = new THREE.Group();
  root.name = 'world';
  root.matrixAutoUpdate = false;
  const features: WorldFeature[] = [];
  const bounds = { minZ: -20, maxZ: 60, halfWidth: CORRIDOR_HALF_WIDTH };
  const weather = new WeatherSystem();
  const origin = new THREE.Vector3();
  const anchor = new THREE.Vector3();
  let library: SceneryLibrary | null = null;
  let light: THREE.PointLight | null = null;
  let built: Built | null = null;
  let ticket = 0;
  let workZ = 0;

  // -------------------------------------------------------------- environment

  const environment: EnvironmentState = { timeOfDay: 8, weather: weather.state, biome: 'camp' };
  const sent = { hour: -1, intensity: -1, visibility: -1, windX: 0, windZ: 0, kind: '', biome: '', age: 0 };

  const sendEnvironment = (force: boolean, dt = 0) => {
    const s = weather.state;
    sent.age += dt;
    if (!force) {
      if (sent.age < 0.12) return;
      const moved =
        Math.abs(sent.hour - weather.timeOfDay) > 0.008 ||
        Math.abs(sent.intensity - s.intensity) > 0.008 ||
        Math.abs(sent.visibility / s.visibility - 1) > 0.012 ||
        Math.abs(sent.windX - s.wind.x) + Math.abs(sent.windZ - s.wind.z) > 0.35 ||
        sent.kind !== s.kind || sent.biome !== weather.biome;
      if (!moved) return;
    }
    sent.age = 0;
    sent.hour = weather.timeOfDay;
    sent.intensity = s.intensity;
    sent.visibility = s.visibility;
    sent.windX = s.wind.x;
    sent.windZ = s.wind.z;
    sent.kind = s.kind;
    sent.biome = weather.biome;
    environment.timeOfDay = weather.timeOfDay;
    environment.biome = weather.biome;
    ctx.render.setEnvironment(environment);
  };

  // ----------------------------------------------------------------- building

  const clear = () => {
    ticket++;
    features.length = 0;
    if (!built) return;
    const { ground, scenery, water, ice, backdrop, rehearsal } = built;
    rehearsal.before();
    rehearsal.end();
    ground.dispose();
    scenery.dispose();
    for (const piece of water) {
      piece.object.removeFromParent();
      piece.geometry.dispose();
      // The renderer may have wrapped the surface or built its own copies.
      const seen = new Set<THREE.Material>();
      piece.object.traverse((node) => {
        const mesh = node as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const m of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) seen.add(m);
      });
      (piece.object as THREE.Object3D & { dispose?: () => void }).dispose?.();
      for (const material of seen) material.dispose();
    }
    for (const mesh of ice) mesh.geometry.dispose();
    backdrop?.mesh.geometry.dispose();
    backdrop?.plume.geometry.dispose();
    root.clear();
    if (light) root.add(light);
    built = null;
  };

  const build = async (spec: TerrainSpec): Promise<boolean> => {
    clear();
    const mine = ticket;
    let sliceEnd = performance.now() + SLICE_MS;
    /** Gives the browser a frame when the slice is used up. False if a newer build took over. */
    const breathe = async () => {
      if (performance.now() < sliceEnd) return true;
      await nextTask();
      sliceEnd = performance.now() + SLICE_MS;
      return mine === ticket;
    };

    library ??= new SceneryLibrary(ctx);
    if (!light && ctx.render.tier !== 'low') {
      // One light for whichever fire is nearest: a constant count keeps shaders from recompiling.
      light = new THREE.PointLight(0xff8a3c, 0, 16, 1.8);
      root.add(light);
    }

    const field = new TerrainField(spec);
    for (let r = 0; r < field.rows; r++) {
      field.fillRow(r);
      if (!(await breathe())) return false;
    }
    field.finish();

    const { tier } = ctx.render;
    masonry.size = tier === 'low' ? 1.5 : tier === 'medium' ? 1.2 : 1;
    roundness.value = tier === 'low' ? 0.45 : tier === 'medium' ? 0.7 : 1;
    roundness.rocks = tier === 'low' ? 2 : tier === 'medium' ? 1 : 0;
    const dresser = new LayoutBuilder(field);
    for (const step of dresser.run()) {
      void step;
      if (!(await breathe())) return false;
    }
    const { layout } = dresser;

    const scenery = new Scenery(ctx, library, field, layout, light);
    for (const step of scenery.build()) {
      void step;
      if (!(await breathe())) {
        scenery.dispose();
        return false;
      }
    }

    const ground = new Ground(field, layout.shade, ctx.render.materials.terrain(), () => ctx.render.tier);
    ground.begin(0);
    while (!ground.work(SLICE_MS)) {
      await nextTask();
      if (mine !== ticket) {
        ground.dispose();
        scenery.dispose();
        return false;
      }
    }

    scenery.readFrom(ground.sample);

    const waters = new THREE.Group();
    waters.matrixAutoUpdate = false;
    waters.name = 'water';
    const water = buildWater(ctx, field, waters);
    const ice = buildIce(ctx, field, waters, tier === 'low' ? 0.5 : tier === 'medium' ? 0.75 : 1);
    const segments = tier === 'low' ? 100 : tier === 'medium' ? 150 : 210;
    const backdrop = spec.flat ? null : buildBackdrop(spec.seed, library.backdrop, library.plume, segments, spec.camp === true);
    root.add(ground.group, scenery.group, waters);
    if (backdrop) root.add(backdrop.mesh);
    const rehearsal = new Rehearsal(root, ground.group, ctx.render.materials.stone());
    built = { field, layout, ground, scenery, water, ice, backdrop, rehearsal };
    features.push(...layout.features);
    workZ = 0;
    return true;
  };

  const isFlat = () => !ctx.render.isLayerEnabled('proceduralNoise');

  const api: WorldApi = {
    root,
    features,
    weather: weather.state,
    bounds,

    init() {
      ctx.render.scene.add(root);
    },

    async buildRun(plan: RunPlan) {
      const done = await build({ seed: plan.seed, stages: plan.stages, length: plan.length, flat: isFlat() });
      if (!done) return;
      bounds.minZ = -2;
      bounds.maxZ = plan.length;
      bounds.halfWidth = CORRIDOR_HALF_WIDTH;
      weather.begin(plan.stages, plan.seed);
      sendEnvironment(true);
      ctx.events.emit('weather:changed', { weather: weather.state });
      api.update(0, anchor.set(api.pathCenterX(6), api.heightAt(api.pathCenterX(6), 6), 6));
    },

    async buildCamp() {
      const done = await build({ seed: 20, stages: [], length: 0, camp: true, flat: isFlat() });
      if (!done) return;
      bounds.minZ = -30;
      bounds.maxZ = 40;
      bounds.halfWidth = 30;
      weather.begin([], 20, { hour: CAMP_HOUR });
      sendEnvironment(true);
      ctx.events.emit('weather:changed', { weather: weather.state });
      api.update(0);
    },

    clear,

    update(dt, focus) {
      if (!built) return;
      const at = focus ?? origin;
      const { field, ground, scenery, water, backdrop, rehearsal } = built;
      const { camera } = ctx.render;
      if (rehearsal.active) rehearsal.before();

      // Everything is built while loading, so this normally finds nothing to do.
      if (ground.built < ground.size) {
        if (Math.abs(at.z - workZ) > 40) {
          workZ = at.z;
          ground.begin(at.z);
        }
        ground.work(PLAY_SLICE_MS);
      }
      ground.update(at.x, at.z, camera);
      scenery.update(dt, at);
      const reach = ctx.render.tier === 'low' ? 150 : 300;
      for (let i = 0; i < water.length; i++) water[i].object.visible = water[i].z0 < at.z + reach && water[i].z1 > at.z - 90;
      if (backdrop) {
        // On the pass the climb is over, so the peaks sink to where a level view expects them.
        const { camp, length } = field.spec;
        const sink = camp ? 0 : 135 * smoothstep(length - 170, length - 20, at.z);
        if (library) {
          library.plumeTime.value = (library.plumeTime.value + dt) % 3600;
          library.peakKeep.value = 0.5 * smoothstep(250, 800, weather.state.visibility);
        }
        placeBackdrop(backdrop.mesh, anchor.set(at.x, field.trailAt(at.z) - sink, at.z), camera);
        trimBackdrop(backdrop, camera);
      }

      if (weather.update(dt, at.z)) ctx.events.emit('weather:changed', { weather: weather.state });
      sendEnvironment(false, dt);
      if (rehearsal.active) rehearsal.after();
    },

    heightAt: (x, z) => (built ? built.field.heightAt(x, z) : 0),

    normalAt(x, z, out) {
      if (!built) return out.set(0, 1, 0);
      const e = 0.5;
      const { field } = built;
      out.set(field.heightAt(x - e, z) - field.heightAt(x + e, z), 2 * e, field.heightAt(x, z - e) - field.heightAt(x, z + e));
      return out.normalize();
    },

    surfaceAt: (x, z): SurfaceKind => (built ? built.field.surfaceAt(x, z) : 'grass'),
    waterDepthAt: (x, z) => (built ? built.field.waterDepthAt(x, z) : 0),
    biomeAt: (_x, z) => (built ? built.field.biomeAt(z) : 'camp'),
    pathCenterX: (z) => (built ? built.field.pathCenterX(z) : 0),
    resolveCollision: (position, radius) => (built ? built.layout.colliders.resolve(position, radius) : false),

    getSpawnPoints(kind: SpawnKind, stageIndex: number, count: number) {
      return built ? findSpawnPoints(built.field, built.layout, kind, stageIndex, count) : [];
    },

    setWeather(kind, intensity) {
      weather.force(kind, intensity);
    },

    dispose() {
      clear();
      root.removeFromParent();
      light?.dispose();
      library?.dispose();
      library = null;
    },
  };
  return api;
}

