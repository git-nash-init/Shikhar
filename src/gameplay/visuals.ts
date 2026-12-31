/** Shared geometry, materials and small effects for obstacles, items and tools. */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/rng';

/**
 * Lifts a surface by `metres` in the depth test only, so something draped on the
 * ground is not hidden by the terrain mesh, which is coarser than `heightAt`.
 * The shift runs along the view ray and grows at grazing angles.
 */
export function biasDepth<T extends THREE.Material>(material: T, metres: number): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', biasChunk(metres));
  };
  material.customProgramCacheKey = () => `shikhar-bias:${metres}`;
  return material;
}

function biasChunk(metres: number): string {
  return `#include <project_vertex>
      {
        float eye = max(0.001, length(mvPosition.xyz));
        float steep = max(0.1, abs(dot(mvPosition.xyz / eye, vec3(viewMatrix[1]))));
        vec3 biased = mvPosition.xyz * (1.0 - min(0.5, ${metres.toFixed(3)} / (steep * eye)));
        vec4 biasedClip = projectionMatrix * vec4(biased, 1.0);
        gl_Position.z = biasedClip.z / biasedClip.w * gl_Position.w;
      }`;
}

/**
 * The inside of a crack, drawn on its opening. The terrain cannot be cut, so
 * the shader follows the view ray down to the far wall and shades by how deep
 * it lands: real parallax for one draw call and an ordinary depth test.
 * `crack` holds along, across, half width and heading; `color` is the wall.
 */
function chasmMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 crack;\nvarying vec3 vCrack;\nvarying vec3 vRay;')
      .replace(
        '#include <project_vertex>',
        `${biasChunk(0.17)}
      {
        vec3 ray = (modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition;
        float c = cos(crack.w);
        float s = sin(crack.w);
        vRay = vec3(ray.x * c - ray.z * s, ray.y, ray.x * s + ray.z * c);
        vCrack = crack.xyz;
      }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCrack;\nvarying vec3 vRay;')
      .replace(
        '#include <color_fragment>',
        `{
        vec3 ray = normalize(vRay);
        float span = vCrack.z + (ray.z > 0.0 ? -vCrack.y : vCrack.y);
        float reach = max(0.0, span) / max(0.05, abs(ray.z));
        float deep = reach * max(0.02, -ray.y) / max(0.2, vCrack.z);
        float u = vCrack.x + ray.x * reach;
        float ribs = 0.5 + 0.28 * sin(u * 4.1 + sin(u * 1.7) * 2.0) + 0.22 * sin(u * 11.0 + deep * 3.0);
        float d = deep + (ribs - 0.5) * 0.22;
        // Snow on the lip of an ice crack, bare earth on a gorge.
        vec3 lip = mix(vColor.rgb * 1.15, mix(vColor.rgb, vec3(1.0), 0.62), step(vColor.r, vColor.b));
        vec3 wall = mix(lip, vColor.rgb * (0.75 + 0.5 * ribs), smoothstep(0.02, 0.34, d));
        float ice = step(vColor.r, vColor.b);
        // A gorge: ledges of dark rock, sinking into shadow right from the lip, however low the eye.
        float ledge = sin(d * 21.0 + ribs * 5.0 + sin(u * 0.9) * 2.0);
        vec3 rock = vColor.rgb * (0.12 + 0.24 * ribs + 0.07 * ledge) * (1.0 - 0.75 * smoothstep(0.0, 0.7, d));
        rock *= 0.45 + 0.55 * smoothstep(0.0, 0.5, abs(fract(u * 0.31 + sin(u) * 0.12) - 0.5) * 2.0);
        wall = mix(rock, wall, ice);
        diffuseColor.rgb = mix(wall, vColor.rgb * 0.035, smoothstep(0.28, 1.0, d));
      }`,
      );
  };
  material.customProgramCacheKey = () => 'shikhar-chasm';
  return material;
}

/**
 * A mark on the ground where something is about to land: a fine rim, and a second
 * ring that closes in on the spot as the moment comes. Pale gold marks a place to
 * run to. The instance colour carries progress (r) and kind (g).
 */
function markMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMark;')
      .replace('#include <project_vertex>', `vMark = position.xz * 2.0;\n${biasChunk(0.09)}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMark;')
      .replace(
        '#include <color_fragment>',
        `{
        float d = length(vMark);
        float p = vColor.r;
        float safe = vColor.g;
        float rim = exp(-pow((d - 0.93) / 0.022, 2.0));
        float at = mix(0.93 * (1.0 - p), 0.93 * fract(p * 2.0), safe);
        float closing = exp(-pow((d - at) / 0.035, 2.0));
        float haze = smoothstep(0.1, 0.95, d) * (1.0 - smoothstep(0.93, 0.96, d));
        float a = rim * 0.75 + closing * mix(0.65, 0.35 * (1.0 - at), safe) + haze * (0.14 + 0.2 * p) * (1.0 - safe);
        vec3 warm = mix(vec3(1.0, 0.5, 0.13), vec3(1.0, 0.13, 0.05), p);
        diffuseColor.rgb = mix(warm, vec3(1.0, 0.86, 0.5), safe) * 1.25;
        diffuseColor.a = clamp(a, 0.0, 0.9) * smoothstep(0.0, 0.08, p) * (1.0 - smoothstep(0.94, 1.0, p));
      }`,
      );
  };
  material.customProgramCacheKey = () => 'shikhar-mark';
  return material;
}

export function setColor(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const count = geometry.attributes.position.count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) data.set([c.r, c.g, c.b], i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return geometry;
}

/** Merges coloured parts into one geometry (one draw call). Disposes the parts. */
export function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(flat, false);
  for (const p of parts) p.dispose();
  for (const p of flat) p.dispose();
  return merged ?? new THREE.BufferGeometry();
}

/** A lumpy rock or snow boulder of about unit radius. */
export function lumpGeometry(seed: number, detail: number, roughness: number, smooth = false): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const rng = new Rng(seed);
  const dirs = Array.from({ length: 9 }, () => {
    const v = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
    return { v, h: rng.range(-roughness, roughness), k: rng.range(1.5, 5) };
  });
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).normalize();
    let r = 1;
    for (const d of dirs) r += d.h * Math.exp(-d.k * (1 - p.dot(d.v)));
    p.multiplyScalar(r);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.deleteAttribute('uv');
  if (smooth) {
    geometry.deleteAttribute('normal');
    const welded = mergeVertices(geometry, 1e-3);
    geometry.dispose();
    welded.computeVertexNormals();
    return welded;
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A weathered outcrop of about unit radius: a block split along a few planes,
 * its faces roughened and its foot broadened. `spire` stretches it upwards.
 */
export function cragGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const planes: { n: THREE.Vector3; h: number }[] = [];
  for (let i = 0; i < 15; i++) {
    const a = (i / 15) * Math.PI * 2 * 3.1 + rng.range(-0.3, 0.3);
    const up = rng.range(-0.35, 0.8);
    planes.push({ n: new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize(), h: rng.range(0.66, 1.0) });
  }
  planes.push({ n: new THREE.Vector3(rng.range(-0.4, 0.4), 1, rng.range(-0.4, 0.4)).normalize(), h: rng.range(0.85, 1.05) });
  const raw = new THREE.IcosahedronGeometry(1, detail);
  raw.deleteAttribute('uv');
  raw.deleteAttribute('normal');
  const geometry = mergeVertices(raw, 1e-4);
  raw.dispose();
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  const wave = Array.from({ length: 7 }, () => ({ v: new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).multiplyScalar(rng.range(4, 13)), f: rng.range(0, 6) }));
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).normalize();
    let r = 1.35;
    for (const { n, h } of planes) {
      const along = p.dot(n);
      if (along > 0.05) r = Math.min(r, h / along);
    }
    let rough = 0;
    for (const w of wave) rough += Math.sin(p.dot(w.v) * r + w.f);
    // Strata: thin ledges running round the rock.
    const strata = Math.abs(((p.y * r * 4.2 + rough * 0.06) % 1) - 0.5) * 0.09;
    r += rough * 0.011 - strata;
    p.multiplyScalar(r);
    if (p.y < 0) {
      const flare = 1 - p.y * 0.18;
      p.x *= flare;
      p.z *= flare;
    }
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** A billow of blown snow or dust: ragged edge, soft shadow underneath. */
function billowTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const rng = new Rng(97);
  const lobes = Array.from({ length: 26 }, () => {
    const a = rng.range(0, Math.PI * 2);
    const d = Math.sqrt(rng.next()) * 0.56;
    return { x: Math.cos(a) * d, y: Math.sin(a) * d, r: rng.range(0.16, 0.36), k: rng.range(0.55, 1) };
  });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2 - 1;
      const v = (y / (size - 1)) * 2 - 1;
      let clear = 1;
      let light = 0;
      let weight = 0;
      for (const l of lobes) {
        const d = Math.hypot(u - l.x, v - l.y) / l.r;
        if (d >= 1) continue;
        const a = (1 - d * d) ** 1.5 * l.k * 0.72;
        clear *= 1 - a;
        // Each lobe is lit from above.
        light += a * (0.82 + 0.18 * ((v - l.y) / l.r));
        weight += a;
      }
      const edge = Math.max(0, 1 - Math.hypot(u, v) ** 3);
      const i = (y * size + x) * 4;
      const shade = weight > 0 ? light / weight : 0.9;
      data[i] = Math.round(255 * Math.min(1, shade * 0.98));
      data[i + 1] = Math.round(255 * Math.min(1, shade));
      data[i + 2] = Math.round(255 * Math.min(1, shade * 1.03));
      data[i + 3] = Math.round((1 - clear) * edge * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function glowTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.min(1, Math.hypot(x - 31.5, y - 31.5) / 31.5);
      const a = Math.pow(1 - d, 2.4);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
export function hideInstance(mesh: THREE.InstancedMesh, index: number): void {
  mesh.setMatrixAt(index, HIDDEN);
}

/**
 * Everything created once and shared by all runs. Materials from the renderer's
 * library belong to the renderer and are never disposed here.
 */
export class Visuals {
  readonly boulder = cragGeometry(11, 2);
  readonly crag = cragGeometry(31, 5);
  readonly edgeStone = cragGeometry(17, 1);
  readonly snowLump = lumpGeometry(23, 1, 0.2, true);
  readonly icicle: THREE.BufferGeometry;
  readonly spikes: THREE.BufferGeometry;
  readonly plank = new THREE.BoxGeometry(1, 0.09, 1);
  readonly plate = new THREE.BoxGeometry(1.45, 0.1, 1.45);
  readonly quad = new THREE.PlaneGeometry(1, 1);
  readonly ring: THREE.BufferGeometry;
  readonly streak: THREE.BufferGeometry;
  readonly glow = glowTexture();
  readonly billow = billowTexture();

  /** Lit surface with per-vertex colour. */
  readonly painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide });
  readonly ground = biasDepth(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 0.19);
  readonly cover = biasDepth(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), 0.22);
  readonly glaze = biasDepth(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.1, side: THREE.DoubleSide }), 0.18);
  readonly crackLines = biasDepth(new THREE.MeshBasicMaterial({ color: 0xf4fbff, side: THREE.DoubleSide }), 0.24);
  readonly plankWood = biasDepth(new THREE.MeshStandardMaterial({ color: 0x8a6238, roughness: 0.88 }), 0.3);
  readonly chasm = chasmMaterial();
  /** Drifting powder, normal blending so it whitens what is behind it. */
  readonly powder = new THREE.MeshBasicMaterial({ map: this.billow, color: 0xf3f8ff, transparent: true, opacity: 0.86, depthWrite: false });
  /** Snow driven past in a whiteout. */
  readonly whiteout = new THREE.MeshBasicMaterial({ map: this.billow, color: 0xdfe8f2, transparent: true, opacity: 0.8, depthWrite: false, fog: false });
  readonly foam = biasDepth(
    new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }), 0.2);
  readonly warn = markMaterial();
  readonly halo = new THREE.MeshBasicMaterial({
    map: this.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });

  constructor() {
    const ice = new THREE.ConeGeometry(0.17, 1.3, 6, 3);
    ice.rotateX(Math.PI);
    ice.translate(0, -0.65, 0);
    this.icicle = ice;

    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const cone = new THREE.ConeGeometry(0.075, 1.15, 5);
        cone.translate((i - 1) * 0.42, 0.575, (j - 1) * 0.42);
        parts.push(setColor(cone, (i + j) % 2 ? 0x8a7a62 : 0x6f6455));
      }
    }
    this.spikes = mergeParts(parts);

    const ring = new THREE.PlaneGeometry(1, 1);
    ring.rotateX(-Math.PI / 2);
    this.ring = ring;

    // A tapered flow line lying on the water, pointing along +Z.
    const streak = new THREE.BufferGeometry();
    streak.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.5, 0.09, 0, 0.1, -0.09, 0, 0.1, 0, 0, 0.5], 3));
    streak.setIndex([0, 2, 1, 1, 2, 3]);
    streak.computeVertexNormals();
    this.streak = streak;
  }

  dispose(): void {
    for (const g of [this.boulder, this.snowLump, this.crag, this.edgeStone, this.icicle, this.spikes, this.plank, this.plate, this.quad, this.ring, this.streak]) g.dispose();
    for (const m of [this.painted, this.ground, this.cover, this.glaze, this.crackLines, this.plankWood, this.chasm, this.powder, this.whiteout, this.foam, this.warn, this.halo]) m.dispose();
    this.glow.dispose();
    this.billow.dispose();
  }
}

/** Rings on the ground where something is about to land. One draw call. */
export class WarningMarks {
  readonly mesh: THREE.InstancedMesh;
  private readonly slots: { x: number; y: number; z: number; r: number; left: number; life: number; safe: boolean }[] = [];
  private readonly tint = new THREE.Color();
  private readonly matrix = new THREE.Matrix4();
  private readonly scale = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private active = 0;

  constructor(visuals: Visuals, private readonly capacity = 12) {
    this.mesh = new THREE.InstancedMesh(visuals.ring, visuals.warn, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    for (let i = 0; i < capacity; i++) this.mesh.setColorAt(i, this.tint.setRGB(0, 0, 0));
    for (let i = 0; i < capacity; i++) this.slots.push({ x: 0, y: 0, z: 0, r: 1, left: 0, life: 1, safe: false });
  }

  add(x: number, y: number, z: number, radius: number, seconds: number, safe = false): void {
    let slot = this.slots[0];
    for (const s of this.slots) if (s.left < slot.left) slot = s;
    slot.x = x; slot.y = y; slot.z = z; slot.r = radius; slot.left = seconds; slot.life = seconds; slot.safe = safe;
    this.active = 1;
  }

  clear(): void {
    for (const s of this.slots) s.left = 0;
    this.active = 0;
    this.mesh.visible = false;
  }

  update(dt: number): void {
    if (this.active === 0) return;
    this.active = 0;
    for (let i = 0; i < this.capacity; i++) {
      const s = this.slots[i];
      if (s.left > 0) s.left -= dt;
      if (s.left <= 0) {
        hideInstance(this.mesh, i);
        continue;
      }
      this.active++;
      const t = 1 - s.left / s.life;
      const r = s.r * 2.2;
      this.mesh.setColorAt(i, this.tint.setRGB(t, s.safe ? 1 : 0, 0));
      this.matrix.compose(this.at.set(s.x, s.y + 0.08, s.z), this.turn.identity(), this.scale.set(r, 1, r));
      this.mesh.setMatrixAt(i, this.matrix);
    }
    this.mesh.visible = this.active > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
  }
}
