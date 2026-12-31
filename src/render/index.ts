/**
 * PLACEHOLDER renderer: plain lights, fog and flat materials so the game runs
 * end to end. The rendering owner replaces the internals with the 12-layer
 * pipeline while keeping `createRender` and the RenderApi contract.
 */
import * as THREE from 'three';
import {
  REALISM_LAYERS,
  type EnvironmentState,
  type GameContext,
  type MaterialLibrary,
  type QualityTier,
  type RealismLayer,
  type RenderApi,
} from '../core/types';
import { PERF_BUDGET } from '../core/constants';

export function createRender(_ctx: GameContext, canvas: HTMLCanvasElement): RenderApi {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc4e8);
  scene.fog = new THREE.Fog(0x9fc4e8, 60, 420);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1200);
  const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x4a4238, 0.9);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
  const sunDirection = new THREE.Vector3(0.4, 0.8, -0.3).normalize();
  sun.position.copy(sunDirection).multiplyScalar(100);
  scene.add(hemi, sun);

  const layers = new Map<RealismLayer, boolean>(REALISM_LAYERS.map((layer) => [layer, true]));
  let tier: QualityTier = 'medium';
  const cache = new Map<string, THREE.Material>();
  const cached = (key: string, make: () => THREE.Material) => {
    let material = cache.get(key);
    if (!material) {
      material = make();
      cache.set(key, material);
    }
    return material;
  };
  const flat = (key: string, color: THREE.ColorRepresentation, roughness = 0.9) =>
    cached(key, () => new THREE.MeshStandardMaterial({ color, roughness }));

  const materials: MaterialLibrary = {
    terrain: () => cached('terrain', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })),
    rock: () => flat('rock', 0x6f6a64),
    snow: () => flat('snow', 0xf2f5fa, 0.7),
    ice: () => flat('ice', 0xbfe3f2, 0.15),
    bark: () => flat('bark', 0x4b3a2c),
    foliage: (tint = 0x3f6b3a) => flat(`foliage:${String(tint)}`, tint),
    cloth: (tint = 0xd9482b) =>
      cached(`cloth:${String(tint)}`, () => new THREE.MeshStandardMaterial({ color: tint, roughness: 0.8, side: THREE.DoubleSide })),
    stone: () => flat('stone', 0x8a8478),
    wood: () => flat('wood', 0x6b4a2f),
    standard: (opts) =>
      new THREE.MeshStandardMaterial({
        color: opts.color,
        roughness: opts.roughness ?? 0.8,
        metalness: opts.metalness ?? 0,
        emissive: opts.emissive ?? 0x000000,
        emissiveIntensity: opts.emissiveIntensity ?? 1,
        transparent: opts.transparent ?? false,
        opacity: opts.opacity ?? 1,
        flatShading: opts.flatShading ?? false,
      }),
  };

  const api: RenderApi = {
    renderer,
    scene,
    camera,
    materials,
    sunDirection,
    get tier() {
      return tier;
    },
    setQuality(next) {
      tier = next;
      api.resize(window.innerWidth, window.innerHeight);
    },
    setLayerEnabled(layer, on) {
      layers.set(layer, on);
    },
    isLayerEnabled: (layer) => layers.get(layer) ?? true,
    setEnvironment(env: EnvironmentState) {
      const fog = scene.fog as THREE.Fog;
      fog.far = Math.max(80, env.weather.visibility);
    },
    createWater({ geometry }) {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ color: 0x2f6f8f, roughness: 0.1, transparent: true, opacity: 0.8 }),
      );
      return mesh;
    },
    spawnParticles() {},
    setMotionBlur() {},
    addCameraShake() {},
    resize(width, height) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PERF_BUDGET[tier].pixelRatioMax));
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    render() {
      renderer.render(scene, camera);
    },
    getStats: () => ({
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      pixelRatio: renderer.getPixelRatio(),
      tier,
    }),
  };
  return api;
}
