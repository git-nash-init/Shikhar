/**
 * Water surfaces and the planar reflection that feeds them.
 *
 * Depth below the surface is baked per vertex from the world's ground height,
 * which gives depth tint and shore foam on every tier without reading the
 * depth buffer. The mirror pass renders at most once per frame, for the
 * nearest water that was visible in the previous frame.
 */
import * as THREE from 'three';
import { detailIndex } from './detailTextures';
import type { MaterialSystem, SurfaceProgram } from './materials';
import { G, globals, isLite } from './shared';

const WATER: SurfaceProgram = {
  key: 'water',
  glossy: true,
  vertexPars: /* glsl */ `
attribute vec4 waterInfo;
varying vec4 vWaterInfo;
varying vec4 vMirror;
uniform mat4 uMirrorMatrix;
  `,
  vertexMain: /* glsl */ `
	vec4 skWaterWorld = modelMatrix * vec4( transformed, 1.0 );
	vWaterInfo = waterInfo;
	vMirror = uMirrorMatrix * skWaterWorld;
	vObjPos = skWaterWorld.xyz;
  `,
  fragmentPars: /* glsl */ `
varying vec4 vWaterInfo;
varying vec4 vMirror;
uniform sampler2D tMirror;
// level of the mirrored plane, strength
uniform vec4 uMirror;
  `,
  surface: /* glsl */ `
	float depth = max( vWaterInfo.x, 0.0 );
	vec2 flow = vWaterInfo.yz;
	float river = vWaterInfo.w;
	vec2 p = vObjPos.xz;
	float time = skTime;
	// Two layers slide over each other; on a river both are carried along.
	vec4 w1 = skTex( ${detailIndex('water')}.0, p * mix( 0.085, 0.14, river ) - flow * time * 0.11 + vec2( 0.013, 0.021 ) * time );
	vec4 w2 = skTex( ${detailIndex('water')}.0, p.yx * mix( 0.21, 0.37, river ) - flow.yx * time * 0.42 - vec2( 0.031, 0.017 ) * time );
	float wind = uSk[4].w;
	float dist = vViewPosition.z;
	float ripple = mix( 0.16 + wind * 0.2, 0.36, river ) / ( 1.0 + dist * 0.032 );
	vec2 slope = ( skSlope( w1 ) + skSlope( w2 ) * 0.75 ) * ripple;
	skGrad = vec3( slope.x, 0.0, slope.y );
	#ifdef SK_LITE
		skTilt = slope;
	#endif

	// Glacial water: clear at the edge, milky turquoise, then deep teal.
	vec3 shallow = vec3( 0.12, 0.24, 0.21 );
	vec3 deep = vec3( 0.012, 0.075, 0.085 );
	float murk = 1.0 - exp( - depth * 0.95 );
	diffuseColor.rgb = mix( shallow, deep, murk );
	float alpha = mix( 0.25, 0.95, 1.0 - exp( - depth * 1.7 ) );

	// Lace of foam at the shore and on the crests of fast water.
	float lace = w1.b * 0.6 + w2.b * 0.6;
	float shore = 1.0 - smoothstep( 0.02, mix( 0.3, 0.42, river ), depth + sin( time * 1.1 + p.x * 0.7 + p.y * 0.5 ) * 0.035 );
	float crest = river * smoothstep( 0.62, 0.86, w1.a * 0.55 + w2.a * 0.55 ) * 0.7 * smoothstep( 0.4, 2.0, length( flow ) );
	float foam = smoothstep( 0.55, 1.05, lace * ( 0.5 + shore * 0.6 ) + shore * 0.12 ) * smoothstep( 0.0, 0.5, shore ) + crest * smoothstep( 0.45, 0.9, lace );
	foam = clamp( foam, 0.0, 1.0 ) * skNoiseAmt;
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78, 0.84, 0.86 ), foam * 0.85 );
	diffuseColor.a = max( alpha, foam * 0.9 ) * smoothstep( 0.0, 0.05, depth + foam * 0.05 );
	// Smooth water, blurred by unresolved ripples in the distance.
	skRough = mix( 0.045 + clamp( dist * 0.0009, 0.0, 0.16 ), 0.6, foam );
	skSnow = foam;
  `,
  indirect: /* glsl */ `
	{
		float fresnel = 0.02 + 0.98 * pow( 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 ), 5.0 );
		#ifndef SK_LITE
		float onPlane = 1.0 - smoothstep( 0.25, 1.2, abs( vObjPos.y - uMirror.x ) );
		float amount = uMirror.y * onPlane * step( 0.0, vMirror.w );
		if ( amount > 0.0 ) {
			vec2 mirrorUv = vMirror.xy / max( vMirror.w, 1e-3 );
			vec2 bend = skGrad.xz * skNormalAmt * ( 0.11 + 0.5 / ( 3.0 + vViewPosition.z ) );
			mirrorUv += vec2( bend.x, abs( bend.y ) + bend.y * 0.4 );
			vec2 inside = smoothstep( vec2( 0.0 ), vec2( 0.03 ), mirrorUv ) * smoothstep( vec2( 0.0 ), vec2( 0.03 ), 1.0 - mirrorUv );
			vec3 mirror = texture2D( tMirror, clamp( mirrorUv, 0.002, 0.998 ) ).rgb;
			radiance = mix( radiance, mirror, amount * inside.x * inside.y );
		}
		#endif
		// Reflections and highlights must not fade with the transparency of the water body.
		diffuseColor.a = max( diffuseColor.a, fresnel );
	}
  `,
  final: /* glsl */ `
	// Sun glitter is far brighter than the water: keep it opaque.
	diffuseColor.a = clamp( max( diffuseColor.a, dot( reflectedLight.directSpecular, vec3( 0.3 ) ) ), 0.0, 1.0 );
  `,
};

/** Splits long edges so per-vertex depth can follow the shore. Returns the input when it is fine enough. */
export function refineWaterGeometry(source: THREE.BufferGeometry, maxEdge: number, maxTriangles: number): THREE.BufferGeometry {
  const position = source.getAttribute('position');
  let points: number[] = [];
  for (let i = 0; i < position.count; i++) points.push(position.getX(i), position.getY(i), position.getZ(i));
  let index: number[] = [];
  if (source.index) for (let i = 0; i < source.index.count; i++) index.push(source.index.getX(i));
  else for (let i = 0; i < position.count; i++) index.push(i);
  let changed = false;
  for (let pass = 0; pass < 7; pass++) {
    if ((index.length / 3) * 4 > maxTriangles) break;
    let longest = 0;
    for (let i = 0; i < index.length; i += 3) {
      for (let e = 0; e < 3; e++) {
        const a = index[i + e] * 3;
        const b = index[i + ((e + 1) % 3)] * 3;
        longest = Math.max(longest, Math.hypot(points[a] - points[b], points[a + 2] - points[b + 2]));
      }
    }
    if (longest <= maxEdge) break;
    changed = true;
    const midpoints = new Map<number, number>();
    const count = points.length / 3;
    const middle = (a: number, b: number) => {
      const key = Math.min(a, b) * count + Math.max(a, b);
      let m = midpoints.get(key);
      if (m === undefined) {
        m = points.length / 3;
        for (let c = 0; c < 3; c++) points.push((points[a * 3 + c] + points[b * 3 + c]) / 2);
        midpoints.set(key, m);
      }
      return m;
    };
    const next: number[] = [];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
      const ab = middle(a, b);
      const bc = middle(b, c);
      const ca = middle(c, a);
      next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    index = next;
  }
  if (!changed) return source;
  const refined = new THREE.BufferGeometry();
  refined.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  refined.setIndex(index);
  points = [];
  return refined;
}

export interface WaterOptions {
  geometry: THREE.BufferGeometry;
  level: number;
  flow?: { x: number; z: number };
  kind?: 'river' | 'lake';
}

interface WaterRecord {
  level: number;
  sphere: THREE.Sphere;
}

export class WaterSystem {
  private readonly material: THREE.MeshStandardMaterial;
  private readonly mirrorTexture: THREE.IUniform<THREE.Texture | null> = { value: null };
  private readonly mirrorMatrix: THREE.IUniform<THREE.Matrix4> = { value: new THREE.Matrix4() };
  private readonly mirror: THREE.IUniform<THREE.Vector4> = { value: new THREE.Vector4() };
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly camera = new THREE.PerspectiveCamera();

  // Nearest visible water, collected while the main pass draws.
  private candidate: WaterRecord | null = null;
  private candidateDistance = Infinity;
  private strength = 0;
  private collecting = false;
  private readonly hidden: THREE.Object3D[] = [];

  private readonly plane = new THREE.Plane();
  private readonly clip = new THREE.Vector4();
  private readonly corner = new THREE.Vector4();
  private readonly center = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();

  constructor(
    materials: MaterialSystem,
    private readonly groundAt: (x: number, z: number) => number,
  ) {
    WATER.uniforms = { tMirror: this.mirrorTexture, uMirrorMatrix: this.mirrorMatrix, uMirror: this.mirror };
    this.material = materials.extend(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, transparent: true, depthWrite: false }), {
      ...WATER,
    });
    this.material.name = 'render.water';
  }

  create(options: WaterOptions): THREE.Mesh {
    const geometry = refineWaterGeometry(options.geometry, 1.8, 6500);
    const river = options.kind !== 'lake';
    const flowX = options.flow?.x ?? 0;
    const flowZ = options.flow?.z ?? (river ? -1.4 : 0);
    const position = geometry.getAttribute('position');
    const info = new Float32Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      const ground = this.groundAt(position.getX(i), position.getZ(i));
      info[i * 4] = Number.isFinite(ground) ? y - ground : 1;
      info[i * 4 + 1] = flowX;
      info[i * 4 + 2] = flowZ;
      info[i * 4 + 3] = river ? 1 : 0;
    }
    geometry.setAttribute('waterInfo', new THREE.BufferAttribute(info, 4));
    const normals = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) normals[i * 3 + 1] = 1;
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    // Winding may point down after a rotation; the shader needs front faces up.
    fixWinding(geometry);
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.name = 'water';
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.userData.isWater = true;
    const record: WaterRecord = { level: options.level, sphere: geometry.boundingSphere!.clone() };
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      // The low tier spends water's fetches on its ripples, not on shadows that hardly show on it.
      mesh.receiveShadow = !isLite();
      if (!this.collecting) return;
      this.eye.setFromMatrixPosition(camera.matrixWorld);
      const distance = Math.max(0, record.sphere.center.distanceTo(this.eye) - record.sphere.radius);
      if (distance < this.candidateDistance) {
        this.candidateDistance = distance;
        this.candidate = record;
      }
    };
    return mesh;
  }

  /** Call right before the main pass; visible waters report themselves. */
  beginCollect(): void {
    this.candidate = null;
    this.candidateDistance = Infinity;
    this.collecting = true;
  }

  endCollect(): void {
    this.collecting = false;
  }

  /** True when the last main pass saw water close enough to deserve a mirror. */
  get wantsMirror(): boolean {
    return this.candidate !== null && this.candidateDistance < 90;
  }

  disableMirror(): void {
    this.strength = 0;
    this.mirror.value.y = 0;
  }

  /** Renders the mirrored scene. `skip` lists objects that must not appear (particles). */
  renderMirror(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    far: number,
    type: THREE.TextureDataType,
    dt: number,
    skip: readonly THREE.Object3D[],
  ): void {
    const water = this.candidate;
    if (!water) return;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    if (this.eye.y <= water.level + 0.05) {
      this.disableMirror();
      return;
    }
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(width, height, { type, depthBuffer: true });
      this.target.texture.name = 'render.mirror';
      this.mirrorTexture.value = this.target.texture;
    } else if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height);

    const mirrorCamera = this.camera;
    mirrorCamera.near = camera.near;
    mirrorCamera.far = far;
    mirrorCamera.fov = camera.fov;
    mirrorCamera.aspect = camera.aspect;
    mirrorCamera.updateProjectionMatrix();
    // Reflect the camera's basis through the plane; flipping its right axis keeps the winding.
    const e = camera.matrixWorld.elements;
    const m = mirrorCamera.matrixWorld;
    m.set(-e[0], e[4], e[8], e[12], e[1], -e[5], -e[9], 2 * water.level - e[13], -e[2], e[6], e[10], e[14], 0, 0, 0, 1);
    mirrorCamera.matrixAutoUpdate = false;
    mirrorCamera.matrixWorldAutoUpdate = false;
    mirrorCamera.matrixWorldInverse.copy(m).invert();

    // Oblique near plane: nothing below the surface may show up in the mirror.
    this.plane.normal.set(0, 1, 0);
    this.plane.constant = -(water.level - 0.03);
    this.plane.applyMatrix4(mirrorCamera.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const projection = mirrorCamera.projectionMatrix.elements;
    this.corner.set(
      (Math.sign(this.clip.x) + projection[8]) / projection[0],
      (Math.sign(this.clip.y) + projection[9]) / projection[5],
      -1,
      (1 + projection[10]) / projection[14],
    );
    this.clip.multiplyScalar(2 / this.clip.dot(this.corner));
    projection[2] = this.clip.x;
    projection[6] = this.clip.y;
    projection[10] = this.clip.z + 1;
    projection[14] = this.clip.w;
    mirrorCamera.projectionMatrixInverse.copy(mirrorCamera.projectionMatrix).invert();

    // Texture lookup: world -> mirrored clip space -> 0..1. X is flipped back to match the basis.
    this.mirrorMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(mirrorCamera.projectionMatrix)
      .multiply(mirrorCamera.matrixWorldInverse);

    this.hidden.length = 0;
    for (const object of skip) {
      if (object.visible) {
        object.visible = false;
        this.hidden.push(object);
      }
    }
    this.material.visible = false;
    const shadowUpdate = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, mirrorCamera);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = shadowUpdate;
    this.material.visible = true;
    for (const object of this.hidden) object.visible = true;

    // Fade in, so water entering the view does not pop.
    this.strength = dt === 0 && this.strength === 0 ? 1 : Math.min(1, this.strength + Math.max(dt, 0.016) * 4);
    this.mirror.value.set(water.level, this.strength * globals[G.fog + 2], 0, 0);
  }

  releaseTarget(): void {
    this.target?.dispose();
    this.target = null;
    this.mirrorTexture.value = null;
    this.disableMirror();
  }

  dispose(): void {
    this.releaseTarget();
  }
}

function fixWinding(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const a = index ? index.getX(0) : 0;
  const b = index ? index.getX(1) : 1;
  const c = index ? index.getX(2) : 2;
  if (position.count < 3) return;
  const y =
    (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a)) -
    (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
  if (y >= 0) return;
  if (index) {
    for (let i = 0; i + 2 < index.count; i += 3) {
      const swap = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, swap);
    }
  } else {
    const flipped: number[] = [];
    for (let i = 0; i + 2 < position.count; i += 3) flipped.push(i, i + 2, i + 1);
    geometry.setIndex(flipped);
  }
}
