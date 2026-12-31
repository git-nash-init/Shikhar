/** Pickups: generated models, glow, magnet and collection. Pooled and instanced. */
import * as THREE from 'three';
import type { GameContext, ItemKind } from '../core/types';
import type { ItemPlacement } from './layout';
import { hideInstance, mergeParts, setColor, type Visuals } from './visuals';

interface Item {
  kind: ItemKind;
  /** Index of the kind in `KINDS`. */
  slot: number;
  amount: number;
  live: boolean;
  x: number;
  y: number;
  z: number;
  phase: number;
  /** Speed towards the hero once the magnet has it. */
  pull: number;
  /** Extra magnet reach: what a creature drops should not have to be hunted for. */
  reach: number;
  /** Seconds before it may be collected (drops pop out first). */
  delay: number;
}

const KINDS: readonly ItemKind[] = ['herb', 'tea', 'flare', 'lanternOil', 'rope', 'stone', 'relic', 'journalPage'];
const GLOW: Record<ItemKind, number> = {
  herb: 0x58e07a, tea: 0xffb070, flare: 0xff5a3c, lanternOil: 0xffc94a, rope: 0xe6d3a0, stone: 0x4fe0dc, relic: 0xffd65a, journalPage: 0xfff1c8,
};
const GLOW_SIZE: Record<ItemKind, number> = { herb: 1.5, tea: 1.5, flare: 1.5, lanternOil: 1.5, rope: 1.6, stone: 0.95, relic: 2.4, journalPage: 2 };
const VIEW = { low: 34, medium: 52, high: 70 } as const;
const BEHIND = { low: 8, medium: 12, high: 14 } as const;
const STONE = KINDS.indexOf('stone');
const PER_KIND = 10;
const STONES_SHOWN = 40;
const DROP_SLOTS = 48;

function at(g: THREE.BufferGeometry, x: number, y: number, z: number, color: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  g.rotateX(rx);
  g.rotateY(ry);
  g.rotateZ(rz);
  g.translate(x, y, z);
  return setColor(g, color);
}

function model(kind: ItemKind): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  switch (kind) {
    case 'herb':
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const leaf = new THREE.ConeGeometry(0.085, 0.5, 4);
        leaf.scale(1, 1, 0.35);
        leaf.translate(0, 0.25, 0);
        leaf.rotateX(0.65);
        leaf.rotateY(a);
        p.push(setColor(leaf, i % 2 ? 0x3f9a4c : 0x62c06a));
      }
      for (let i = 0; i < 3; i++) p.push(at(new THREE.IcosahedronGeometry(0.075, 0), Math.cos(i * 2.1) * 0.1, 0.46 + i * 0.05, Math.sin(i * 2.1) * 0.1, 0xc98bf0));
      break;
    case 'tea':
      p.push(at(new THREE.CylinderGeometry(0.17, 0.19, 0.46, 10), 0, 0.26, 0, 0xb8432b));
      p.push(at(new THREE.CylinderGeometry(0.19, 0.19, 0.05, 10), 0, 0.14, 0, 0xe8b04a));
      p.push(at(new THREE.CylinderGeometry(0.11, 0.17, 0.09, 10), 0, 0.53, 0, 0xe8b04a));
      p.push(at(new THREE.CylinderGeometry(0.1, 0.1, 0.13, 8), 0, 0.63, 0, 0x4a3424));
      p.push(at(new THREE.TorusGeometry(0.13, 0.025, 5, 10, Math.PI), 0.18, 0.3, 0, 0xe8b04a, 0, 0, -Math.PI / 2));
      break;
    case 'flare':
      p.push(at(new THREE.CylinderGeometry(0.075, 0.075, 0.56, 8), 0, 0.34, 0, 0xd8301f, 0, 0, 0.35));
      p.push(at(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 8), -0.1, 0.6, 0, 0xf3e6c8, 0, 0, 0.35));
      p.push(at(new THREE.CylinderGeometry(0.075, 0.075, 0.56, 8), 0.02, 0.34, 0.1, 0xe8503a, 0, 0, -0.35));
      p.push(at(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 8), 0.12, 0.6, 0.1, 0xf3e6c8, 0, 0, -0.35));
      break;
    case 'lanternOil':
      p.push(at(new THREE.CylinderGeometry(0.2, 0.22, 0.3, 8), 0, 0.17, 0, 0xe09a1e));
      p.push(at(new THREE.ConeGeometry(0.2, 0.16, 8), 0, 0.4, 0, 0xc07a14));
      p.push(at(new THREE.CylinderGeometry(0.035, 0.05, 0.26, 6), 0.13, 0.45, 0, 0x5b4a36, 0, 0, -0.6));
      p.push(at(new THREE.TorusGeometry(0.12, 0.022, 5, 10, Math.PI), 0, 0.46, 0, 0x5b4a36));
      break;
    case 'rope':
      for (let i = 0; i < 4; i++) p.push(at(new THREE.TorusGeometry(0.25 - (i % 2) * 0.03, 0.05, 5, 14), 0, 0.1 + i * 0.085, 0, i % 2 ? 0xd9b878 : 0xc29a58, Math.PI / 2));
      p.push(at(new THREE.TorusGeometry(0.1, 0.03, 5, 8), 0.24, 0.3, 0, 0xb9c0c8));
      break;
    case 'stone':
      {
        const gem = new THREE.OctahedronGeometry(0.2, 0);
        gem.scale(1, 1.25, 0.8);
        p.push(at(gem, 0, 0.28, 0, 0x2fb8b4));
        p.push(at(new THREE.OctahedronGeometry(0.11, 0), 0.16, 0.17, 0.06, 0x67ded6));
        p.push(at(new THREE.TorusGeometry(0.17, 0.022, 4, 10), 0, 0.28, 0, 0xe3b64a, Math.PI / 2));
      }
      break;
    case 'relic':
      p.push(at(new THREE.CylinderGeometry(0.24, 0.3, 0.12, 8), 0, 0.07, 0, 0x8a6a2a));
      p.push(at(new THREE.TorusGeometry(0.27, 0.05, 6, 18), 0, 0.5, 0, 0xe8b83a));
      p.push(at(new THREE.TorusGeometry(0.17, 0.028, 5, 14), 0, 0.5, 0, 0xc98f24));
      p.push(at(new THREE.OctahedronGeometry(0.1, 0), 0, 0.5, 0, 0xe03a4a));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        p.push(at(new THREE.OctahedronGeometry(0.045, 0), Math.cos(a) * 0.36, 0.5 + Math.sin(a) * 0.36, 0, 0xf6d878));
      }
      break;
    default:
      p.push(at(new THREE.BoxGeometry(0.42, 0.56, 0.02), 0, 0.42, 0, 0xf0e2bd, -0.2));
      p.push(at(new THREE.CylinderGeometry(0.035, 0.035, 0.46, 6), 0, 0.7, 0.06, 0xd9c48e, 0, 0, Math.PI / 2));
      for (let i = 0; i < 5; i++) p.push(at(new THREE.BoxGeometry(0.3 - (i % 3) * 0.05, 0.016, 0.03), 0, 0.26 + i * 0.075, 0.03, 0x6a5236, -0.2));
      p.push(at(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 8), 0.13, 0.22, 0.03, 0xb5281e, Math.PI / 2));
  }
  const g = mergeParts(p);
  // Merged part normals are smooth per part; recompute so facets catch the light.
  g.computeVertexNormals();
  return g;
}

export interface ItemHooks {
  readonly magnet: number;
  readonly active: boolean;
  /** Returns false to leave the item on the ground (already full). */
  collect(kind: ItemKind, amount: number, position: THREE.Vector3): boolean;
}

export class ItemField {
  readonly root = new THREE.Group();
  readonly items: Item[] = [];
  /** By kind, in the order of `KINDS`. */
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly counts = new Uint16Array(KINDS.length);
  private readonly glow: THREE.InstancedMesh;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.38, metalness: 0.15, emissive: 0xffffff, emissiveIntensity: 0.05,
  });
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly glowColours: THREE.Color[] = [];

  constructor(private readonly ctx: GameContext, visuals: Visuals, private readonly hooks: ItemHooks) {
    this.root.name = 'items';
    for (const kind of KINDS) {
      const geometry = model(kind);
      this.geometries.push(geometry);
      const mesh = new THREE.InstancedMesh(geometry, this.material, kind === 'stone' ? STONES_SHOWN : PER_KIND);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.meshes.push(mesh);
      this.glowColours.push(new THREE.Color(GLOW[kind]).multiplyScalar(0.6));
      this.root.add(mesh);
    }
    this.glow = new THREE.InstancedMesh(visuals.quad, visuals.halo, STONES_SHOWN + 24);
    this.glow.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array((STONES_SHOWN + 24) * 3), 3);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 8;
    this.glow.visible = false;
    this.root.add(this.glow);
  }

  build(places: readonly ItemPlacement[]): void {
    this.clear();
    for (const place of places) this.items.push(this.make(place));
    // Free slots for what creatures drop, so nothing is allocated during play.
    for (let i = 0; i < DROP_SLOTS; i++) this.items.push({ kind: 'stone', slot: STONE, amount: 0, live: false, x: 0, y: 0, z: 0, phase: i, pull: 0, reach: 0, delay: 0 });
  }

  private make(place: ItemPlacement): Item {
    return {
      kind: place.kind,
      slot: KINDS.indexOf(place.kind),
      amount: place.amount,
      live: true,
      x: place.x,
      y: this.surface(place.x, place.z),
      z: place.z,
      phase: (place.x * 3.1 + place.z) % 6.28,
      pull: 0,
      reach: 0,
      delay: 0,
    };
  }

  private surface(x: number, z: number): number {
    return this.ctx.world.heightAt(x, z) + this.ctx.world.waterDepthAt(x, z);
  }

  /** Scatters stones worth `value` around a point. Returns false when the pool is full. */
  drop(position: THREE.Vector3, value: number): boolean {
    let pieces = Math.min(6, Math.max(1, Math.round(value / 2)));
    let left = value;
    let index = 0;
    for (const item of this.items) {
      if (left <= 0) break;
      if (item.live) continue;
      const share = pieces > 1 ? Math.max(1, Math.round(left / pieces)) : left;
      const a = index * 2.4;
      item.kind = 'stone';
      item.slot = STONE;
      item.amount = share;
      item.live = true;
      item.x = position.x + Math.cos(a) * (0.4 + index * 0.18);
      item.z = position.z + Math.sin(a) * (0.4 + index * 0.18);
      item.y = this.surface(item.x, item.z);
      item.pull = 0;
      item.reach = 1.6;
      item.delay = 0.45;
      left -= share;
      pieces--;
      index++;
    }
    return left <= 0;
  }

  /** Takes every item of one kind off the map (no longer useful this run). */
  removeKind(kind: ItemKind): void {
    for (const item of this.items) if (item.kind === kind) item.live = false;
  }

  update(dt: number): void {
    const { counts, meshes } = this;
    counts.fill(0);
    const hero = this.ctx.player.position;
    const { tier } = this.ctx.render;
    const view = VIEW[tier] ?? VIEW.medium;
    const behind = BEHIND[tier] ?? BEHIND.medium;
    const now = this.ctx.clock.now;
    const camera = this.ctx.render.camera;
    const { magnet, active } = this.hooks;
    let glows = 0;
    for (const item of this.items) {
      if (!item.live) continue;
      const ahead = item.z - hero.z;
      if (ahead > view || ahead < -behind) continue;
      const dx = hero.x - item.x;
      const dz = hero.z - item.z;
      const dy = hero.y - item.y;
      const d = Math.hypot(dx, dz);
      item.delay -= dt;
      if (active && item.delay <= 0 && Math.abs(dy) < 2.6) {
        if (d < 0.85) {
          if (this.hooks.collect(item.kind, item.amount, this.p.set(item.x, item.y + 0.4, item.z))) {
            item.live = false;
            continue;
          }
          item.pull = 0;
          item.delay = 1.5;
        } else if (d < magnet + item.reach) {
          item.pull = Math.min(12, item.pull + 26 * dt);
          const step = Math.min(d, item.pull * dt) / d;
          item.x += dx * step;
          item.z += dz * step;
          item.y += dy * step;
        } else item.pull = 0;
      }
      const mesh = meshes[item.slot];
      const n = counts[item.slot];
      if (n >= mesh.instanceMatrix.count) continue;
      const pop = item.delay > 0 && item.pull === 0 ? Math.max(0, item.delay) * 1.6 : 0;
      const y = item.y + 0.22 + Math.sin(now * 2.1 + item.phase) * 0.07 + Math.min(0.8, pop);
      const size = item.kind === 'stone' ? 1 : 1.25;
      const turn = now * 1.1 + item.phase;
      const cos = Math.cos(turn) * size;
      const sin = Math.sin(turn) * size;
      this.m.set(cos, 0, sin, item.x, 0, size, 0, y, -sin, 0, cos, item.z, 0, 0, 0, 1);
      mesh.setMatrixAt(n, this.m);
      counts[item.slot] = n + 1;
      if (glows < this.glow.instanceMatrix.count) {
        const pulse = GLOW_SIZE[item.kind] * (1 + 0.12 * Math.sin(now * 3 + item.phase));
        this.m.compose(this.p.set(item.x, y + 0.4 * size, item.z), camera.quaternion, this.s.setScalar(pulse));
        this.glow.setMatrixAt(glows, this.m);
        this.glow.setColorAt(glows, this.glowColours[item.slot]);
        glows++;
      }
    }
    for (let k = 0; k < meshes.length; k++) {
      const mesh = meshes[k];
      const n = counts[k];
      mesh.visible = n > 0;
      mesh.count = n;
      if (n > 0) mesh.instanceMatrix.needsUpdate = true;
    }
    this.glow.visible = glows > 0;
    this.glow.count = glows;
    if (glows > 0) {
      this.glow.instanceMatrix.needsUpdate = true;
      this.glow.instanceColor!.needsUpdate = true;
    }
  }

  clear(): void {
    this.items.length = 0;
    for (const mesh of this.meshes) {
      mesh.visible = false;
      hideInstance(mesh, 0);
    }
    this.glow.visible = false;
  }

  dispose(): void {
    this.clear();
    for (const mesh of this.meshes) mesh.dispose();
    for (const g of this.geometries) g.dispose();
    this.glow.dispose();
    this.material.dispose();
  }
}
