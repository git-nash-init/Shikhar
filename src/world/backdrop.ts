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

interface Range { crest: number; height: number; peaks: number; snow: number }

/** One mountain: a cone with a few sharp aretes, as ice carves them. */
interface Peak { x: number; z: number; rise: number; reach: number; arms: number; turn: number }

export interface Backdrop { mesh: THREE.Mesh; plume: THREE.Mesh; /** Heading of every column, from behind over ahead to behind. */ angles: readonly number[] }

export function buildBackdrop(seed: number, material: THREE.Material, plumeMaterial: THREE.Material, segments: number, camp: boolean): Backdrop {
  const noise = new Noise2D(seed ^ 0x51ab);
  const k = camp ? 0.86 : 1;
  const ranges: Range[] = [
    { crest: 560, height: 85 * k, peaks: 17, snow: 140 },
    { crest: 740, height: 165 * k, peaks: 15, snow: 60 },
    { crest: 930, height: 270 * k, peaks: 13, snow: -30 },
  ];
  // The great peak stands a little off the line of the trail.
  const summitAt = camp ? 0.2 : (noise.get(4.4, 9.1) > 0 ? 0.24 : -0.26);
  const FOOT = -190;

  const peaks: Peak[] = [];
  const raise = (t: number, radius: number, top: number, id: number, slope: number) => {
    const rise = top - FOOT;
    peaks.push({ x: Math.sin(t) * radius, z: Math.cos(t) * radius, rise, reach: rise * slope, arms: 3 + (id % 3), turn: 3 * noise.get(id * 1.7, 5.3) });
  };
  ranges.forEach((range, r) => {
    for (let i = 0; i < range.peaks; i++) {
      const id = r * 40 + i;
      const t = ((i + 0.5 + 0.55 * noise.get(id * 3.1, 8.2)) / range.peaks) * Math.PI * 2;
      // Lower behind the viewer, but never so low that a look back ends in empty sky.
      const ahead = 0.7 + 0.3 * (0.5 + 0.5 * Math.cos(t));
      raise(t, range.crest + 55 * noise.get(id * 2.3, 1.9), range.height * (0.72 + 0.5 * noise.get(id * 4.7, 6.1)) * ahead, id, 1.05 + 0.2 * noise.get(id * 5.9, 2.2));
    }
  });
  const great = 330 * k * 1.22;
  raise(summitAt, 930, great, 201, 1.02);
  raise(summitAt - 0.24, 950, great * 0.6, 202, 1.1);
  raise(summitAt + 0.19, 915, great * 0.44, 203, 1.1);
  // Shoulders and forepeaks break its faces up, or it would stand there like a pyramid.
  raise(summitAt - 0.075, 890, great * 0.8, 204, 0.8);
  raise(summitAt + 0.085, 885, great * 0.68, 205, 0.85);
  raise(summitAt + 0.02, 800, great * 0.42, 206, 0.95);
  raise(summitAt - 0.15, 790, great * 0.34, 207, 1);
  raise(Math.PI - 0.5, 930, great * 0.72, 208, 1.05);
  raise(Math.PI + 0.35, 940, great * 0.6, 209, 1.1);

  const height = (t: number, radius: number): number => {
    const x = Math.sin(t) * radius;
    const z = Math.cos(t) * radius;
    // Bending the ground a little keeps the aretes from being ruled lines.
    const bend = 26 * noise.fbm(x * 0.0085, z * 0.0085 + 4, 3);
    const sway = 26 * noise.fbm(x * 0.0085 + 31, z * 0.0085, 3);
    let y = FOOT;
    for (const peak of peaks) {
      const dx = x + bend - peak.x;
      const dz = z + sway - peak.z;
      const far = dx * dx + dz * dz;
      if (far > peak.reach * peak.reach * 1.5) continue;
      const d = Math.sqrt(far);
      const turn = ((Math.atan2(dz, dx) + peak.turn) / (Math.PI * 2)) * peak.arms;
      const arete = Math.abs(turn - Math.floor(turn) - 0.5) * 2;
      const f = 1 - d / (peak.reach * (0.76 + 0.44 * arete * arete));
      if (f > 0) y = Math.max(y, FOOT + peak.rise * f * (0.78 + 0.22 * f));
    }
    const up = clamp((y - FOOT) / 400, 0, 1);
    return y + (noise.ridged(x * 0.012, z * 0.012, 4) - 0.55) * 84 * Math.sqrt(up);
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
  const face = new Float32Array((segments + 1) * ROWS * 2);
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
      face.set([(angles[s] / (Math.PI * 2)) * FACE_TILES, y / FACE_HEIGHT], (s * ROWS + k) * 2);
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
  geometry.setAttribute('aFace', new THREE.BufferAttribute(face, 2));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'backdrop';
  mesh.frustumCulled = false;
  // After everything that stands in front of it.
  mesh.renderOrder = 2;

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
  plume.updateMatrix();
  plume.matrixAutoUpdate = false;
  mesh.matrixAutoUpdate = false;
  mesh.add(plume);
  return { mesh, plume, angles };
}

/** Pictures of the face texture around the ring, and the height in metres one of them covers. */
const FACE_TILES = 7;
const FACE_HEIGHT = 590;

/**
 * The relief of the faces as a picture that repeats without a seam: red is the
 * height of the ribs, green and blue how it falls off along and up the face.
 * Worked out once; the shader used to do this sum for every pixel of the range.
 */
export function faceRelief(size: number): Uint8Array<ArrayBuffer> {
  const hash = (x: number, y: number, salt: number) => {
    const h = Math.imul(Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ salt, 1274126177);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  };
  /** Value noise over a lattice of `cells` that closes on itself; u and v count tiles. */
  const wave = (u: number, v: number, cells: number, salt: number) => {
    const x = u * cells;
    const y = v * cells;
    const i = Math.floor(x);
    const j = Math.floor(y);
    let f = x - i;
    let g = y - j;
    f = f * f * (3 - 2 * f);
    g = g * g * (3 - 2 * g);
    const i0 = ((i % cells) + cells) % cells;
    const j0 = ((j % cells) + cells) % cells;
    const i1 = (i0 + 1) % cells;
    const j1 = (j0 + 1) % cells;
    return lerp(lerp(hash(i0, j0, salt), hash(i1, j0, salt), f), lerp(hash(i0, j1, salt), hash(i1, j1, salt), f), g);
  };
  const ribs = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = y / size;
      // Bent out of the plumb line, as couloirs are.
      const u = x / size + (wave(x / size, v, 12, 11) - 0.5) * 0.06 + (wave(x / size, v, 3, 12) - 0.5) * 0.3;
      let r = 0;
      let a = 0.55;
      for (let o = 0; o < 3; o++) {
        r += a * (1 - Math.abs(wave(u, v, 16 << o, 20 + o) * 2 - 1));
        a *= 0.5;
      }
      ribs[y * size + x] = r;
    }
  }
  const out = new Uint8Array(size * size * 4);
  // Slopes are taken over a tenth of a rib.
  const step = Math.max(1, Math.round((size / 16) * 0.09));
  const gain = (size / 16) * 0.09 / step;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = ribs[y * size + x];
      const o = (y * size + x) * 4;
      out[o] = r * 255;
      out[o + 1] = clamp(0.5 + (r - ribs[y * size + ((x + step) % size)]) * gain * 1.5, 0, 1) * 255;
      out[o + 2] = clamp(0.5 + (r - ribs[((y + step) % size) * size + x]) * gain * 1.5, 0, 1) * 255;
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Rock and ice texture for the ranges, added to a plain material: the mesh
 * carries the shape, this carries the ribs, couloirs and snow runnels that
 * give a mountain its size. `keep` is how much of it still shows through haze. Returns its picture, for whoever owns the material.
 */
export function dressBackdrop(material: THREE.MeshStandardMaterial, size: number, keep: { value: number }): THREE.DataTexture {
  const relief = new THREE.DataTexture(faceRelief(size), size, size);
  relief.wrapS = relief.wrapT = THREE.RepeatWrapping;
  relief.magFilter = THREE.LinearFilter;
  relief.minFilter = THREE.LinearMipmapLinearFilter;
  relief.generateMipmaps = true;
  relief.name = 'face-relief';
  relief.needsUpdate = true;
  material.vertexColors = true;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRelief = { value: relief };
    shader.uniforms.uKeep = keep;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFace;\nvarying vec2 vFace;\nvarying vec3 vPeakSide;\nvarying vec2 vPeak;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	vFace = aFace;
	vPeak = vec2( position.y, normal.y );
	vPeakSide = ( viewMatrix * vec4( normalize( vec3( position.z, 0.0, - position.x ) ), 0.0 ) ).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uRelief;\nuniform float uKeep;\nvarying vec2 vFace;\nvarying vec3 vPeakSide;\nvarying vec2 vPeak;')
      // Mist and snowfall pale the far ranges but never quite swallow them: an outline always stands behind the valley.
      .replace('#include <fog_fragment>', `
	vec3 skClear = gl_FragColor.rgb;
	#include <fog_fragment>
	#ifdef USE_FOG
		gl_FragColor.rgb = mix( gl_FragColor.rgb, mix( skClear, fogColor * 0.8, 0.55 ), uKeep * smoothstep( -150.0, 210.0, vPeak.x ) );
	#endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	{
		vec3 relief = texture2D( uRelief, vFace ).rgb;
		float r0 = relief.r;
		vec2 fall = ( relief.gb - 0.5 ) / 1.5;
		normal = normalize( normal + vPeakSide * fall.x * 2.6 + viewMatrix[ 1 ].xyz * fall.y * 1.6 );
		// Rock shows on the ribs, snow lies in the runnels.
		float lum = dot( diffuseColor.rgb, vec3( 0.333 ) );
		float white = smoothstep( 0.2, 0.52, lum );
		float steep = 1.0 - vPeak.y;
		float bare = smoothstep( 0.5, 0.74, r0 + steep * 0.55 - 0.2 ) * smoothstep( 0.24, 0.52, steep );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.105, 0.107, 0.122 ) * ( 0.7 + r0 * 0.7 ), white * bare * 0.86 );
		diffuseColor.rgb *= mix( 0.66 + 0.6 * r0, 1.0, white * 0.75 );
	}`);
  };
  material.customProgramCacheKey = () => 'shikhar-backdrop';
  return relief;
}

/** Blowing snow for the plume; `uTime` moves it. */
export function plumeMaterial(time: { value: number }): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, opacity: 1 });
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

const LOOK = new THREE.Vector3();

/** Leaves out the part of the ring behind the viewer: the columns are sorted by heading. */
export function trimBackdrop({ mesh, angles }: Backdrop, camera: THREE.PerspectiveCamera): void {
  camera.getWorldDirection(LOOK);
  const { geometry } = mesh;
  const flat = Math.hypot(LOOK.x, LOOK.z);
  // The ring is centred on the hero, not on the camera: allow for the few metres between them.
  const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) / Math.max(0.5, flat) + 0.12;
  const yaw = Math.atan2(LOOK.x, LOOK.z);
  let first = 0;
  let last = angles.length - 1;
  if (flat > 0.5 && yaw - half > angles[0] && yaw + half < angles[last]) {
    while (angles[first + 1] < yaw - half) first++;
    while (angles[last - 1] > yaw + half) last--;
  }
  const perColumn = (ROWS - 1) * 6;
  geometry.setDrawRange(first * perColumn, (last - first) * perColumn);
}

/** Keeps the ring centred on the viewer and inside the camera's far plane. */
export function placeBackdrop(mesh: THREE.Mesh, focus: THREE.Vector3, camera: THREE.PerspectiveCamera): void {
  const scale = Math.min(1, (camera.far * 0.94) / (OUTER * 1.05));
  if (mesh.scale.x === scale && mesh.position.equals(focus)) return;
  mesh.scale.setScalar(scale);
  mesh.position.copy(focus);
  mesh.updateMatrix();
  mesh.matrixWorldNeedsUpdate = true;
}
