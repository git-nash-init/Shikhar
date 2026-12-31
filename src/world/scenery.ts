/**
 * Draws the layout: instanced props with levels of detail, ground cover,
 * merged buildings and the live camp fire. Everything repeated is culled here
 * per instance, so off-screen trees cost no triangles.
 */
import * as THREE from 'three';
import { clamp } from '../core/noise';
import type { GameContext, QualityTier } from '../core/types';
import { GroundCover, commit, instanced, skipMirror } from './cover';
import { Fire } from './fire';
import { PROP_KINDS, type Layout, type PropKind } from './layout';
import type { Model, SceneryLibrary } from './library';
import type { TerrainField } from './terrain';

/** Ends of the three tree levels, the prop range, and the share of far trees kept outside the corridor. */
const TIERS: Record<QualityTier, { near: number; mid: number; far: number; prop: number; keep: number }> = {
  low: { near: 15, mid: 44, far: 270, prop: 22, keep: 0.62 },
  medium: { near: 20, mid: 68, far: 420, prop: 42, keep: 0.9 },
  high: { near: 30, mid: 105, far: 600, prop: 64, keep: 1 },
};
/** Too small or too low to be made out in the river. */
const UNMIRRORED: ReadonlySet<string> = new Set(['scree', 'cairn', 'stump', 'log', 'pole', 'rope', 'juniper', 'boulderB', 'slab', 'iceBlock', 'icicles', 'drift', 'sastrugi', 'crevasse', 'snowSlab', 'snowBoulderB']);
/** Share of a level's range over which it melts into the next. */
const MELT = 0.16;
/** Things this close are always drawn, so their shadows are too. */
const KEEP = 13;

interface Batch { mesh: THREE.InstancedMesh; fade: THREE.InstancedBufferAttribute | null }
interface PropDraw { kind: PropKind; levels: Batch[][]; model: Model }

const SPHERE = new THREE.Sphere();
const FORWARD = new THREE.Vector3();

export class Scenery {
  readonly group = new THREE.Group();
  private draws: PropDraw[] = [];
  private buildings: { meshes: THREE.Mesh[]; position: THREE.Vector3; view: number }[] = [];
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private wide = new THREE.Matrix4();
  private lastAt = new THREE.Vector3(1e9, 0, 0);
  private lastDir = new THREE.Vector3();
  private lastFov = 0;
  private lastTier: QualityTier | null = null;
  private counts = new Int32Array(4);
  private cover: GroundCover;
  private fire: Fire;

  constructor(private ctx: GameContext, private library: SceneryLibrary, field: TerrainField, private layout: Layout, light: THREE.PointLight | null) {
    this.group.name = 'scenery';
    for (const kind of PROP_KINDS) {
      const list = layout.props[kind];
      if (!list.count) continue;
      const model = library.models[kind];
      const levels = model.levels.map((level) => level.parts.map((part): Batch => {
        const capacity = Math.min(level.cap, list.count);
        let { geometry } = part;
        let fade: THREE.InstancedBufferAttribute | null = null;
        if (model.tree && part.material === 'plant') {
          // A light copy that shares the buffers but owns its fade values.
          geometry = new THREE.BufferGeometry();
          for (const name of Object.keys(part.geometry.attributes)) geometry.setAttribute(name, part.geometry.attributes[name]);
          geometry.setIndex(part.geometry.index);
          geometry.boundingSphere = part.geometry.boundingSphere;
          fade = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
          fade.setUsage(THREE.DynamicDrawUsage);
          geometry.setAttribute('aFade', fade);
        }
        const mesh = instanced(geometry, library.material(part.material), capacity, model.tinted && part.material !== 'bark' && part.material !== 'snow');
        mesh.castShadow = part.cast;
        mesh.name = kind;
        if (UNMIRRORED.has(kind)) skipMirror(mesh, ctx.render.camera);
        this.group.add(mesh);
        return { mesh, fade };
      }));
      this.draws.push({ kind, levels, model });
    }
    this.cover = new GroundCover(field, layout, library, ctx.render.camera);
    this.fire = new Fire(ctx, layout.features.filter((f) => f.kind === 'campfire').map((f) => f.position), light);
    this.group.add(this.cover.group, this.fire.group);
  }

  /** Turns the buildings' triangles into meshes, a few at a time. */
  *build(): Generator<void> {
    for (const structure of this.layout.structures) {
      const meshes: THREE.Mesh[] = [];
      const { parts } = structure.kit;
      if (this.ctx.render.tier === 'low') {
        // One draw call per kind of surface is a luxury here: near relations share one.
        for (const [from, to] of [['bark', 'wood'], ['rock', 'stone']] as const) {
          const a = parts.get(from);
          const b = parts.get(to);
          if (!a || !b) continue;
          b.append(a, 0, 0, 0);
          parts.delete(from);
        }
      }
      for (const [material, builder] of parts) {
        if (builder.empty) continue;
        const mesh = new THREE.Mesh(builder.build(), this.library.material(material));
        if (structure.name) mesh.name = structure.name;
        mesh.position.copy(structure.position);
        mesh.rotation.y = structure.yaw;
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = material !== 'glow';
        mesh.receiveShadow = true;
        this.group.add(mesh);
        meshes.push(mesh);
      }
      structure.kit.parts.clear();
      this.buildings.push({ meshes, position: structure.position, view: structure.view });
      yield;
    }
  }

  update(dt: number, focus: THREE.Vector3): void {
    const { camera, tier, scene } = this.ctx.render;
    this.fire.update(dt, focus);
    let dirty = this.cover.update(dt, focus, tier, scene, this.group.parent);
    camera.getWorldDirection(FORWARD);
    const cam = camera.position;
    // The view is widened below, so small moves need no new sorting.
    if (tier !== this.lastTier || camera.fov !== this.lastFov || cam.distanceToSquared(this.lastAt) > 0.5 || FORWARD.dot(this.lastDir) < 0.9988) dirty = true;
    if (!dirty) return;
    this.lastTier = tier;
    this.lastFov = camera.fov;
    this.lastAt.copy(cam);
    this.lastDir.copy(FORWARD);
    this.wide.copy(camera.projectionMatrix);
    this.wide.elements[0] *= 0.9;
    this.wide.elements[5] *= 0.86;
    this.viewProjection.multiplyMatrices(this.wide, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);

    const range = TIERS[tier];
    for (const draw of this.draws) this.cull(draw, cam, range);
    const scale = range.far / TIERS.medium.far;
    for (const building of this.buildings) {
      const seen = building.position.distanceTo(cam) < building.view * (0.4 + 0.6 * scale);
      // Lamp flames are specks beyond a few steps.
      for (const mesh of building.meshes) mesh.visible = seen && (mesh.material !== this.library.glow || building.position.distanceTo(cam) < 45);
    }
    this.cover.cull(cam, focus, this.frustum, tier);
  }

  private cull(draw: PropDraw, cam: THREE.Vector3, range: (typeof TIERS)[QualityTier]): void {
    const { model, levels, kind } = draw;
    const list = this.layout.props[kind];
    const count = model.levels.length;
    const { counts, frustum } = this;
    counts.fill(0);
    const ends = model.reach.map((k, l) => k * (model.tree ? [range.near, range.mid, range.far][l] : range.prop));
    const view = ends[count - 1];
    const { matrices, tints, radii, outside } = list;
    // First instance in reach along Z.
    let lo = 0;
    let hi = list.count;
    const from = cam.z - view;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (matrices[mid * 16 + 14] < from) lo = mid + 1;
      else hi = mid;
    }
    const until = cam.z + view;
    const put = (level: number, i: number, fade: number, scale: number): boolean => {
      const batches = levels[level];
      const slot = counts[level];
      if (slot >= batches[0].mesh.instanceMatrix.count) return false;
      counts[level] = slot + 1;
      const m = i * 16;
      for (const batch of batches) {
        const { mesh } = batch;
        const out = mesh.instanceMatrix.array as Float32Array;
        const o = slot * 16;
        for (let k = 0; k < 12; k++) out[o + k] = matrices[m + k] * scale;
        for (let k = 12; k < 16; k++) out[o + k] = matrices[m + k];
        if (batch.fade) (batch.fade.array as Float32Array)[slot] = fade;
        if (mesh.instanceColor) {
          const color = mesh.instanceColor.array as Float32Array;
          color[slot * 3] = tints[i * 3];
          color[slot * 3 + 1] = tints[i * 3 + 1];
          color[slot * 3 + 2] = tints[i * 3 + 2];
        }
      }
      return true;
    };
    for (let i = lo; i < list.count; i++) {
      const m = i * 16;
      const z = matrices[m + 14];
      if (z > until) break;
      if (model.tree && outside[i] && ((i * 7) % 20) / 20 >= range.keep) continue;
      const x = matrices[m + 12];
      const y = matrices[m + 13];
      const dx = x - cam.x;
      const dy = y - cam.y;
      const dz = z - cam.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const radius = radii[i];
      // Big things keep their detail for longer.
      const size = model.tree ? 1 : clamp(radius / 1.6, 0.6, 2.6);
      if (d > view * size) continue;
      let level = 0;
      while (level < count - 1 && d > ends[level] * size) level++;
      if (d > KEEP + radius * 0.5) {
        SPHERE.center.set(x, model.tree ? y + radius * 0.75 : y, z);
        SPHERE.radius = radius * 1.15;
        if (!frustum.intersectsSphere(SPHERE)) continue;
      }
      if (level === count - 1) {
        // The last level shrinks into the ground at the end of its range.
        const left = clamp((view * size - d) / (view * size * 0.1), 0, 1);
        put(level, i, 0, 0.35 + 0.65 * left);
        continue;
      }
      if (!model.tree) {
        while (level < count && !put(level, i, 0, 1)) level++;
        continue;
      }
      const melt = clamp((d - ends[level] * (1 - MELT)) / (ends[level] * MELT), 0, 1);
      if (melt <= 0) {
        while (level < count && !put(level, i, 0, 1)) level++;
      } else if (put(level + 1, i, 1 + Math.max(0.01, melt), 1)) {
        put(level, i, Math.max(0.01, melt), 1);
      }
    }
    for (let l = 0; l < count; l++) {
      for (const { mesh, fade } of levels[l]) {
        commit(mesh, counts[l]);
        if (!fade || !counts[l]) continue;
        fade.clearUpdateRanges();
        fade.addUpdateRange(0, counts[l]);
        fade.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    // Instanced meshes own their buffers; shared geometry belongs to the library.
    for (const draw of this.draws) {
      for (const level of draw.levels) {
        for (const { mesh, fade } of level) {
          mesh.dispose();
          if (!fade) continue;
          // Let go of the borrowed buffers first: disposing would delete them from the GPU for everyone.
          const own = mesh.geometry;
          for (const name of Object.keys(own.attributes)) if (name !== 'aFade') own.deleteAttribute(name);
          own.setIndex(null);
          own.dispose();
        }
      }
    }
    this.cover.dispose();
    this.fire.dispose();
    for (const building of this.buildings) for (const mesh of building.meshes) mesh.geometry.dispose();
    this.draws = [];
    this.buildings = [];
    this.group.clear();
  }
}
