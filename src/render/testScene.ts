/**
 * Debug-only scene for looking at the renderer without a world:
 *   ?rendertest=1&hour=17&weather=mist&biome=forest&view=pond
 * Loaded on demand; the normal game never fetches this file.
 *   view    pond | trees | sun | snow | cloth | particles
 *   hour    0..24, weather clear|mist|snow|blizzard, biome as in the contract
 *   blur    motion blur 0..1
 */
import * as THREE from 'three';
import { Noise2D, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import type { BiomeId, GameContext, ParticleKind, RenderApi, WeatherKind } from '../core/types';
import type { EnvironmentModel } from './environment';

const ORIGIN = new THREE.Vector3(0, 0, 4000);

const VIEWS: Record<string, { eye: [number, number, number]; at: [number, number, number] }> = {
  pond: { eye: [2, 2.6, -13], at: [-3, 0.6, 6] },
  trees: { eye: [9, 1.8, -7], at: [2, 3.2, 14] },
  sun: { eye: [6, 1.7, -8], at: [-12, 6, 12] },
  snow: { eye: [-15, 2.2, -9], at: [-21, 0.4, 0] },
  cloth: { eye: [7.5, 2.4, -2], at: [5.5, 3.1, 4.5] },
  particles: { eye: [0, 2.2, -11], at: [0, 1.4, 0] },
};

export function createTestScene(ctx: GameContext, render: RenderApi, env: EnvironmentModel, params: URLSearchParams) {
  const group = new THREE.Group();
  const noise = new Noise2D(11);
  const rng = new Rng(5);
  const m = render.materials;

  const ground = (x: number, z: number) => {
    const r = Math.hypot(x, z * 0.85);
    const bowl = smoothstep(4, 12, r) * 2.4 - 1.5;
    const hills = smoothstep(16, 60, r) * 26 * (0.5 + 0.5 * noise.fbm(x * 0.02, z * 0.02, 3));
    return bowl + hills + noise.fbm(x * 0.09, z * 0.09, 4) * 0.7;
  };
  const plane = new THREE.PlaneGeometry(160, 160, 159, 159);
  plane.rotateX(-Math.PI / 2);
  const position = plane.attributes.position as THREE.BufferAttribute;
  const color = new Float32Array(position.count * 3);
  const surface = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const y = ground(x, z);
    position.setY(i, y);
    const snow = Math.max(smoothstep(-8, -13, x + noise.get(x * 0.1, z * 0.1) * 2), smoothstep(9, 17, y));
    const rock = smoothstep(4, 9, y);
    color.set(snow > 0.5 ? [0.85, 0.88, 0.93] : rock > 0.5 ? [0.2, 0.18, 0.16] : [0.13, 0.19, 0.06], i * 3);
    surface.set([snow, rock, 1 - smoothstep(0, 0.45, y), 0.55 + 0.45 * smoothstep(-0.6, 0.6, noise.fbm(x * 0.12, z * 0.12, 2) + 0.3)], i * 4);
  }
  if (!params.has('bare')) {
    plane.setAttribute('color', new THREE.BufferAttribute(color, 3));
    plane.setAttribute('surface', new THREE.BufferAttribute(surface, 4));
  }
  plane.computeVertexNormals();
  plane.translate(ORIGIN.x, 0, ORIGIN.z);
  const terrain = new THREE.Mesh(plane, m.terrain());
  terrain.receiveShadow = terrain.castShadow = true;
  group.add(terrain);

  const place = (object: THREE.Object3D, x: number, z: number, lift = 0) => {
    object.position.set(ORIGIN.x + x, ground(x, z) + lift, ORIGIN.z + z);
    object.traverse((child) => {
      child.castShadow = child.receiveShadow = true;
    });
    group.add(object);
  };

  // Trees: trunk plus fans of leaf cards.
  const leaves = leafCluster(rng);
  const trunk = new THREE.CylinderGeometry(0.16, 0.34, 5, 9);
  trunk.translate(0, 2.5, 0);
  for (const [x, z] of [[3, 14], [9, 12], [-2, 17], [14, 6], [6, 19], [-9, 15], [12, 17]]) {
    const tree = new THREE.Group();
    tree.add(new THREE.Mesh(trunk, m.bark()), new THREE.Mesh(leaves, m.foliage(x % 2 ? 0x4b7a3c : 0x5d8a35)));
    tree.scale.setScalar(rng.range(0.85, 1.3));
    place(tree, x, z);
  }

  const boulder = (material: THREE.Material, radius: number, x: number, z: number, detail = 4) => {
    const geometry = new THREE.IcosahedronGeometry(radius, detail);
    const p = geometry.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      v.multiplyScalar(1 + noise.fbm(v.x * 0.7 + x, v.z * 0.7 + v.y, 3) * 0.3);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geometry.computeVertexNormals();
    place(new THREE.Mesh(geometry, material), x, z, radius * 0.3);
  };
  boulder(m.rock(), 1.5, -7, 9);
  boulder(m.rock(), 0.8, 5.5, -4);
  boulder(m.stone(), 1.1, 8, 0);
  boulder(m.ice(), 1.3, -19, 2, 2);
  boulder(m.snow(), 1.2, -23, 4);
  boulder(m.rock(), 0.9, -17, -2);

  // Prayer flags on a line, a wooden post and plain materials from "another module".
  const flag = new THREE.PlaneGeometry(0.55, 0.7, 6, 8);
  const tints = [0x2f63b8, 0xf2f0e6, 0xc8342b, 0x3f8f4a, 0xe8b52c];
  for (let i = 0; i < 8; i++) {
    const mesh = new THREE.Mesh(flag, m.cloth(tints[i % 5]));
    const t = i / 7;
    place(mesh, 3.4 + t * 5, 4.5, 0);
    mesh.position.y = 3.6 - Math.sin(t * Math.PI) * 0.5;
  }
  for (const x of [3, 8.8]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 5, 0.18), m.wood());
    place(post, x, 4.5, 2);
  }
  const hero = new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 1.05, 4, 12), new THREE.MeshStandardMaterial({ color: 0xd9482b }));
  place(hero, 0.6, -6.6, 0.8);
  place(new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), m.standard({ color: 0xc9b037, metalness: 1, roughness: 0.25 })), 2.2, -6.4, 0.4);

  const pond = new THREE.CircleGeometry(13, 40);
  pond.rotateX(-Math.PI / 2);
  pond.translate(ORIGIN.x, 0, ORIGIN.z);
  // The water bakes its depth from the world; stand in for the real one here.
  const world = ctx.world as unknown as { heightAt: (x: number, z: number) => number };
  const realHeight = world.heightAt;
  world.heightAt = (x, z) => ground(x - ORIGIN.x, z - ORIGIN.z);
  const kind = params.get('water') === 'river' ? 'river' : 'lake';
  group.add(render.createWater({ geometry: pond, level: 0, kind, flow: kind === 'river' ? { x: 1.6, z: 0.4 } : undefined }));
  world.heightAt = realHeight;
  render.scene.add(group);

  const view = VIEWS[params.get('view') ?? 'pond'] ?? VIEWS.pond;
  const weather = (params.get('weather') ?? 'clear') as WeatherKind;
  const visibility = { clear: 600, mist: 170, snow: 260, blizzard: 70 }[weather] ?? 600;
  env.snap();
  env.set({
    timeOfDay: Number(params.get('hour') ?? 16),
    biome: (params.get('biome') ?? 'valley') as BiomeId,
    weather: { kind: weather, intensity: 1, wind: { x: weather === 'blizzard' ? 11 : 2.5, z: 1 }, temperature: 0, visibility },
  });

  const kinds: ParticleKind[] = ['snowPuff', 'dust', 'splash', 'spray', 'embers', 'sparks', 'hit', 'iceShards', 'rockDebris', 'flare', 'wraithMist', 'heal'];
  const hidden: THREE.Object3D[] = [];
  const oldPosition = new THREE.Vector3();
  const oldQuaternion = new THREE.Quaternion();
  const at = new THREE.Vector3();
  let clock = 0;
  return {
    apply(dt: number) {
      hidden.length = 0;
      for (const object of [ctx.world.root, ctx.player.object]) {
        if (object.visible) {
          object.visible = false;
          hidden.push(object);
        }
      }
      const camera = render.camera;
      oldPosition.copy(camera.position);
      oldQuaternion.copy(camera.quaternion);
      camera.position.fromArray(view.eye).add(ORIGIN);
      camera.position.y += Math.max(0, ground(view.eye[0], view.eye[2]));
      camera.lookAt(at.fromArray(view.at).add(ORIGIN));
      render.setMotionBlur(Number(params.get('blur') ?? 0));
      clock -= dt;
      if (params.get('view') === 'particles' && clock <= 0) {
        clock = 0.35;
        kinds.forEach((name, i) => render.spawnParticles(name, at.set(ORIGIN.x - 6 + (i % 6) * 2.4, 1 + Math.floor(i / 6) * 1.9, ORIGIN.z - 3), { scale: 1 }));
      }
    },
    restore() {
      for (const object of hidden) object.visible = true;
      render.camera.position.copy(oldPosition);
      render.camera.quaternion.copy(oldQuaternion);
    },
  };
}

function leafCluster(rng: Rng): THREE.BufferGeometry {
  const points: number[] = [];
  const normals: number[] = [];
  const c = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < 520; i++) {
    n.set(rng.range(-1, 1), rng.range(-0.7, 1), rng.range(-1, 1)).normalize();
    c.copy(n).multiplyScalar(1.1 + rng.next() * 0.9);
    c.y = c.y * 0.9 + 5.4;
    u.set(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
    v.crossVectors(u, n).normalize();
    const size = rng.range(0.14, 0.3);
    const tip = [c.clone().addScaledVector(u, size * 1.4), c.clone().addScaledVector(v, size * 0.5), c.clone().addScaledVector(u, -size * 1.4), c.clone().addScaledVector(v, -size * 0.5)];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      points.push(tip[k].x, tip[k].y, tip[k].z);
      normals.push(n.x, n.y, n.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}
