/**
 * Draws the layout: instanced props with three levels of detail, grass around
 * the hero, merged buildings and the live camp fire. Everything repeated is
 * culled here per instance, so off-screen trees cost no triangles.
 */
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/noise';
import { hash32 } from '../core/rng';
import type { GameContext, QualityTier } from '../core/types';
import { PROP_KINDS, type Layout, type PropKind } from './layout';
import type { TerrainField } from './terrain';
import { MeshBuilder } from './models/builder';
import { DEODAR, PINE, coniferFar, coniferNear, coniferTrunk, fallenLog, grassClump, rhododendron } from './models/plants';
import { boulder, cairn, iceBlock, scree, serac, snowDrift } from './models/stones';
import { chorten, type KitMaterial } from './models/structures';

type Material = KitMaterial | 'bark' | 'foliage' | 'flagBlue' | 'flagWhite' | 'flagRed' | 'flagGreen' | 'flagYellow';

interface Part { geometry: THREE.BufferGeometry; material: Material; cast: boolean }
interface Level { parts: Part[]; cap: number }
interface Model {
  levels: Level[];
  /** Where each level ends, as a multiple of the tier's near / mid / far range. */
  reach: readonly number[];
  tinted: boolean;
}

/** Near, middle and far draw distances in metres, and the share of trees kept outside the corridor. */
const TIERS: Record<QualityTier, { near: number; mid: number; far: number; keep: number; grass: number; grassStep: number }> = {
  low: { near: 22, mid: 70, far: 230, keep: 0.5, grass: 0, grassStep: 1 },
  medium: { near: 44, mid: 115, far: 360, keep: 0.85, grass: 22, grassStep: 0.95 },
  high: { near: 66, mid: 170, far: 520, keep: 1, grass: 32, grassStep: 0.72 },
};

const FLAG_TINTS: Record<string, number> = {
  flagBlue: 0x2f62b5, flagWhite: 0xf0ede2, flagRed: 0xc73529, flagGreen: 0x2e8c4c, flagYellow: 0xeab52f,
};

/**
 * Models and private materials. Built once and kept for the life of the page:
 * they do not depend on the seed, so rebuilding them per run would be waste.
 */
export class SceneryLibrary {
  readonly models: Record<PropKind, Model>;
  readonly grass: THREE.BufferGeometry[];
  readonly painted: THREE.MeshStandardMaterial;
  readonly backdrop: THREE.MeshStandardMaterial;
  readonly flame: THREE.Material;
  readonly flameCore: THREE.Material;
  readonly flameGeometry: THREE.BufferGeometry;
  private geometries: THREE.BufferGeometry[] = [];

  constructor(private ctx: GameContext) {
    const g = (mb: MeshBuilder) => {
      const geometry = mb.build();
      this.geometries.push(geometry);
      return geometry;
    };
    const part = (mb: MeshBuilder, material: Material, cast = true): Part => ({ geometry: g(mb), material, cast });
    const simple = (reach: number, material: Material, near: MeshBuilder, far?: MeshBuilder, tinted = false): Model => ({
      levels: far ? [{ parts: [part(near, material)], cap: 200 }, { parts: [part(far, material, false)], cap: 500 }] : [{ parts: [part(near, material)], cap: 700 }],
      reach: far ? [1, reach] : [reach],
      tinted,
    });
    const conifer = (shape: typeof DEODAR, seed: number): Model => ({
      levels: [
        { parts: [part(coniferNear(shape, seed), 'foliage'), part(coniferTrunk(shape), 'bark')], cap: 90 },
        { parts: [part(coniferFar(shape, seed + 1, 7, 6), 'foliage')], cap: 500 },
        { parts: [part(coniferFar(shape, seed + 2, 3, 3), 'foliage', false)], cap: 1400 },
      ],
      reach: [1, 1, 1],
      tinted: true,
    });
    const flag = (kind: Material): Model => ({ levels: [{ parts: [{ geometry: flagGeometry, material: kind, cast: false }], cap: 420 }], reach: [2.6], tinted: false });
    const flagGeometry = buildFlag();
    this.geometries.push(flagGeometry);
    const rope = new MeshBuilder().paint(0x9b8a66).tube([0, 0, 0], [0, 0, 1], 0.013, 0.013, 3);
    const pole = new MeshBuilder().paint(0x7b5d3f).tube([0, -0.15, 0], [0, 1, 0], 0.07, 0.045, 6, true);
    const ice = serac(31);
    const chortenModel = new MeshBuilder();
    chorten(chortenModel, 0, 0, 0, 1);

    this.models = {
      deodar: conifer(DEODAR, 11),
      pine: conifer(PINE, 23),
      rhododendron: {
        levels: [{ parts: [part(rhododendron(5, 34), 'foliage')], cap: 60 }, { parts: [part(rhododendron(6, 9), 'foliage', false)], cap: 260 }],
        reach: [0.62, 3.2], tinted: true,
      },
      boulderA: simple(5, 'rock', boulder(3, 3), boulder(3, 1), true),
      boulderB: simple(5, 'rock', boulder(17, 3), boulder(17, 1), true),
      scree: simple(2.4, 'rock', scree(8)),
      log: simple(3, 'bark', fallenLog(4)),
      cairn: simple(3.6, 'stone', cairn(2)),
      chorten: simple(6, 'painted', chortenModel),
      pole: simple(4, 'wood', pole),
      rope: simple(2.6, 'painted', rope),
      flagBlue: flag('flagBlue'), flagWhite: flag('flagWhite'), flagRed: flag('flagRed'), flagGreen: flag('flagGreen'), flagYellow: flag('flagYellow'),
      serac: { levels: [{ parts: [part(ice.ice, 'ice'), part(ice.snow, 'snow', false)], cap: 160 }], reach: [6], tinted: false },
      iceBlock: simple(4, 'ice', iceBlock(12)),
      drift: simple(2.2, 'snow', snowDrift(9)),
    };
    for (const kind of ['rope', 'drift', 'scree'] as const) this.models[kind].levels[0].parts[0].cast = false;

    this.grass = [g(grassClump(1, 11)), g(grassClump(2, 5, 0x4c86d8)), g(grassClump(3, 5, 0xedc53c))];

    const { materials } = ctx.render;
    // Odd base colours keep these private even if the library caches by options.
    this.painted = materials.standard({ color: 0xfffffe, roughness: 0.86 }) as THREE.MeshStandardMaterial;
    this.painted.vertexColors = true;
    this.painted.side = THREE.DoubleSide;
    this.backdrop = materials.standard({ color: 0xfffefe, roughness: 0.97 }) as THREE.MeshStandardMaterial;
    this.backdrop.vertexColors = true;
    this.flame = materials.standard({ color: 0x401000, emissive: 0xff6a1a, emissiveIntensity: 2.2, roughness: 1, transparent: true, opacity: 0.78 });
    this.flameCore = materials.standard({ color: 0x402000, emissive: 0xffd27a, emissiveIntensity: 2.6, roughness: 1, transparent: true, opacity: 0.9 });
    this.flameGeometry = g(flameShape());
  }

  material(name: Material): THREE.Material {
    const { materials } = this.ctx.render;
    switch (name) {
      case 'stone': return materials.stone();
      case 'wood': return materials.wood();
      case 'rock': return materials.rock();
      case 'ice': return materials.ice();
      case 'snow': return materials.snow();
      case 'bark': return materials.bark();
      case 'foliage': return materials.foliage(0xffffff);
      case 'painted': return this.painted;
      default: return materials.cloth(FLAG_TINTS[name]);
    }
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    this.painted.dispose();
    this.backdrop.dispose();
    this.flame.dispose();
    this.flameCore.dispose();
  }
}

/** 36 x 30 cm cloth hanging from its top edge; v = 1 on the line. */
function buildFlag(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(0.38, 0.34, 2, 3);
  geometry.translate(0, -0.17, 0);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, 0.05 * Math.sin(p.getX(i) * 9 + p.getY(i) * 7) * (-p.getY(i) / 0.34));
  geometry.computeVertexNormals();
  return geometry;
}

function flameShape(): MeshBuilder {
  const mb = new MeshBuilder();
  const tongues = [[0, 0, 0.3, 1.0], [0.16, 0.08, 0.19, 0.7], [-0.14, 0.1, 0.2, 0.62], [0.02, -0.17, 0.18, 0.78]] as const;
  for (const [x, z, r, h] of tongues) {
    mb.at(x, 0.05, z, x * 9).lathe([[r * 0.55, 0], [r, h * 0.2], [r * 0.74, h * 0.45], [r * 0.32, h * 0.75], [0, h]], 7);
  }
  return mb;
}

interface Batch { mesh: THREE.InstancedMesh; tinted: boolean }
interface PropDraw { kind: PropKind; levels: Batch[][]; model: Model }

const SPHERE = new THREE.Sphere();
const KEEP = 13;

export class Scenery {
  readonly group = new THREE.Group();
  private draws: PropDraw[] = [];
  private grass: THREE.InstancedMesh[] = [];
  private grassData: Float32Array[] = [];
  private grassCount = [0, 0, 0];
  private grassAt = new THREE.Vector3(1e9, 0, 0);
  private grassTier: QualityTier | null = null;
  private buildings: { meshes: THREE.Mesh[]; position: THREE.Vector3; view: number }[] = [];
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private lastView = new THREE.Matrix4();
  private lastTier: QualityTier | null = null;
  private dirty = true;
  private counts = new Int32Array(4);
  private flames = new THREE.Group();
  private fires: THREE.Vector3[] = [];
  private emberClock = 0;
  private ember = new THREE.Vector3();
  private flicker = 0;

  constructor(private ctx: GameContext, private library: SceneryLibrary, private field: TerrainField, private layout: Layout, private light: THREE.PointLight | null) {
    this.group.name = 'scenery';
    for (const kind of PROP_KINDS) {
      const list = layout.props[kind];
      if (!list.count) continue;
      const model = library.models[kind];
      const levels = model.levels.map((level) => level.parts.map((part): Batch => {
        const mesh = new THREE.InstancedMesh(part.geometry, library.material(part.material), Math.min(level.cap, list.count));
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const tinted = model.tinted && part.material !== 'bark';
        if (tinted) {
          mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3);
          mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        }
        mesh.frustumCulled = false;
        mesh.castShadow = part.cast;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.count = 0;
        mesh.visible = false;
        mesh.name = kind;
        this.group.add(mesh);
        return { mesh, tinted };
      }));
      this.draws.push({ kind, levels, model });
    }
    const flameOuter = new THREE.Mesh(library.flameGeometry, library.flame);
    const flameInner = new THREE.Mesh(library.flameGeometry, library.flameCore);
    flameInner.scale.set(0.55, 0.62, 0.55);
    this.flames.add(flameOuter, flameInner);
    this.flames.visible = false;
    this.group.add(this.flames);
    for (const feature of layout.features) if (feature.kind === 'campfire') this.fires.push(feature.position);
  }

  /** Turns the buildings' triangles into meshes, a few at a time. */
  *build(): Generator<void> {
    for (const structure of this.layout.structures) {
      const meshes: THREE.Mesh[] = [];
      for (const [material, builder] of structure.kit.parts) {
        if (builder.empty) continue;
        const mesh = new THREE.Mesh(builder.build(), this.library.material(material));
        if (structure.name) mesh.name = structure.name;
        mesh.position.copy(structure.position);
        mesh.rotation.y = structure.yaw;
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = true;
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
    const { camera, tier } = this.ctx.render;
    this.fire(dt, focus);
    if (tier !== this.lastTier) this.dirty = true;
    this.lastTier = tier;
    this.growGrass(focus, tier);
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!this.dirty && this.viewProjection.equals(this.lastView)) return;
    this.lastView.copy(this.viewProjection);
    this.dirty = false;
    this.frustum.setFromProjectionMatrix(this.viewProjection);

    const range = TIERS[tier];
    const cam = camera.position;
    const spans = [range.near, range.mid, range.far];
    for (const draw of this.draws) this.cull(draw, cam, range.near, spans, range.keep);
    const scale = range.far / TIERS.medium.far;
    for (const building of this.buildings) {
      const seen = building.position.distanceTo(cam) < building.view * (0.4 + 0.6 * scale);
      for (const mesh of building.meshes) mesh.visible = seen;
    }
    this.cullGrass(cam);
  }

  private cull(draw: PropDraw, cam: THREE.Vector3, near: number, spans: readonly number[], keep: number): void {
    const { model, levels, kind } = draw;
    const list = this.layout.props[kind];
    const trees = model.levels.length === 3;
    const count = model.levels.length;
    const { counts, frustum } = this;
    counts.fill(0);
    let view = 0;
    for (let l = 0; l < count; l++) view = Math.max(view, trees ? spans[l] : near * model.reach[l]);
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
    for (let i = lo; i < list.count; i++) {
      const m = i * 16;
      const z = matrices[m + 14];
      if (z > until) break;
      if (outside[i] && ((i * 7) % 20) / 20 >= keep) continue;
      const x = matrices[m + 12];
      const y = matrices[m + 13];
      const dx = x - cam.x;
      const dy = y - cam.y;
      const dz = z - cam.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let level = 0;
      while (level < count && d > (trees ? spans[level] : near * model.reach[level])) level++;
      if (level === count) continue;
      const radius = radii[i];
      // Things right beside the camera stay in so their shadows do.
      if (d > KEEP + radius * 0.5) {
        SPHERE.center.set(x, trees ? y + radius * 0.75 : y, z);
        SPHERE.radius = radius * 1.15;
        if (!frustum.intersectsSphere(SPHERE)) continue;
      }
      const batches = levels[level];
      const slot = counts[level];
      if (slot >= batches[0].mesh.instanceMatrix.count) continue;
      counts[level] = slot + 1;
      for (let b = 0; b < batches.length; b++) {
        const mesh = batches[b].mesh;
        const out = mesh.instanceMatrix.array as Float32Array;
        const o = slot * 16;
        for (let k = 0; k < 16; k++) out[o + k] = matrices[m + k];
        if (batches[b].tinted) {
          const color = mesh.instanceColor!.array as Float32Array;
          color[slot * 3] = tints[i * 3];
          color[slot * 3 + 1] = tints[i * 3 + 1];
          color[slot * 3 + 2] = tints[i * 3 + 2];
        }
      }
    }
    for (let l = 0; l < count; l++) {
      for (let b = 0; b < levels[l].length; b++) commit(levels[l][b].mesh, counts[l]);
    }
  }

  // ------------------------------------------------------------------- grass

  private growGrass(focus: THREE.Vector3, tier: QualityTier): void {
    const { grass: reach, grassStep: step } = TIERS[tier];
    if (reach === 0 || this.field.spec.flat) {
      if (this.grassTier !== tier) {
        this.grassCount.fill(0);
        for (const mesh of this.grass) commit(mesh, 0);
        this.grassTier = tier;
      }
      return;
    }
    if (tier === this.grassTier && Math.hypot(focus.x - this.grassAt.x, focus.z - this.grassAt.z) < 2.5) return;
    this.grassTier = tier;
    this.grassAt.copy(focus);
    this.dirty = true;
    if (!this.grass.length) {
      for (let k = 0; k < 3; k++) {
        const capacity = k === 0 ? 5200 : 700;
        const mesh = new THREE.InstancedMesh(this.library.grass[k], this.library.material('foliage'), capacity);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.name = 'grass';
        this.grass.push(mesh);
        this.grassData.push(new Float32Array(capacity * 16));
        this.group.add(mesh);
      }
    }
    this.grassCount.fill(0);
    const { field } = this;
    const { seed } = field.spec;
    const i0 = Math.floor((focus.x - reach) / step);
    const i1 = Math.ceil((focus.x + reach) / step);
    const j0 = Math.floor((focus.z - reach) / step);
    const j1 = Math.ceil((focus.z + reach) / step);
    for (let j = j0; j <= j1; j++) {
      const rowZ = j * step;
      const lush = field.weightAt('valley', rowZ) + field.weightAt('camp', rowZ) + field.weightAt('forest', rowZ) * 0.45 + field.weightAt('ruins', rowZ) * 0.5;
      if (lush < 0.05) continue;
      for (let i = i0; i <= i1; i++) {
        const h = hash32(seed ^ 0x6a55, i, j);
        const a = (h & 1023) / 1023;
        const b = ((h >>> 10) & 1023) / 1023;
        const c = ((h >>> 20) & 1023) / 1023;
        const x = (i + a * 0.95) * step;
        const z = (j + b * 0.95) * step;
        const d = Math.hypot(x - focus.x, z - focus.z);
        if (d > reach) continue;
        const patch = field.noise.get(x * 0.06, z * 0.06 + 500) * 0.35 + 0.75;
        if (c > lush * patch) continue;
        const u = Math.abs(x - field.pathCenterX(z));
        if (u < 1.5 + b * 0.8) continue;
        if (field.spec.camp && Math.hypot(x, z) < 4.5 + a * 1.5) continue;
        if (field.riverDistance(x, z) < 0.7 + b) continue;
        if (field.slopeAt(x, z) > 0.95 || this.onPad(x, z)) continue;
        const kind = c < 0.07 * patch ? (field.noise.get(x * 0.05 + 30, z * 0.05) > 0 ? 1 : 2) : 0;
        const slot = this.grassCount[kind];
        const data = this.grassData[kind];
        if (slot * 16 >= data.length) continue;
        this.grassCount[kind] = slot + 1;
        const s = (0.75 + 0.65 * a) * smoothstep(reach, reach * 0.72, d);
        const yaw = b * 6.283;
        const o = slot * 16;
        const cos = Math.cos(yaw) * s * 1.35;
        const sin = Math.sin(yaw) * s * 1.35;
        data[o] = cos; data[o + 1] = 0; data[o + 2] = -sin; data[o + 3] = 0;
        data[o + 4] = 0; data[o + 5] = s; data[o + 6] = 0; data[o + 7] = 0;
        data[o + 8] = sin; data[o + 9] = 0; data[o + 10] = cos; data[o + 11] = 0;
        data[o + 12] = x; data[o + 13] = field.groundAt(x, z); data[o + 14] = z; data[o + 15] = 1;
      }
    }
  }

  private onPad(x: number, z: number): boolean {
    const { field } = this;
    const { pads } = field.sites;
    for (let i = 0; i < pads.length; i++) {
      if (Math.abs(z - pads[i].z) < pads[i].hz && Math.abs(x - field.pathCenterX(z) - pads[i].u) < pads[i].hu) return true;
    }
    return false;
  }

  private cullGrass(cam: THREE.Vector3): void {
    for (let k = 0; k < this.grass.length; k++) {
      const data = this.grassData[k];
      const out = this.grass[k].instanceMatrix.array as Float32Array;
      let n = 0;
      for (let i = 0; i < this.grassCount[k]; i++) {
        const o = i * 16;
        SPHERE.center.set(data[o + 12], data[o + 13], data[o + 14]);
        SPHERE.radius = 0.6;
        if (!this.frustum.intersectsSphere(SPHERE)) continue;
        // Thin out with distance: far tufts merge into the ground colour anyway.
        const d2 = (data[o + 12] - cam.x) ** 2 + (data[o + 14] - cam.z) ** 2;
        if (d2 > 380 && i % 3 === 0) continue;
        for (let j = 0; j < 16; j++) out[n * 16 + j] = data[o + j];
        n++;
      }
      commit(this.grass[k], n);
    }
  }

  // -------------------------------------------------------------------- fire

  private fire(dt: number, focus: THREE.Vector3): void {
    let best = 100;
    let at: THREE.Vector3 | null = null;
    for (let i = 0; i < this.fires.length; i++) {
      const d = this.fires[i].distanceTo(focus);
      if (d < best) {
        best = d;
        at = this.fires[i];
      }
    }
    this.flames.visible = at !== null;
    if (!at) {
      if (this.light) this.light.intensity = 0;
      return;
    }
    this.flicker += dt;
    const t = this.flicker;
    const pulse = 0.86 + 0.09 * Math.sin(t * 11) + 0.08 * Math.sin(t * 17.3 + 1);
    this.flames.position.copy(at);
    this.flames.children[0].scale.set(1.05 - pulse * 0.1, pulse * 1.1, 1.05 - pulse * 0.1);
    this.flames.children[0].rotation.y = t * 1.3;
    this.flames.children[1].scale.set(0.55, 0.45 + pulse * 0.25, 0.55);
    this.flames.children[1].rotation.y = -t * 2.1;
    if (this.light) {
      this.light.position.set(at.x + 0.06 * Math.sin(t * 9), at.y + 1.1, at.z + 0.06 * Math.cos(t * 7));
      this.light.intensity = 26 * pulse * clamp((90 - best) / 20, 0, 1);
    }
    this.emberClock -= dt;
    if (this.emberClock <= 0 && best < 45) {
      this.emberClock = 0.22;
      this.ctx.render.spawnParticles('embers', this.ember.set(at.x, at.y + 0.55, at.z), { count: 2, scale: 0.6 });
    }
  }

  dispose(): void {
    // Instanced meshes own their buffers; their geometry belongs to the library.
    for (const draw of this.draws) for (const level of draw.levels) for (const batch of level) batch.mesh.dispose();
    for (const mesh of this.grass) mesh.dispose();
    for (const building of this.buildings) for (const mesh of building.meshes) mesh.geometry.dispose();
    if (this.light) this.light.intensity = 0;
    this.draws = [];
    this.grass = [];
    this.buildings = [];
    this.group.clear();
  }
}

function commit(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (!count) return;
  const { instanceMatrix, instanceColor } = mesh;
  instanceMatrix.clearUpdateRanges();
  instanceMatrix.addUpdateRange(0, count * 16);
  instanceMatrix.needsUpdate = true;
  if (instanceColor) {
    instanceColor.clearUpdateRanges();
    instanceColor.addUpdateRange(0, count * 3);
    instanceColor.needsUpdate = true;
  }
}
