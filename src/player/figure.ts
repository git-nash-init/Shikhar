/** Shared plumbing for skinned figures: materials, detail levels, skeleton set-up. */
import * as THREE from 'three';
import { Noise2D } from '../core/noise';
import type { GameContext } from '../core/types';
import type { Vec } from './meshBuilder';

/** How finely a figure is modelled, per tier: the hero is closest to the camera. */
export function detailFor(ctx: GameContext, hero: boolean): number {
  const tier = ctx.render.tier;
  if (hero) return tier === 'high' ? 0.92 : tier === 'medium' ? 0.72 : 0.52;
  return tier === 'high' ? 0.56 : tier === 'medium' ? 0.48 : 0.34;
}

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
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFigure = figure;');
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
  object.add(mesh);
  return { object, inner, bones, mesh };
}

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
