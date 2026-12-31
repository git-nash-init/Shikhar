/** River and lake surfaces. Shapes follow the same tables as `waterDepthAt`. */
import * as THREE from 'three';
import { lerp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import type { GameContext } from '../core/types';
import { ROW, type TerrainField } from './terrain';

/** One river piece spans this many rows; each has its own mean level for reflections. */
const PIECE = 24;

export interface WaterPiece { object: THREE.Object3D; geometry: THREE.BufferGeometry; z0: number; z1: number }

/**
 * Flat across the stream, stepping gently down along it. y is baked into the
 * vertices; `level` is the mean height of the piece.
 */
export function buildWater(ctx: GameContext, field: TerrainField, group: THREE.Group): WaterPiece[] {
  const pieces: WaterPiece[] = [];
  const { rows } = field;
  for (let r0 = 0; r0 + 1 < rows; r0 += PIECE) {
    const r1 = Math.min(rows - 1, r0 + PIECE);
    let a = r0;
    while (a < r1 && field.riverW[a] <= 0.3) a++;
    let b = r1;
    while (b > a && field.riverW[b] <= 0.3) b--;
    if (b - a < 1) continue;
    // The renderer halves every edge until none is longer than 1.8 m, to know the depth along the
    // shore. A grid that is just under twice that comes out with a third of the triangles.
    let along = Math.max(1, Math.round(((b - a) * ROW) / 2.8));
    let across = 5;
    const position: number[] = [];
    let level = 0;
    for (;;) {
      position.length = 0;
      level = 0;
      for (let r = 0; r <= along; r++) {
        const f = a + ((b - a) * r) / along;
        const r0 = Math.min(rows - 2, f | 0);
        const at = (table: Float32Array) => lerp(table[r0], table[r0 + 1], f - r0);
        const y = at(field.riverLevel);
        level += y / (along + 1);
        // Run a little past the water's edge so the bank, not the mesh, draws the shoreline.
        const half = (at(field.riverW) + 0.8) * at(field.riverSkew);
        for (let k = 0; k <= across; k++) position.push(at(field.pathX) + at(field.riverU) + (k / across - 0.5) * 2 * half, y, field.z0 + f * ROW);
      }
      const longest = longestEdge(position, along, across);
      if (longest <= 3.55 || across > 12) break;
      across++;
      along = Math.ceil(along * 1.06);
    }
    const normal: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    const n = across + 1;
    for (let r = 0; r <= along; r++) {
      for (let k = 0; k <= across; k++) {
        const i = r * n + k;
        normal.push(0, 1, 0);
        uv.push(k / across, position[i * 3 + 2] / 8);
        if (r < along && k < across) index.push(i, i + n, i + 1, i + 1, i + n, i + n + 1);
      }
    }
    const geometry = toGeometry(position, normal, uv, index);
    const dx = field.pathX[a] + field.riverU[a] - field.pathX[b] - field.riverU[b];
    const dz = (a - b) * ROW;
    const len = Math.hypot(dx, dz);
    const speed = 1.6;
    pieces.push(add(ctx, group, geometry, level, { x: (dx / len) * speed, z: (dz / len) * speed }, 'river', field.z0 + a * ROW, field.z0 + b * ROW));
  }
  return pieces;
}

/** Longest edge of the grid's triangles, seen from above. */
function longestEdge(p: readonly number[], along: number, across: number): number {
  const n = across + 1;
  let longest = 0;
  const reach = (i: number, j: number) => {
    longest = Math.max(longest, Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 2] - p[j * 3 + 2]));
  };
  for (let r = 0; r < along; r++) {
    for (let k = 0; k < across; k++) {
      const i = r * n + k;
      reach(i, i + 1);
      reach(i, i + n);
      reach(i + 1, i + n);
    }
  }
  return longest;
}

function toGeometry(position: number[], normal: number[], uv: number[], index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

function add(ctx: GameContext, group: THREE.Group, geometry: THREE.BufferGeometry, level: number, flow: { x: number; z: number }, kind: 'river' | 'lake', z0: number, z1: number): WaterPiece {
  const object = ctx.render.createWater({ geometry, level, flow, kind });
  // Baked in place: the renderer need not look at these again.
  object.traverse((node) => {
    node.updateMatrix();
    node.matrixAutoUpdate = false;
  });
  group.add(object);
  return { object, geometry, z0, z1 };
}

/** The frozen lake: an ice sheet whose shoreline is drawn by the snow rising through it. */
export function buildIce(ctx: GameContext, field: TerrainField, group: THREE.Group, detail = 1): THREE.Mesh[] {
  return field.sites.lakes.map((lake, k) => {
    const position: number[] = [];
    const normal: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    const y = field.lakeLevels[k] + 0.03;
    const cx = field.pathCenterX(lake.z) + lake.u;
    const rings = Math.round(22 * detail);
    const sides = Math.round(72 * detail);
    const color: number[] = [];
    const { noise } = field;
    for (let i = 0; i <= rings; i++) {
      for (let j = 0; j < sides; j++) {
        const t = (j / sides) * Math.PI * 2;
        const x = cx + (Math.sin(t) * lake.ru * 1.22 * i) / rings;
        const z = lake.z + (Math.cos(t) * lake.rz * 1.22 * i) / rings;
        position.push(x, y, z);
        normal.push(0, 1, 0);
        uv.push(x * 0.12, z * 0.12);
        // Clear black ice in the middle, clouded and dusted with snow in drifts and at the shore.
        const cloud = smoothstep(-0.25, 0.45, noise.fbm(x * 0.07 + 5, z * 0.05, 3) + 0.55 * smoothstep(0.45, 0.85, i / rings) - 0.1);
        color.push(lerp(0.13, 1.5, cloud), lerp(0.15, 1.02, cloud), lerp(0.17, 0.86, cloud));
        if (i === rings) continue;
        const a = i * sides + j;
        const b = i * sides + ((j + 1) % sides);
        index.push(a, a + sides, b + sides, a, b + sides, b);
      }
    }
    // Cracks: pale ribbons that fork as they run, lying just above the sheet.
    const rng = new Rng(field.spec.seed ^ 0x1ce);
    const run = (x: number, z: number, heading: number, length: number, width: number, depth: number): void => {
      let last: [number, number] | null = null;
      const steps = Math.ceil(length / 1.3);
      for (let s = 0; s <= steps; s++) {
        const w = width * (1 - (s / steps) * 0.85) * rng.range(0.6, 1.3);
        const nx = Math.cos(heading) * w;
        const nz = -Math.sin(heading) * w;
        const at = position.length / 3;
        position.push(x - nx, y + 0.012, z - nz, x + nx, y + 0.012, z + nz);
        normal.push(0, 1, 0, 0, 1, 0);
        uv.push(x * 0.12, z * 0.12, x * 0.12, z * 0.12);
        color.push(1.7, 1.2, 1, 1.7, 1.2, 1);
        if (last) index.push(last[0], at, last[1], last[1], at, at + 1);
        last = [at, at + 1];
        x += Math.sin(heading) * 1.3;
        z += Math.cos(heading) * 1.3;
        heading += rng.range(-0.28, 0.28);
        if (Math.hypot((x - cx) / lake.ru, (z - lake.z) / lake.rz) > 0.98) break;
        if (depth > 0 && rng.chance(0.16)) run(x, z, heading + (rng.chance(0.5) ? 1 : -1) * rng.range(0.5, 1.2), length * 0.5, w * 0.7, depth - 1);
      }
    };
    for (let i = 0; i < 9; i++) run(cx + rng.range(-0.6, 0.6) * lake.ru, lake.z + rng.range(-0.6, 0.6) * lake.rz, rng.range(0, 6.283), rng.range(14, 34), rng.range(0.03, 0.075), 2);
    const geometry = toGeometry(position, normal, uv, index);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    const mesh = new THREE.Mesh(geometry, ctx.render.materials.ice());
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  });
}
