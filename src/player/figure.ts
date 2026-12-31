/** Shared plumbing for skinned figures: materials, detail levels, skeleton set-up. */
import * as THREE from 'three';
import { Noise2D } from '../core/noise';
import type { GameContext, QualityTier } from '../core/types';
import type { Fit, Vec } from './meshBuilder';

/** How finely a figure is modelled, and what it may cost. */
export interface Grade {
  /** Scales segment counts and leaves small parts out below 0.5; also picks how finely the face is cut. */
  detail: number;
  fit: Fit;
}

/** `hero` is seen from behind on the trail; `close` fills the screen at camp; the rest is company. */
export type Role = 'hero' | 'close' | 'company' | 'dog';

const grade = (detail: number, triangles: number, shadow: number, influences: number): Grade => ({ detail, fit: { triangles, shadow, influences } });

/** The axe adds about 200 to the hero. */
export const GRADES: Record<QualityTier, Record<Role, Grade>> = {
  low: { hero: grade(0.52, 9600, 900, 2), close: grade(0.52, 9500, 700, 2), company: grade(0.34, 5000, 600, 2), dog: grade(0.5, 4000, 500, 2) },
  medium: { hero: grade(0.72, 14000, 1400, 4), close: grade(0.72, 14000, 1400, 4), company: grade(0.34, 5000, 800, 3), dog: grade(0.5, 4000, 700, 3) },
  high: { hero: grade(0.92, 23000, 5000, 4), close: grade(0.92, 23000, 5000, 4), company: grade(0.56, 14000, 2500, 4), dog: grade(0.7, 8000, 2000, 4) },
};

export const gradeFor = (ctx: GameContext, role: Role): Grade => GRADES[ctx.render.tier][role];

/** Tiling bump texture of soft cloth folds and weave, as a tangent-space normal map. */
function makeClothNormals(): THREE.DataTexture {
  const n = 128;
  const noise = new Noise2D(911);
  const h = new Float32Array(n * n);
  const sample = (x: number, y: number) => 0.7 * (1 - Math.abs(noise.fbm(x * 3.2, y * 2.2, 3))) + 0.3 * noise.fbm(x * 9 + 40, y * 9, 2);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n;
      const a = sample(u, v) * (1 - u) + sample(u - 1, v) * u;
      const b = sample(u, v - 1) * (1 - u) + sample(u - 1, v - 1) * u;
      h[y * n + x] = a * (1 - v) + b * v + 0.012 * Math.sin(x * Math.PI * 0.5) * Math.sin(y * Math.PI * 0.5);
    }
  }
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + n - 1) % n)] - h[y * n + ((x + 1) % n)];
      const dy = h[((y + n - 1) % n) * n + x] - h[((y + 1) % n) * n + x];
      const nx = dx * 5, ny = dy * 5;
      const l = Math.hypot(nx, ny, 1);
      const o = (y * n + x) * 4;
      data[o] = 127.5 + (127.5 * nx) / l;
      data[o + 1] = 127.5 + (127.5 * ny) / l;
      data[o + 2] = 127.5 + 127.5 / l;
      data[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Teaches a standard material the three numbers every figure vertex carries:
 * roughness, how much light passes through (skin), and own light (the spark in an
 * eye). Skin lets light creep round the edge of a shadow, red first; everything
 * gets a faint cool rim so a figure stays readable against night and blizzard.
 */
function teachFigures(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 figure;\nvarying vec3 vFigure;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFigure = figure;')
      // Four texture reads per bone: do not fetch the ones with no say.
      .replace('#include <skinbase_vertex>', THREE.ShaderChunk.skinbase_vertex.replace(/mat4 (boneMat[ZW]) = getBoneMatrix\( skinIndex\.([zw]) \);/g, 'mat4 $1 = mat4( 0.0 );\n\tif ( skinWeight.$2 > 0.0 ) $1 = getBoneMatrix( skinIndex.$2 );'));
    const lights = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
      `reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
	if ( vFigure.y > 0.0 ) {
		vec3 bleed = vec3( 0.34, 0.12, 0.07 ) * vFigure.y;
		float facing = dot( geometryNormal, directLight.direction );
		vec3 soft = clamp( ( facing + bleed ) / ( ( 1.0 + bleed ) * ( 1.0 + bleed ) ), 0.0, 1.0 );
		reflectedLight.directDiffuse += max( soft - vec3( dotNL ), 0.0 ) * directLight.color * diffuseBRDF;
	}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFigure;')
      .replace('#include <lights_physical_pars_fragment>', lights)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFigure.x;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
	float edge = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
	float upward = 0.5 + 0.5 * ( vec4( geometryNormal, 0.0 ) * viewMatrix ).y;
	reflectedLight.indirectDiffuse *= 1.0 + 0.7 * edge * edge * edge * upward;
	reflectedLight.indirectDiffuse += material.diffuseColor * vec3( 0.016, 0.017, 0.02 ) + vec3( 0.011, 0.014, 0.02 ) * edge * edge * edge * upward;
	totalEmissiveRadiance += diffuseColor.rgb * vFigure.z * min( vec3( 1.0 ), vec3( 0.25 ) + reflectedLight.indirectDiffuse * 2.0 );`);
  };
  material.customProgramCacheKey = () => 'shikhar-figure';
}

/** The few materials all figures share. Colours and roughness live in the vertices. */
export class FigureMaterials {
  readonly body: THREE.Material;
  readonly metal: THREE.Material;
  readonly glow: THREE.Material;
  private normals: THREE.DataTexture | null = null;

  constructor(private ctx: GameContext) {
    const lib = ctx.render.materials;
    const vertexColored = (material: THREE.Material) => {
      material.vertexColors = true;
      material.needsUpdate = true;
      return material;
    };
    this.body = vertexColored(lib.standard({ color: 0xffffff, roughness: 0.837 }));
    this.metal = vertexColored(lib.standard({ color: 0xffffff, roughness: 0.413, metalness: 0.55 }));
    this.glow = lib.standard({ color: 0xffd9a0, roughness: 0.61, emissive: 0xffa040, emissiveIntensity: 2.6 });
    const body = this.body as THREE.MeshStandardMaterial;
    teachFigures(body);
    if ('normalMap' in body && !body.normalMap && ctx.render.tier !== 'low') {
      this.normals = makeClothNormals();
      body.normalMap = this.normals;
      this.syncLayers();
    }
  }

  /** Follows the realism layer switch without recompiling. */
  syncLayers(): void {
    if (!this.normals) return;
    const on = this.ctx.render.isLayerEnabled('normalMaps');
    (this.body as THREE.MeshStandardMaterial).normalScale.setScalar(on ? 0.35 : 0);
  }

  dispose(): void {
    this.normals?.dispose();
    for (const material of [this.body, this.metal, this.glow]) material.dispose();
  }
}

export interface SkinnedFigure {
  /** What the owner places in the world. */
  object: THREE.Group;
  /** Carries scale and whole-body rotation. */
  inner: THREE.Group;
  bones: THREE.Bone[];
  mesh: THREE.SkinnedMesh;
}

const noop = (): void => {};

export function assembleFigure(name: string, geometry: THREE.BufferGeometry, material: THREE.Material, layout: readonly { parent: number; p: Vec }[], radius: number): SkinnedFigure {
  const object = new THREE.Group();
  object.name = name;
  const inner = new THREE.Group();
  object.add(inner);
  const inverses: THREE.Matrix4[] = [];
  const bones: THREE.Bone[] = [];
  layout.forEach(({ parent, p }) => {
    const bone = new THREE.Bone();
    const q = parent >= 0 ? layout[parent].p : ([0, 0, 0] as Vec);
    // Bones are turned by quaternion only; keeping the Euler angles in step costs more than the turn.
    (bone.quaternion as unknown as { _onChange(done: () => void): void })._onChange(noop);
    bone.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    bones.push(bone);
    (parent >= 0 ? bones[parent] : inner).add(bone);
    inverses.push(new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]));
  });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
  // Fixed generous bounds: recomputing them from the pose every frame is wasteful.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), radius);
  castLightShadow(mesh);
  object.add(mesh);
  return { object, inner, bones, mesh };
}

/** Draws the few triangles made for it into the shadow map, not the whole figure. */
function castLightShadow(mesh: THREE.SkinnedMesh): void {
  const { geometry } = mesh;
  const light = geometry.userData.shadow as { start: number; count: number } | undefined;
  if (!light) return;
  const { start, count } = geometry.drawRange;
  mesh.onBeforeShadow = () => geometry.setDrawRange(light.start, light.count);
  mesh.onAfterShadow = () => geometry.setDrawRange(start, count);
}

/** Triangles of the visible figure. */
export const visibleTriangles = (mesh: THREE.Mesh): number => {
  const { index, drawRange } = mesh.geometry;
  return Math.min(index?.count ?? 0, drawRange.count) / 3;
};

/** Critically tame spring used for flinches, landings and dangling hair. */
export class Spring {
  x = 0;
  v = 0;
  constructor(private stiffness: number, private damping: number) {}
  update(target: number, dt: number): number {
    // Two sub-steps keep it stable at 20 fps.
    const h = dt / 2;
    for (let i = 0; i < 2; i++) {
      this.v += ((target - this.x) * this.stiffness - this.v * this.damping) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset(): void {
    this.x = 0;
    this.v = 0;
  }
}
