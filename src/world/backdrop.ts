/**
 * The far Himalaya: rings of peaks that keep their distance from the viewer,
 * as real eight-thousanders seem to. One mesh, one draw call.
 */
import * as THREE from 'three';
import { Noise2D, clamp, lerp, smoothstep } from '../core/noise';
import { linear } from './shading';

const RADII = [420, 500, 570, 630, 685, 735, 785, 830, 875, 920, 965, 1010, 1050, 1090];
const OUTER = RADII[RADII.length - 1];

const SNOW = linear(0xe9eff6);
const SNOW_SHADE = linear(0xb9cbe0);
const ROCK = linear(0x5d6270);
const ROCK_LOW = linear(0x5f6b58);

export function buildBackdrop(seed: number, material: THREE.Material, segments: number, camp: boolean): THREE.Mesh {
  const noise = new Noise2D(seed ^ 0x51ab);
  const n = RADII.length;
  const position = new Float32Array((segments + 1) * n * 3);
  const heights = new Float32Array((segments + 1) * n);
  for (let s = 0; s <= segments; s++) {
    const t = ((s % segments) / segments) * Math.PI * 2; // 0 looks up the valley, +Z
    const sin = Math.sin(t);
    const cos = Math.cos(t);
    // Highest up the valley, lower and hazier behind.
    const ahead = 0.5 + 0.5 * cos;
    for (let k = 0; k < n; k++) {
      const jitter = 1 + 0.025 * noise.get(s * 0.7, k * 3.1);
      const r = RADII[k] * jitter;
      const x = sin * r;
      const z = cos * r;
      const f = k / (n - 1);
      const crest = Math.pow(noise.ridged(x * 0.0024 + 3, z * 0.0024, 4), 1.7);
      const crag = noise.ridged(x * 0.0065, z * 0.0065 + 21, 2) - 0.5;
      const peak = Math.pow(noise.get(sin * 2.1 + 5, cos * 2.1) * 0.5 + 0.5, 1.5);
      const rise = (0.55 * smoothstep(0.1, 0.55, f) + 0.45 * smoothstep(0.45, 0.88, f)) * (1 - 0.35 * smoothstep(0.92, 1, f));
      const tall = camp ? lerp(190, 285, ahead) : lerp(170, 370, ahead);
      const y = -170 + 90 * smoothstep(0, 0.35, f) + rise * (70 + tall * (0.35 + 0.7 * peak) * (0.45 + 0.9 * crest) + 80 * crag * (0.4 + 0.6 * ahead)) + (camp ? 20 : 110) * rise * ahead;
      const i = s * n + k;
      heights[i] = y;
      position[i * 3] = x;
      position[i * 3 + 1] = y;
      position[i * 3 + 2] = z;
    }
  }
  const index: number[] = [];
  for (let s = 0; s < segments; s++) {
    for (let k = 0; k + 1 < n; k++) {
      const a = s * n + k;
      const b = a + n;
      // Alternate the diagonal so ridges do not all lean one way.
      if ((s + k) % 2) index.push(a, a + 1, b, b, a + 1, b + 1);
      else index.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  // Close the ring.
  for (let k = 0; k < n; k++) normal.setXYZ(segments * n + k, normal.getX(k), normal.getY(k), normal.getZ(k));
  const color = new Float32Array(position.length);
  for (let i = 0; i < heights.length; i++) {
    const x = position[i * 3];
    const z = position[i * 3 + 2];
    const steep = 1 - normal.getY(i);
    const patch = noise.fbm(x * 0.012, z * 0.012, 2);
    const snow = smoothstep(-20, 95, heights[i] + patch * 60) * (1 - 0.8 * smoothstep(0.42, 0.72, steep + patch * 0.14));
    const low = smoothstep(60, -60, heights[i]);
    for (let c = 0; c < 3; c++) {
      const rock = lerp(ROCK[c], ROCK_LOW[c], clamp(low, 0, 1));
      const white = lerp(SNOW[c], SNOW_SHADE[c], smoothstep(-0.2, 0.6, patch) * 0.6);
      color[i * 3 + c] = lerp(rock, white, snow);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  const uv = new Float32Array((position.length / 3) * 2);
  for (let i = 0; i < uv.length / 2; i++) {
    uv[i * 2] = position[i * 3] * 0.01;
    uv[i * 2 + 1] = position[i * 3 + 2] * 0.01;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'backdrop';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

/** Keeps the ring centred on the viewer and inside the camera's far plane. */
export function placeBackdrop(mesh: THREE.Mesh, focus: THREE.Vector3, camera: THREE.PerspectiveCamera): void {
  const scale = Math.min(1, (camera.far * 0.94) / (OUTER * 1.05));
  mesh.scale.setScalar(scale);
  mesh.position.copy(focus);
}
