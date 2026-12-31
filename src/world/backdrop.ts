/**
 * The far Himalaya: ranges that keep their distance from the viewer, as real
 * eight-thousanders seem to. Three ridgelines stand one behind another, the
 * nearest dark and forested, the last a wall of ice with one great peak on it.
 * One mesh and one draw call, plus the plume of snow the wind tears off the
 * summit. The ring closes behind the viewer and its noise is periodic, so
 * there is no seam to find.
 */
import * as THREE from 'three';
import { Noise2D, clamp, lerp, smoothstep } from '../core/noise';
import { linear } from './shading';

const OUTER = 1090;
/** Rows across the ranges; closer together where a crest has to be sharp. */
const ROWS = 30;

const SNOW = linear(0xe4ebf3);
const SNOW_SHADE = linear(0xa9bdd8);
const GLACIER = linear(0xb9d3e4);
const ROCK = linear(0x565a66);
const ROCK_WARM = linear(0x6d655f);
const FOREST = linear(0x36473a);
const HEATH = linear(0x6b6749);

interface Range { crest: number; width: number; height: number; rough: number; seed: number; snow: number }

export interface Backdrop { mesh: THREE.Mesh; plume: THREE.Mesh }

export function buildBackdrop(seed: number, material: THREE.Material, plumeMaterial: THREE.Material, segments: number, camp: boolean): Backdrop {
  const noise = new Noise2D(seed ^ 0x51ab);
  const k = camp ? 0.78 : 1;
  const ranges: Range[] = [
    { crest: 540, width: 190, height: 105 * k, rough: 0.24, seed: 3, snow: 140 },
    { crest: 730, width: 250, height: 190 * k, rough: 0.34, seed: 17, snow: 60 },
    { crest: 930, width: 400, height: 330 * k, rough: 0.42, seed: 31, snow: -30 },
  ];
  // The great peak stands a little off the line of the trail.
  const summitAt = camp ? 0.2 : (noise.get(4.4, 9.1) > 0 ? 0.24 : -0.26);

  /** Ridged noise around the ring: a circle through 2D noise has no beginning. */
  const height = (t: number, radius: number): number => {
    const sin = Math.sin(t);
    const cos = Math.cos(t);
    const ahead = 0.5 + 0.5 * cos;
    let y = -190;
    for (const range of ranges) {
      // The ridgeline wanders towards and away from us, throwing spurs forward.
      const wander = 60 * noise.fbm(sin * 2.7 + range.seed, cos * 2.7, 3);
      const spur = noise.ridged(sin * 4.5 + range.seed * 2, cos * 4.5 + radius * 0.0032, 2);
      const crest = range.crest + wander;
      const d = (radius - crest) / range.width;
      const front = d < 0;
      const profile = Math.pow(clamp(1 - Math.abs(d) * (front ? 0.78 : 1.3), 0, 1), front ? 1.28 : 0.9);
      const skyline = 0.5 + 0.34 * noise.fbm(sin * 3.3 + range.seed * 5, cos * 3.3, 2) + 0.62 * (noise.ridged(sin * 3.4 + range.seed, cos * 3.4 + 3, 3) - 0.42);
      let top = range.height * clamp(skyline, 0.16, 1.2) * (0.42 + 0.58 * ahead);
      if (range === ranges[2]) {
        const near = Math.atan2(Math.sin(t - summitAt), Math.cos(t - summitAt));
        // A broad massif under a steep pyramid, with a shoulder on one side.
        const w = near + 0.03 * noise.get(near * 14, 3);
        const pyramid = Math.pow(clamp(1 - Math.abs(w) / (w < 0 ? 0.42 : 0.34), 0, 1), 1.12);
        const shoulder = Math.pow(clamp(1 - Math.abs(w + 0.3) / 0.24, 0, 1), 1.2) * 0.62;
        top = Math.max(top, range.height * (0.3 + 1.0 * Math.max(pyramid, shoulder)) * (1 + 0.1 * (noise.ridged(near * 9, 7, 3) - 0.5)));
      }
      const x = sin * radius;
      const z = cos * radius;
      const crag = noise.ridged(x * 0.009 + range.seed, z * 0.009, 2) - 0.5;
      const body = profile * (1 + range.rough * (0.8 * (spur - 0.5) * (1 - profile) + 0.34 * crag * (1 - profile) * profile * 2));
      y = Math.max(y, -190 + (190 + top) * body);
    }
    return y;
  };

  // Angles: fine ahead, where the player looks, coarse behind. The ring starts and ends at the back.
  const angles: number[] = [];
  for (let s = 0; s <= segments; s++) {
    const q = (s / segments) * 2 - 1;
    angles.push(Math.PI * (0.45 * q + 0.55 * q * q * q));
  }
  const radii: number[] = [];
  for (let k = 0; k < ROWS; k++) radii.push(lerp(395, OUTER, k / (ROWS - 1)));

  const position = new Float32Array((segments + 1) * ROWS * 3);
  const normal = new Float32Array(position.length);
  const color = new Float32Array(position.length);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  let summit = new THREE.Vector3(0, -1e9, 0);
  for (let s = 0; s <= segments; s++) {
    // The last column repeats the first exactly.
    const t = s === segments ? angles[0] : angles[s];
    const da = 0.006;
    for (let k = 0; k < ROWS; k++) {
      const radius = radii[k];
      const y = height(t, radius);
      const i = (s * ROWS + k) * 3;
      const sin = Math.sin(t);
      const cos = Math.cos(t);
      p.set(sin * radius, y, cos * radius);
      if (y > summit.y && Math.abs(t - summitAt) < 0.12) summit = p.clone();
      // Slope along the ring and away from us, from the form itself.
      const across = (height(t + da, radius) - height(t - da, radius)) / (2 * da * radius);
      const along = (height(t, radius + 6) - height(t, radius - 6)) / 12;
      n.set(-across * cos - along * sin, 1, across * sin - along * cos).normalize();
      position.set([p.x, p.y, p.z], i);
      normal.set([n.x, n.y, n.z], i);

      const broad = noise.fbm(p.x * 0.012, p.z * 0.012, 2);
      const fine = noise.get(p.x * 0.05, p.z * 0.05 + p.y * 0.03);
      const steep = 1 - n.y;
      const range = radius < (ranges[0].crest + ranges[1].crest) / 2 ? ranges[0] : radius < (ranges[1].crest + ranges[2].crest) / 2 ? ranges[1] : ranges[2];
      const line = range.snow + broad * 60 + fine * 18;
      const snow = smoothstep(line - 22, line + 34, y) * (1 - 0.92 * smoothstep(0.36, 0.62, steep + fine * 0.16 + broad * 0.08));
      const green = (1 - smoothstep(10, 75, y + broad * 40)) * (range === ranges[0] ? 1 : 0.4) * (1 - smoothstep(0.45, 0.7, steep));
      const heath = 1 - smoothstep(60, 130, y + broad * 30);
      for (let c = 0; c < 3; c++) {
        const band = Math.sin(y * 0.16 + p.x * 0.02 + broad * 4) * 0.5 + 0.5;
        let v = lerp(ROCK[c], ROCK_WARM[c], band * 0.8);
        v = lerp(v, HEATH[c], heath * 0.5 * (1 - steep));
        v = lerp(v, FOREST[c], green * 0.85);
        const ice = lerp(SNOW[c], GLACIER[c], smoothstep(0.05, 0.5, -broad) * smoothstep(0.05, 0.3, steep));
        v = lerp(v, lerp(ice, SNOW_SHADE[c], smoothstep(0, 0.6, broad) * 0.3), snow);
        // Hollows between the spurs are darker.
        color[i + c] = v * (0.86 + 0.14 * clamp(1 - broad, 0, 1)) * (1 + fine * 0.08);
      }
    }
  }
  const index: number[] = [];
  for (let s = 0; s < segments; s++) {
    for (let k = 0; k + 1 < ROWS; k++) {
      const a = s * ROWS + k;
      const b = a + ROWS;
      // Split each cell along the diagonal that follows the ridge, not across it.
      const y = (v: number) => position[v * 3 + 1];
      if (Math.abs(y(a) - y(b + 1)) < Math.abs(y(b) - y(a + 1))) index.push(a, a + 1, b + 1, a, b + 1, b);
      else index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'backdrop';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;

  // The plume: a banner of ice crystals streaming from the summit, facing us.
  const banner = new THREE.PlaneGeometry(230, 74, 1, 1);
  banner.translate(108, 14, 0);
  const plume = new THREE.Mesh(banner, plumeMaterial);
  plume.name = 'plume';
  plume.position.copy(summit).multiplyScalar(0.995);
  plume.position.y = summit.y - 6;
  plume.rotation.y = summitAt + Math.PI;
  plume.frustumCulled = false;
  plume.renderOrder = 1;
  mesh.add(plume);
  return { mesh, plume };
}

/**
 * Rock and ice texture for the ranges, added to a plain material: the mesh
 * carries the shape, this carries the ribs, couloirs and snow runnels that
 * give a mountain its size.
 */
export function dressBackdrop(material: THREE.MeshStandardMaterial): void {
  material.vertexColors = true;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPeak;\nvarying vec3 vPeakN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvPeak = position;\n\tvPeakN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vPeak;
varying vec3 vPeakN;
float pHash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.103 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x * 7.13 + p.y ); }
float pNoise( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( pHash( i ), pHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( pHash( i + vec2( 0.0, 1.0 ) ), pHash( i + vec2( 1.0 ) ), f.x ), f.y );
}
float pRidge( vec2 p ) {
	float s = 0.0; float a = 0.55;
	for ( int o = 0; o < 3; o ++ ) { s += a * ( 1.0 - abs( pNoise( p ) * 2.0 - 1.0 ) ); p = p * 2.13 + 7.1; a *= 0.5; }
	return s;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	{
		// Along the ring and up the face; stretched down the fall line like ribs and runnels.
		vec2 face = vec2( atan( vPeak.x, vPeak.z + 0.001 ) * 620.0, vPeak.y );
		face.x += pNoise( face * 0.021 ) * 34.0 + face.y * ( pNoise( face * 0.006 ) - 0.5 ) * 1.6;
		vec2 q = face * vec2( 0.034, 0.021 );
		float r0 = pRidge( q );
		float rx = pRidge( q + vec2( 0.09, 0.0 ) );
		float ry = pRidge( q + vec2( 0.0, 0.09 ) );
		vec3 side = normalize( vec3( vPeak.z, 0.0, -vPeak.x ) );
		vec3 bump = side * ( r0 - rx ) * 2.6 + vec3( 0.0, 1.0, 0.0 ) * ( r0 - ry ) * 1.6;
		normal = normalize( normal + ( viewMatrix * vec4( bump, 0.0 ) ).xyz );
		// Rock shows on the ribs, snow lies in the runnels.
		float lum = dot( diffuseColor.rgb, vec3( 0.333 ) );
		float white = smoothstep( 0.2, 0.52, lum );
		float steep = 1.0 - vPeakN.y;
		float bare = smoothstep( 0.5, 0.74, r0 + steep * 0.55 - 0.2 ) * smoothstep( 0.24, 0.52, steep );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.105, 0.107, 0.122 ) * ( 0.7 + r0 * 0.7 ), white * bare * 0.86 );
		diffuseColor.rgb *= mix( 0.66 + 0.6 * r0, 1.0, white * 0.75 );
	}`);
  };
  material.customProgramCacheKey = () => 'shikhar-backdrop';
}

/** Blowing snow for the plume; `uTime` moves it. */
export function plumeMaterial(time: { value: number }): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 1 });
  material.defines = { USE_UV: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec2 vBlow;\nvoid main() {\n\tvBlow = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uTime;
varying vec2 vBlow;
float bHash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
float bNoise( vec2 p ) {
	vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( bHash( i ), bHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( bHash( i + vec2( 0.0, 1.0 ) ), bHash( i + vec2( 1.0 ) ), f.x ), f.y );
}
void main() {`)
      .replace('#include <opaque_fragment>', `
	float along = vBlow.x;
	vec2 q = vec2( along * 5.0 - uTime * 0.09, vBlow.y * 3.0 );
	float n = bNoise( q ) * 0.6 + bNoise( q * 2.7 ) * 0.4;
	float spread = mix( 0.06, 0.42, along );
	float core = 1.0 - smoothstep( 0.0, spread, abs( vBlow.y - 0.32 - along * 0.18 - ( n - 0.5 ) * 0.24 * along ) );
	diffuseColor.a = core * smoothstep( 1.0, 0.35, along ) * smoothstep( 0.0, 0.05, along ) * ( 0.25 + 0.75 * n ) * 0.6;
	outgoingLight = vec3( 0.86, 0.9, 0.96 );
	#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'shikhar-plume';
  return material;
}

/** Keeps the ring centred on the viewer and inside the camera's far plane. */
export function placeBackdrop(mesh: THREE.Mesh, focus: THREE.Vector3, camera: THREE.PerspectiveCamera): void {
  const scale = Math.min(1, (camera.far * 0.94) / (OUTER * 1.05));
  mesh.scale.setScalar(scale);
  mesh.position.copy(focus);
}
