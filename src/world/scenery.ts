/**
 * Draws the layout: instanced props with levels of detail (crowd.ts), the far
 * trees (forest.ts), ground cover (cover.ts), merged buildings and the live camp
 * fire. Decides when each of them has to look at the camera again.
 */
import * as THREE from 'three';
import type { GameContext, QualityTier } from '../core/types';
import { GroundCover, type GroundSample, instanced, skipMirror } from './cover';
import { Crowd, STEP, type Reach } from './crowd';
import { Fire } from './fire';
import { FarForest, type FarTree } from './forest';
import { PROP_KINDS, PropList, type Layout, type PropKind, type Structure } from './layout';
import type { SceneryLibrary } from './library';
import { MeshBuilder } from './models/builder';
import type { KitMaterial } from './models/structures';
import type { TerrainField } from './terrain';

const TIERS: Record<QualityTier, Reach> = {
  low: { near: 14, mid: 40, far: 250, prop: 20, big: 1.5, keep: 0.6, melt: 0.09, shadow: 46 },
  medium: { near: 18, mid: 56, far: 400, prop: 32, big: 2, keep: 0.9, melt: 0.12, shadow: 56 },
  high: { near: 30, mid: 105, far: 600, prop: 64, big: 2.6, keep: 1, melt: 0.16, shadow: 105 },
};
/** Too small or too low to be made out in the river. */
const UNMIRRORED: ReadonlySet<string> = new Set(['scree', 'cairn', 'stump', 'log', 'pole', 'rope', 'juniper', 'boulderB', 'slab', 'iceBlock', 'icicles', 'drift', 'sastrugi', 'crevasse', 'snowSlab', 'snowBoulderB', 'boulderA', 'snowBoulderA', 'snowOutcrop', 'snag', 'rhododendron', 'serac']);
/** On phones these stones borrow the shape of another, squashed to fit: one draw call for three kinds. */
const STAND_INS: Partial<Record<PropKind, readonly [PropKind, number]>> = {
  boulderB: ['boulderA', 0.85], slab: ['boulderA', 0.55], snowBoulderB: ['snowBoulderA', 0.85], snowSlab: ['snowBoulderA', 0.55],
};
/** Kinds whose list of near copies is renewed in one frame; the others wait their turn. */
const GATHERS_PER_FRAME = 6;

interface Building { meshes: THREE.Mesh[]; position: THREE.Vector3; view: number }

const FORWARD = new THREE.Vector3();

export class Scenery {
  readonly group = new THREE.Group();
  private crowds: Crowd[] = [];
  private next = 0;
  private forest: FarForest;
  private buildings: Building[] = [];
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private wide = new THREE.Matrix4();
  private lastAt = new THREE.Vector3(1e9, 0, 0);
  private lastDir = new THREE.Vector3();
  private lastFov = 0;
  private lastTier: QualityTier | null = null;
  private cover: GroundCover;
  private fire: Fire;

  constructor(private ctx: GameContext, private library: SceneryLibrary, private field: TerrainField, private layout: Layout, light: THREE.PointLight | null) {
    this.group.name = 'scenery';
    this.group.matrixAutoUpdate = false;
    const far: { tree: FarTree; list: PropList }[] = [];
    const shared = ctx.render.tier !== 'high';
    for (const kind of PROP_KINDS) {
      if (shared && STAND_INS[kind]) continue;
      const guests = shared ? PROP_KINDS.filter((k) => STAND_INS[k]?.[0] === kind && layout.props[k].count) : [];
      const list = guests.length ? PropList.merged([[layout.props[kind], 1], ...guests.map((k) => [layout.props[k], STAND_INS[k]![1]] as const)]) : layout.props[kind];
      if (!list.count) continue;
      const model = library.models[kind];
      if (model.far) far.push({ tree: model.far, list });
      const levels = model.levels.map((level) => level.parts.map((part) => {
        const mesh = instanced(part.geometry, library.material(part.material), Math.min(level.cap, list.count), model.tinted && part.material !== 'bark' && part.material !== 'snow');
        mesh.castShadow = part.cast;
        if (part.material === 'painted') mesh.customDepthMaterial = library.paintedShadow[1];
        mesh.name = kind;
        if (UNMIRRORED.has(kind)) skipMirror(mesh, ctx.render.camera);
        this.group.add(mesh);
        return mesh;
      }));
      this.crowds.push(new Crowd(kind, list, model, levels));
    }
    this.forest = new FarForest(far, library.plant);
    this.cover = new GroundCover(field, layout, library, ctx.render.camera);
    this.fire = new Fire(ctx, layout.features.filter((f) => f.kind === 'campfire').map((f) => f.position), light);
    this.group.add(this.forest.mesh, this.cover.group, this.fire.group);
  }

  readFrom(sample: GroundSample): void {
    this.cover.readFrom(sample);
  }

  /**
   * Turns the buildings' triangles into meshes, a few at a time. Neighbours share
   * their draw calls, one per kind of surface: the whole camp is one group, and on
   * weaker phones so is every 40 m of a run.
   */
  *build(): Generator<void> {
    const { tier } = this.ctx.render;
    const { camp } = this.field.spec;
    const groups = new Map<string, Structure[]>();
    this.layout.structures.forEach((structure, i) => {
      // Named meshes are looked up by others and keep their own place in the scene.
      const key = structure.name ? `only ${i}` : camp ? 'camp' : tier === 'high' ? `only ${i}` : `z ${Math.floor(structure.position.z / 40)}`;
      const group = groups.get(key);
      if (group) group.push(structure);
      else groups.set(key, [structure]);
    });
    const placement = new THREE.Matrix4();
    for (const group of groups.values()) {
      const home = group[0];
      const merged = new Map<KitMaterial, MeshBuilder>();
      for (const { kit, position, yaw } of group) {
        placement.makeRotationY(yaw).setPosition(position.x - home.position.x, position.y - home.position.y, position.z - home.position.z);
        for (const [from, builder] of kit.parts) {
          if (builder.empty) continue;
          // One draw call per kind of surface is a luxury on the weakest: near relations share one.
          const material = tier !== 'low' ? from : from === 'bark' ? 'wood' : from === 'rock' ? 'stone' : from;
          let into = merged.get(material);
          if (!into) merged.set(material, (into = new MeshBuilder()));
          into.absorb(builder, placement);
        }
        kit.parts.clear();
        yield;
      }
      const meshes: THREE.Mesh[] = [];
      for (const [material, builder] of merged) {
        const mesh = new THREE.Mesh(builder.build(), this.library.material(material));
        if (home.name) mesh.name = home.name;
        mesh.position.copy(home.position);
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = material !== 'glow';
        if (material === 'painted') mesh.customDepthMaterial = this.library.paintedShadow[0];
        mesh.receiveShadow = true;
        this.group.add(mesh);
        meshes.push(mesh);
      }
      this.buildings.push({ meshes, position: home.position, view: Math.max(...group.map((s) => s.view + s.position.distanceTo(home.position))) });
      yield;
    }
  }

  update(dt: number, focus: THREE.Vector3): void {
    const { camera, tier, scene } = this.ctx.render;
    this.fire.update(dt, focus);
    const range = TIERS[tier];
    const cam = camera.position;
    camera.getWorldDirection(FORWARD);
    const fresh = tier !== this.lastTier || cam.distanceToSquared(this.lastAt) > 900;
    if (fresh) this.library.setReach(range);

    // The view is widened, so small moves need no new sorting.
    const turned = fresh || camera.fov !== this.lastFov || cam.distanceToSquared(this.lastAt) > 0.5 || FORWARD.dot(this.lastDir) < 0.9988;
    if (turned) {
      this.lastTier = tier;
      this.lastFov = camera.fov;
      this.lastAt.copy(cam);
      this.lastDir.copy(FORWARD);
      this.wide.copy(camera.projectionMatrix);
      this.wide.elements[0] *= 0.9;
      this.wide.elements[5] *= 0.86;
      this.viewProjection.multiplyMatrices(this.wide, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.viewProjection);
      // Only what lies ahead of the view, unless it looks across the valley.
      const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.15;
      const side = Math.sin(Math.min(half, 1.5));
      const level = Math.hypot(FORWARD.x, FORWARD.z);
      const along = level > 0.3 ? FORWARD.z / level : 0;
      this.forest.show(cam.z - (along > side ? 5 : range.far), cam.z + (along < -side ? 5 : range.far));
    }
    // What is near changes slowly: renew a few kinds per frame.
    const { crowds } = this;
    let budget = fresh ? crowds.length : GATHERS_PER_FRAME;
    for (let k = 0; k < crowds.length; k++) {
      const crowd = crowds[(this.next + k) % crowds.length];
      let changed = turned;
      if (fresh || (budget > 0 && crowd.at.distanceToSquared(cam) > STEP * STEP * 0.5)) {
        crowd.gather(cam, range);
        budget--;
        changed = true;
        if (budget === 0) this.next = (this.next + k + 1) % crowds.length;
      }
      if (changed) crowd.sift(cam, this.frustum);
    }
    if (turned) this.showBuildings(cam, range);
    this.cover.update(dt, focus, cam, this.frustum, turned, tier, scene, this.group.parent);
  }

  private showBuildings(cam: THREE.Vector3, range: Reach): void {
    const scale = range.far / TIERS.medium.far;
    for (let i = 0; i < this.buildings.length; i++) {
      const { meshes, position, view } = this.buildings[i];
      const d = position.distanceTo(cam);
      const seen = d < view * (0.4 + 0.6 * scale);
      // Lamp flames are specks beyond a few steps.
      for (let k = 0; k < meshes.length; k++) meshes[k].visible = seen && (meshes[k].material !== this.library.glow || d < 45);
    }
  }

  dispose(): void {
    // Instanced meshes own their buffers; the geometry belongs to the library.
    for (const crowd of this.crowds) for (const level of crowd.levels) for (const mesh of level) mesh.dispose();
    this.forest.dispose();
    this.cover.dispose();
    this.fire.dispose();
    for (const building of this.buildings) for (const mesh of building.meshes) mesh.geometry.dispose();
    this.crowds = [];
    this.buildings = [];
    this.group.clear();
  }
}
