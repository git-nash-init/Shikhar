/**
 * Models and private materials for the scenery. Built once and kept for the
 * life of the page: they do not depend on the seed, so rebuilding them per run
 * would be waste. Every surface comes from `ctx.render.materials`.
 */
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { dressBackdrop, plumeMaterial } from './backdrop';
import type { Reach } from './crowd';
import type { FarTree } from './forest';
import type { PropKind } from './layout';
import { ALPHA_TEST, buildAtlasTexture, type Cell } from './models/atlas';
import { MeshBuilder, WOOD_GAIN, roundness } from './models/builder';
import { DEODAR, SPRUCE, birch, coniferCrown, coniferMid, coniferTrunk, fallenLog, fernClump, juniper, litter, rhododendron, snag, stump, type ConiferShape } from './models/plants';
import { boulder, cairn, cobbles, crevasse, iceBlock, icicles, sastrugi, scree, serac, snowCap, snowDrift, type BOULDERS } from './models/stones';
import { chorten, type KitMaterial } from './models/structures';

export type Material = KitMaterial | 'plant' | 'flag';

export interface Part { geometry: THREE.BufferGeometry; material: Material; cast: boolean }
export interface Level { parts: Part[]; cap: number }
export interface Model {
  levels: Level[];
  /** Where each level ends, as a multiple of the tier's near and mid tree ranges or of its prop range. */
  reach: readonly number[];
  /** Trees use the near and mid ranges and melt from one level into the next. */
  tree: boolean;
  tinted: boolean;
  /** The picture that stands in beyond the last level. */
  far?: FarTree;
}

/** What grows and lies on the ground around the hero. */
export const COVER_KINDS = ['grass', 'seedGrass', 'tussock', 'fern', 'blue', 'yellow', 'pink', 'reeds', 'litter', 'pebbles', 'crust', 'chips', 'herb', 'stone'] as const;
export type CoverKind = (typeof COVER_KINDS)[number];

/** Grasses, flowers and reeds are all the same crossed cards with another picture, so they share one mesh (see cover.ts). */
export type CoverModel =
  | { geometry: THREE.BufferGeometry; material: Material; cap: number; cell?: undefined }
  | { cell: Cell; height: number; width: number };

export class SceneryLibrary {
  readonly models: Record<PropKind, Model>;
  readonly cover: Record<CoverKind, CoverModel>;
  readonly tuftPlanes: number;
  readonly painted: THREE.MeshStandardMaterial;
  /**
   * Shadow materials for what is painted, alone and repeated. The renderer shares one among all plain things and
   * does not notice when only the side changes, so the two-sided shader would be compiled at some random moment of a walk.
   */
  readonly paintedShadow = [new THREE.MeshDepthMaterial(), new THREE.MeshDepthMaterial()] as const;
  readonly glow: THREE.MeshBasicMaterial;
  readonly plant: THREE.Material;
  readonly backdrop: THREE.MeshStandardMaterial;
  readonly plume: THREE.Material;
  readonly plumeTime = { value: 0 };
  /** How much of the far ranges shows through the haze, 0 to 0.5. */
  readonly peakKeep = { value: 0.5 };
  /** Near, mid and far tree ranges and the share of outer trees kept; then the width of a cross-fade. */
  private readonly reach = { trees: { value: new THREE.Vector4(20, 62, 400, 1) }, melt: { value: 0.12 } };
  private geometries: THREE.BufferGeometry[] = [];
  private atlas: THREE.DataTexture;
  private relief: THREE.DataTexture;

  constructor(private ctx: GameContext) {
    const low = ctx.render.tier === 'low';
    roundness.value = low ? 0.6 : ctx.render.tier === 'medium' ? 0.8 : 1;
    roundness.rocks = 0;
    const g = (mb: MeshBuilder) => {
      const geometry = mb.build();
      this.geometries.push(geometry);
      return geometry;
    };
    const part = (mb: MeshBuilder, material: Material, cast = true): Part => ({ geometry: g(mb), material, cast });
    /** The same thing in up to three finenesses. */
    const prop = (ends: readonly number[], all: Part[][], tinted = false, caps: readonly number[] = [160, 420, 900]): Model => {
      // Weak phones never load the finest version: fewer triangles and one draw call less.
      const skip = low && all.length > 1 ? 1 : 0;
      const levels = all.slice(skip);
      const reach = ends.slice(skip);
      return { levels: levels.map((parts, i) => ({ parts, cap: levels.length === 1 ? 900 : caps[i + skip] })), reach, tree: false, tinted };
    };
    const conifer = (shape: ConiferShape, seed: number, near: number, mid: number): Model => ({
      levels: [
        { parts: [part(coniferCrown(shape, seed, near, 2, shape.tiered ? 0.5 : 0.85, 1.12), 'plant'), part(coniferTrunk(shape, seed), 'bark')], cap: 90 },
        { parts: [part(coniferMid(shape, seed, mid), 'plant')], cap: 420 },
      ],
      reach: [1, 1], tree: true, tinted: true,
      far: { cell: shape.far, height: shape.height * 1.02, width: shape.reach * 2.15, start: 1, end: 1 },
    });
    const rock = (kind: keyof typeof BOULDERS, reach: readonly number[], snowy: boolean): Model => prop(
      reach,
      [5, 2, 1].map((detail, i) => (snowy ? [part(boulder(kind, detail), 'rock', i < 2), part(snowCap(kind, detail), 'snow', false)] : [part(boulder(kind, detail, true), 'rock', i < 2)])),
      true,
    );
    const flags = ([[3, 4], [2, 2], [1, 1]] as const).map(([across, down]): Part[] => {
      const geometry = buildFlag(across, down);
      this.geometries.push(geometry);
      return [{ geometry, material: 'flag', cast: false }];
    });
    const rope = new MeshBuilder().paint(0x9b8a66).tube([0, 0, 0], [0, 0, 1], 0.012, 0.012, 3);
    const pole = new MeshBuilder(WOOD_GAIN).paint(0xb3946f).tube([0, -0.15, 0], [0.012, 0.5, 0.01], 0.058, 0.05, 7).tube([0.012, 0.5, 0.01], [0, 1, 0], 0.05, 0.036, 7, true);
    const ice = serac(31, 4);
    const iceFar = serac(31, 1);
    const slot = crevasse(5);
    const chortenModel = new MeshBuilder();
    chorten(chortenModel, 0, 0, 0, 1);

    this.models = {
      deodar: conifer(DEODAR, 11, 52, 26),
      spruce: conifer(SPRUCE, 23, 72, 30),
      birch: {
        levels: [
          { parts: [part(birch(7, 74, 5), 'plant')], cap: 50 },
          { parts: [part(birch(7, 22, 3), 'plant')], cap: 220 },
        ],
        reach: [0.9, 0.8], tree: true, tinted: true,
        far: { cell: 'birchFar', height: 7.4, width: 6.6, start: 0.8, end: 0.85 },
      },
      juniper: {
        levels: [{ parts: [part(juniper(3, 26), 'plant')], cap: 60 }, { parts: [part(juniper(3, 9), 'plant', false)], cap: 700 }],
        reach: [0.7, 1.9], tree: true, tinted: true,
      },
      rhododendron: {
        levels: [{ parts: [part(rhododendron(5, 88, 0.5), 'plant')], cap: 60 }, { parts: [part(rhododendron(5, 18, 1.05), 'plant')], cap: 420 }],
        reach: [0.7, 2], tree: true, tinted: true,
      },
      snag: prop([1.2, 5], [[part(snag(4), 'wood')], [part(snag(4), 'wood', false)]]),
      boulderA: rock('boulderA', [0.42, 1.5, 6], false),
      boulderB: rock('boulderB', [0.42, 1.5, 6], false),
      slab: rock('slab', [0.42, 1.5, 6], false),
      outcrop: rock('outcrop', [0.6, 2.2, 9], false),
      snowBoulderA: rock('boulderA', [0.42, 1.5, 6], true),
      snowBoulderB: rock('boulderB', [0.42, 1.5, 6], true),
      snowSlab: rock('slab', [0.42, 1.5, 6], true),
      snowOutcrop: rock('outcrop', [0.6, 2.2, 9], true),
      scree: prop([0.4, 1, 2.6], [[part(scree(8, 34, 0), 'rock', false)], [part(scree(8, 9, 0), 'rock', false)], [part(scree(8, 6, 0, true), 'rock', false)]], true),
      log: prop([0.7, 3], [[part(fallenLog(4, 12), 'bark')], [part(fallenLog(4, 6), 'bark', false)]]),
      stump: prop([2], [[part(stump(6), 'bark')]]),
      cairn: prop([0.3, 0.9, 3.6], [[part(cairn(2, 2), 'rock')], [part(cairn(2, 1, 0), 'rock')], [part(cairn(2, 0, 0), 'rock')]]),
      chorten: prop([6], [[part(chortenModel, 'painted')]]),
      pole: prop([4], [[part(pole, 'wood')]]),
      rope: prop([2.6], [[part(rope, 'painted', false)]]),
      flag: prop([0.25, 0.8, 2.6], flags, true, [300, 600, 900]),
      serac: prop([1.1, 7], [[part(ice.ice, 'ice'), part(ice.snow, 'snow', false)], [part(iceFar.ice, 'ice'), part(iceFar.snow, 'snow', false)]]),
      iceBlock: prop([0.5, 4], [[part(iceBlock(12, 4), 'ice')], [part(iceBlock(12, 1), 'ice', false)]]),
      icicles: prop([1.4], [[part(icicles(3), 'ice', false)]]),
      crevasse: prop([4], [[part(slot.ice, 'painted', false), part(slot.snow, 'snow', false)]]),
      drift: prop([2.4], [[part(snowDrift(9), 'snow', false)]]),
      sastrugi: prop([1.5], [[part(sastrugi(4), 'snow', false)]]),
    };

    for (const model of Object.values(this.models)) if (model.tree) addSpans(model);

    this.cover = {
      grass: { cell: 'grass', height: 0.4, width: 0.78 },
      seedGrass: { cell: 'seedGrass', height: 0.62, width: 1 },
      tussock: { cell: 'tussock', height: 0.55, width: 0.85 },
      blue: { cell: 'blueFlowers', height: 0.36, width: 0.5 },
      yellow: { cell: 'yellowFlowers', height: 0.38, width: 0.5 },
      pink: { cell: 'pinkFlowers', height: 0.34, width: 0.5 },
      reeds: { cell: 'reeds', height: 1.15, width: 0.8 },
      fern: { geometry: g(fernClump(3, low ? 5 : ctx.render.tier === 'medium' ? 6 : 8)), material: 'plant', cap: 700 },
      litter: { geometry: g(litter(5)), material: 'plant', cap: 700 },
      crust: { geometry: g(sastrugi(11, 8, 9)), material: 'snow', cap: 260 },
      chips: { geometry: g(iceBlock(12, 0)), material: 'ice', cap: 300 },
      pebbles: { geometry: g(cobbles(6)), material: 'rock', cap: 600 },
      herb: { cell: 'leaves', height: 0.3, width: 0.62 },
      stone: { geometry: g(boulder('boulderB', 1)), material: 'rock', cap: 500 },
    };
    this.tuftPlanes = low ? 2 : 3;

    const { materials } = ctx.render;
    // Odd base colours keep these private even if the library caches by options.
    this.painted = materials.standard({ color: 0xfffffe, roughness: 0.86 }) as THREE.MeshStandardMaterial;
    this.painted.vertexColors = true;
    this.painted.side = THREE.DoubleSide;
    this.backdrop = materials.standard({ color: 0xfffefe, roughness: 0.97 }) as THREE.MeshStandardMaterial;
    this.relief = dressBackdrop(this.backdrop, low ? 256 : 512, this.peakKeep);
    this.plume = plumeMaterial(this.plumeTime);
    this.glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.glow.color.setRGB(3.4, 1.9, 0.75);
    this.atlas = buildAtlasTexture(low ? 512 : 1024);
    this.atlas.anisotropy = low ? 1 : 4;
    this.plant = dressPlants(materials.foliage(0xfffffe), this.atlas, !low, this.reach);
  }

  /** Tells the plant shader where the levels of detail of this tier meet. */
  setReach(range: Reach): void {
    this.reach.trees.value.set(range.near, range.mid, range.far, range.keep);
    this.reach.melt.value = range.melt;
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
      case 'plant': return this.plant;
      case 'painted': return this.painted;
      case 'glow': return this.glow;
      case 'flag': return materials.cloth(0xffffff);
    }
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    this.atlas.dispose();
    this.painted.dispose();
    this.glow.dispose();
    for (const material of this.paintedShadow) material.dispose();
    this.backdrop.dispose();
    this.relief.dispose();
    this.plume.dispose();
  }
}

/**
 * Notes on every vertex of a tree over which distances its level is drawn:
 * (start in near ranges, start in mid ranges, end in near ranges, end in mid ranges).
 */
function addSpans(model: Model): void {
  model.levels.forEach((level, l) => {
    const span = l === 0 ? [0, 0, model.reach[0], 0] : [model.reach[0], 0, 0, model.reach[1]];
    for (const { geometry } of level.parts) {
      const n = geometry.attributes.position.count;
      const data = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) data.set(span, i * 4);
      geometry.setAttribute('aSpan', new THREE.BufferAttribute(data, 4));
    }
  });
}

/**
 * Gives the shared foliage material our atlas, cut-out edges, and trees that
 * change level by themselves: from the distance to the viewer each level works
 * out how much of a screen-door pattern it keeps. Two levels of one tree use the
 * same pattern, so together they always cover it once. `vFade`: 0 is solid;
 * 0..1 is leaving; 1..2 is arriving. Far trees (`aCard`, see forest.ts) are
 * turned to the viewer here. Meshes without these attributes read (0, 0, 0, 1).
 */
function dressPlants(material: THREE.Material, atlas: THREE.Texture, smooth: boolean, reach: { trees: THREE.IUniform; melt: THREE.IUniform }): THREE.Material {
  const m = material as THREE.MeshStandardMaterial;
  m.map = atlas;
  m.alphaTest = ALPHA_TEST;
  m.alphaToCoverage = smooth;
  m.needsUpdate = true;
  // The library may be rebuilt around the same shared material: the newest reach counts.
  m.userData.reach = reach;
  if (m.userData.melts) return m;
  m.userData.melts = true;
  const compile = m.onBeforeCompile;
  const key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    const { trees, melt } = m.userData.reach as typeof reach;
    shader.uniforms.uTrees = trees;
    shader.uniforms.uMelt = melt;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `attribute vec4 aSpan;
attribute vec4 aCard;
attribute vec4 aCell;
uniform vec4 uTrees;
uniform float uMelt;
varying float vFade;
void main() {
	vFade = 0.0;
	bool skCard = aCard.w < 0.0;
	bool skGone = false;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	if ( skCard || aSpan.x + aSpan.y + aSpan.z > 0.0 ) {
		vec3 root = position;
		#ifdef USE_INSTANCING
			root = instanceMatrix[ 3 ].xyz;
		#endif
		vec3 toEye = cameraPosition - root;
		float d = length( toEye );
		float from = dot( aSpan.xy, uTrees.xy );
		float to = skCard ? - aCard.w * uTrees.z : dot( aSpan.zw, uTrees.xy );
		float arrived = from > 0.0 ? clamp( ( d / from - 1.0 + uMelt ) / uMelt, 0.0, 1.0 ) : 1.0;
		float left = clamp( ( d / to - 1.0 + uMelt ) / uMelt, 0.0, 1.0 );
		skGone = arrived <= 0.0 || left >= 1.0 || ( skCard && aCard.z >= uTrees.w );
		vFade = arrived < 1.0 ? 1.0 + max( 0.01, arrived ) : left;
		if ( skCard ) {
			vec2 to2 = normalize( toEye.xz );
			vec3 right = vec3( to2.y, 0.0, - to2.x );
			// At the end of the range trees sink into the hillside instead of blinking out.
			float size = 1.0 - 0.7 * ( vFade > 1.0 ? 0.0 : left );
			if ( vFade <= 1.0 ) vFade = 0.0;
			transformed = root + ( right * aCard.x + vec3( 0.0, aCard.y, 0.0 ) ) * size;
			objectNormal = normalize( right * normal.x + vec3( to2.x * normal.z, normal.y, to2.y * normal.z ) );
		}
	}
	vec3 skStill = transformed;`)
      // Tufts bring their picture with them: corner and size of its place in the atlas.
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tif ( aCell.z > 0.0 ) vMapUv = aCell.xy + vMapUv * aCell.zw;')
      // Pictures of trees do not sway: at this distance it would only shimmer.
      .replace('#include <morphnormal_vertex>', '#include <morphnormal_vertex>\n\tif ( skCard ) transformed = skStill;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\t// The grain of the leaves is laid on from above: leaning it keeps upright cards from drawing it out into streaks.\n\tvObjPos.xz += vObjPos.y * vec2( 0.62, 0.41 );\n\tif ( skGone ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `varying float vFade;
void main() {
	if ( vFade > 0.001 ) {
		float grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		if ( vFade <= 1.0 ? grain < vFade : grain >= vFade - 1.0 ) discard;
	}`);
  };
  m.customProgramCacheKey = () => `${key()}:trees`;
  return m;
}

/** 38 x 34 cm cloth hanging from its top edge; v = 1 on the line. */
function buildFlag(across: number, down: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(0.38, 0.34, across, down);
  geometry.translate(0, -0.17, 0);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const low = -p.getY(i) / 0.34;
    p.setZ(i, 0.05 * Math.sin(p.getX(i) * 9 + p.getY(i) * 7) * low);
    // Weathered hems are never straight.
    if (low > 0.9) p.setY(i, p.getY(i) + 0.03 * Math.sin(p.getX(i) * 31 + 1));
  }
  geometry.computeVertexNormals();
  return geometry;
}
