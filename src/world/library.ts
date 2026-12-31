/**
 * Models and private materials for the scenery. Built once and kept for the
 * life of the page: they do not depend on the seed, so rebuilding them per run
 * would be waste. Every surface comes from `ctx.render.materials`.
 */
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import { dressBackdrop, plumeMaterial } from './backdrop';
import type { PropKind } from './layout';
import { ALPHA_TEST, buildAtlasTexture } from './models/atlas';
import { MeshBuilder, WOOD_GAIN } from './models/builder';
import { DEODAR, SPRUCE, birch, coniferCrown, coniferMid, coniferTrunk, crossed, fallenLog, fernClump, juniper, litter, rhododendron, snag, stump, tuft, type ConiferShape } from './models/plants';
import { boulder, cairn, cobbles, crevasse, iceBlock, icicles, sastrugi, scree, serac, snowCap, snowDrift, type BOULDERS } from './models/stones';
import { chorten, type KitMaterial } from './models/structures';

export type Material = KitMaterial | 'plant' | 'flagBlue' | 'flagWhite' | 'flagRed' | 'flagGreen' | 'flagYellow';

export interface Part { geometry: THREE.BufferGeometry; material: Material; cast: boolean }
export interface Level { parts: Part[]; cap: number }
export interface Model {
  levels: Level[];
  /** Where each level ends, as a multiple of the tier's ranges (trees) or of its prop range. */
  reach: readonly number[];
  /** Trees use the near / mid / far ranges and melt from one level into the next. */
  tree: boolean;
  tinted: boolean;
}

/** What grows and lies on the ground around the hero. */
export const COVER_KINDS = ['grass', 'seedGrass', 'tussock', 'fern', 'blue', 'yellow', 'pink', 'reeds', 'litter', 'pebbles', 'crust', 'chips'] as const;
export type CoverKind = (typeof COVER_KINDS)[number];

const FLAG_TINTS: Record<string, number> = {
  flagBlue: 0x2b5aa6, flagWhite: 0xe6e1d3, flagRed: 0xb5332a, flagGreen: 0x2f7f4a, flagYellow: 0xd9a531,
};

export class SceneryLibrary {
  readonly models: Record<PropKind, Model>;
  readonly cover: Record<CoverKind, { geometry: THREE.BufferGeometry; material: Material; cap: number }>;
  readonly painted: THREE.MeshStandardMaterial;
  readonly glow: THREE.MeshBasicMaterial;
  readonly plant: THREE.Material;
  readonly backdrop: THREE.MeshStandardMaterial;
  readonly plume: THREE.Material;
  readonly plumeTime = { value: 0 };
  private geometries: THREE.BufferGeometry[] = [];
  private atlas: THREE.DataTexture;

  constructor(private ctx: GameContext) {
    const g = (mb: MeshBuilder) => {
      const geometry = mb.build();
      this.geometries.push(geometry);
      return geometry;
    };
    const part = (mb: MeshBuilder, material: Material, cast = true): Part => ({ geometry: g(mb), material, cast });
    /** The same thing in up to three finenesses. */
    const prop = (reach: readonly number[], levels: Part[][], tinted = false, caps: readonly number[] = [160, 420, 900]): Model => ({
      levels: levels.map((parts, i) => ({ parts, cap: levels.length === 1 ? 700 : caps[i] })), reach, tree: false, tinted,
    });
    const conifer = (shape: ConiferShape, seed: number, near: number, mid: number): Model => ({
      levels: [
        { parts: [part(coniferCrown(shape, seed, near, 2, shape.tiered ? 0.5 : 0.85, 1.12), 'plant'), part(coniferTrunk(shape, seed), 'bark')], cap: 90 },
        { parts: [part(coniferMid(shape, seed, mid), 'plant')], cap: 420 },
        { parts: [part(crossed(shape.far, shape.height * 1.02, shape.reach * 2.15), 'plant', false)], cap: 5200 },
      ],
      reach: [1, 1, 1], tree: true, tinted: true,
    });
    const rock = (kind: keyof typeof BOULDERS, reach: readonly number[], snowy: boolean): Model => prop(
      reach,
      [5, 2, 1].map((detail, i) => (snowy ? [part(boulder(kind, detail), 'rock', i < 2), part(snowCap(kind, detail), 'snow', false)] : [part(boulder(kind, detail), 'rock', i < 2)])),
      true,
    );
    const flagGeometry = buildFlag();
    this.geometries.push(flagGeometry);
    const flag = (kind: Material): Model => prop([2.6], [[{ geometry: flagGeometry, material: kind, cast: false }]]);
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
          { parts: [part(crossed('birchFar', 7.4, 6.6), 'plant', false)], cap: 1400 },
        ],
        reach: [0.9, 0.8, 0.85], tree: true, tinted: true,
      },
      juniper: {
        levels: [{ parts: [part(juniper(3, 26), 'plant')], cap: 60 }, { parts: [part(juniper(3, 9), 'plant', false)], cap: 700 }],
        reach: [0.7, 1.9], tree: true, tinted: true,
      },
      rhododendron: {
        levels: [{ parts: [part(rhododendron(5, 74, 0.62), 'plant')], cap: 60 }, { parts: [part(rhododendron(5, 16, 1.2), 'plant')], cap: 420 }],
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
      scree: prop([0.4, 2.6], [[part(scree(8, 34, 0), 'rock', false)], [part(scree(8, 9, 0), 'rock', false)]], true),
      log: prop([0.7, 3], [[part(fallenLog(4, 12), 'bark')], [part(fallenLog(4, 6), 'bark', false)]]),
      stump: prop([2], [[part(stump(6), 'bark')]]),
      cairn: prop([0.6, 3.6], [[part(cairn(2, 3), 'rock')], [part(cairn(2, 1), 'rock')]]),
      chorten: prop([6], [[part(chortenModel, 'painted')]]),
      pole: prop([4], [[part(pole, 'wood')]]),
      rope: prop([2.6], [[part(rope, 'painted', false)]]),
      flagBlue: flag('flagBlue'), flagWhite: flag('flagWhite'), flagRed: flag('flagRed'), flagGreen: flag('flagGreen'), flagYellow: flag('flagYellow'),
      serac: prop([1.1, 7], [[part(ice.ice, 'ice'), part(ice.snow, 'snow', false)], [part(iceFar.ice, 'ice'), part(iceFar.snow, 'snow', false)]]),
      iceBlock: prop([0.5, 4], [[part(iceBlock(12, 4), 'ice')], [part(iceBlock(12, 1), 'ice', false)]]),
      icicles: prop([1.4], [[part(icicles(3), 'ice', false)]]),
      crevasse: prop([4], [[part(slot.ice, 'painted', false), part(slot.snow, 'snow', false)]]),
      drift: prop([2.4], [[part(snowDrift(9), 'snow', false)]]),
      sastrugi: prop([1.5], [[part(sastrugi(4), 'snow', false)]]),
    };

    const low = ctx.render.tier === 'low';
    const planes = low ? 2 : 3;
    this.cover = {
      grass: { geometry: g(tuft('grass', 0.42, 0.95, planes)), material: 'plant', cap: 5200 },
      seedGrass: { geometry: g(tuft('seedGrass', 0.62, 1, 2)), material: 'plant', cap: 1400 },
      tussock: { geometry: g(tuft('tussock', 0.55, 0.85, planes)), material: 'plant', cap: 900 },
      fern: { geometry: g(fernClump(3, low ? 5 : 8)), material: 'plant', cap: 700 },
      blue: { geometry: g(tuft('blueFlowers', 0.36, 0.5, 2)), material: 'plant', cap: 500 },
      yellow: { geometry: g(tuft('yellowFlowers', 0.38, 0.5, 2)), material: 'plant', cap: 500 },
      pink: { geometry: g(tuft('pinkFlowers', 0.34, 0.5, 2)), material: 'plant', cap: 500 },
      reeds: { geometry: g(tuft('reeds', 1.15, 0.8, 3)), material: 'plant', cap: 500 },
      litter: { geometry: g(litter(5)), material: 'plant', cap: 700 },
      crust: { geometry: g(sastrugi(11, 8, 9)), material: 'snow', cap: 260 },
      chips: { geometry: g(iceBlock(12, 0)), material: 'ice', cap: 300 },
      pebbles: { geometry: g(cobbles(6)), material: 'rock', cap: 600 },
    };

    const { materials } = ctx.render;
    // Odd base colours keep these private even if the library caches by options.
    this.painted = materials.standard({ color: 0xfffffe, roughness: 0.86 }) as THREE.MeshStandardMaterial;
    this.painted.vertexColors = true;
    this.painted.side = THREE.DoubleSide;
    this.backdrop = materials.standard({ color: 0xfffefe, roughness: 0.97 }) as THREE.MeshStandardMaterial;
    dressBackdrop(this.backdrop);
    this.plume = plumeMaterial(this.plumeTime);
    this.glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.glow.color.setRGB(3.4, 1.9, 0.75);
    this.atlas = buildAtlasTexture(low ? 512 : 1024);
    this.atlas.anisotropy = low ? 1 : 4;
    this.plant = dressPlants(materials.foliage(0xfffffe), this.atlas, !low);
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
      default: return materials.cloth(FLAG_TINTS[name]);
    }
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    this.atlas.dispose();
    this.painted.dispose();
    this.glow.dispose();
    this.backdrop.dispose();
    this.plume.dispose();
  }
}

/**
 * Gives the shared foliage material our atlas, cut-out edges and a screen-door
 * fade. `aFade`: 0 is solid; 0..1 is leaving; 1..2 is arriving. The two levels
 * of one tree use the same pattern, so together they always cover it once.
 */
function dressPlants(material: THREE.Material, atlas: THREE.Texture, smooth: boolean): THREE.Material {
  const m = material as THREE.MeshStandardMaterial;
  m.map = atlas;
  m.alphaTest = ALPHA_TEST;
  m.alphaToCoverage = smooth;
  m.needsUpdate = true;
  if (m.userData.melts) return m;
  m.userData.melts = true;
  const compile = m.onBeforeCompile;
  const key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute float aFade;\nvarying float vFade;\nvoid main() {\n\tvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `varying float vFade;
void main() {
	if ( vFade > 0.001 ) {
		float grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		if ( vFade <= 1.0 ? grain < vFade : grain >= vFade - 1.0 ) discard;
	}`);
  };
  m.customProgramCacheKey = () => `${key()}:melt`;
  return m;
}

/** 38 x 34 cm cloth hanging from its top edge; v = 1 on the line. */
function buildFlag(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(0.38, 0.34, 3, 4);
  geometry.translate(0, -0.17, 0);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const down = -p.getY(i) / 0.34;
    p.setZ(i, 0.05 * Math.sin(p.getX(i) * 9 + p.getY(i) * 7) * down);
    // Weathered hems are never straight.
    if (down > 0.9) p.setY(i, p.getY(i) + 0.03 * Math.sin(p.getX(i) * 31 + 1));
  }
  geometry.computeVertexNormals();
  return geometry;
}
