/**
 * The game's renderer: owns the WebGL context, sky, key light, materials,
 * water, particles and post chain, and decides per tier what runs.
 *
 * Frame: [environment bake step] -> [mirror pass] -> shadows + scene -> [aux
 * pass] -> composite. Brackets run only when needed.
 */
import * as THREE from 'three';
import { PERF_BUDGET } from '../core/constants';
import { REALISM_LAYERS, type EnvironmentState, type GameContext, type QualityTier, type RealismLayer, type RenderApi, type RenderStats } from '../core/types';
import { createDetailTexture } from './detailTextures';
import { DynamicResolution } from './dynamicResolution';
import { EnvironmentModel } from './environment';
import { FireSystem } from './fire';
import { createMaterialSystem } from './materials';
import { MirrorGovernor } from './mirrorGovernor';
import { ParticleSystem } from './particles';
import { PostChain, type BeamSource, type PostSettings } from './post';
import { PhotoTextures } from './photoTextures';
import { G, globals, installShaderPatches } from './shared';
import { KeyLightSystem } from './shadows';
import { SkySystem } from './sky';
import { SkyPhotos } from './skyPhotos';
import { moonDirectionAt } from './sun';
import { LAYER_MODES, TIERS } from './tiers';
import { WaterSystem } from './water';

const FLAT_SKY = 0x9fc4e8;

export function createRender(ctx: GameContext, canvas: HTMLCanvasElement): RenderApi {
  installShaderPatches();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.NoToneMapping;

  const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  const floatTargets =
    params.get('ldr') !== '1' && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
  const bufferType: THREE.TextureDataType = floatTargets ? THREE.HalfFloatType : THREE.UnsignedByteType;
  /** Without float targets, scene light is scaled down to fit 0..1 and scaled back in the composite. */
  const lightScale = floatTargets ? 1 : 0.4;

  const scene = new THREE.Scene();
  const flatBackground = new THREE.Color(FLAT_SKY).multiplyScalar(lightScale);
  const fog = new THREE.Fog(FLAT_SKY, 60, 420);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1200);
  /** Plain light for when the sky layer is off. */
  const ambient = new THREE.AmbientLight(0xffffff, 1.9 * lightScale);
  scene.add(ambient);

  const detail: THREE.IUniform<THREE.DataArrayTexture> = { value: createDetailTexture() };
  const env = new EnvironmentModel();
  const scans = new PhotoTextures(detail);
  const skyPhotos = new SkyPhotos();
  const materials = createMaterialSystem(detail, scans);
  const keyLight = new KeyLightSystem(scene);
  const sky = new SkySystem(detail, bufferType, skyPhotos);
  const groundAt = (x: number, z: number) => ctx.world?.heightAt(x, z) ?? Number.NaN;
  const particles = new ParticleSystem(detail, TIERS.high.burstParticles, TIERS.high.ambientParticles, groundAt);
  const fire = new FireSystem(ctx, detail);
  const post = new PostChain(bufferType, detail);
  const water = new WaterSystem(materials, groundAt);
  scene.add(sky.mesh);
  for (const object of particles.objects) scene.add(object);
  for (const object of fire.objects) scene.add(object);
  const mirrorHidden: THREE.Object3D[] = [...particles.objects];

  const layers = new Map<RealismLayer, boolean>(REALISM_LAYERS.map((layer) => [layer, true]));
  let tier: QualityTier = 'medium';
  let config = TIERS[tier];
  const running = (layer: RealismLayer) => layers.get(layer) !== false && LAYER_MODES[tier][layer] !== 'off';

  const sunDirection = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  const moonDirection = new THREE.Vector3(0, 1, 0);
  const moonRaw = { x: 0, y: 1, z: 0 };
  const skyMoment = { elevation: 0, overcast: 0, night: 0, level: 0.4, sun: env.skySun, moon: moonRaw };

  let width = Math.max(1, window.innerWidth);
  let height = Math.max(1, window.innerHeight);
  let canvasRatio = 1;
  const resolution = new DynamicResolution(0.6, 0.1);
  // Automated checks need the same picture every time.
  /** Screenshots: apply every environment change at once instead of easing into it. */
  const snapEnvironment = ctx.debug.enabled && params.get('snap') === '1';
  const dynamicResolution = params.has('dynres') ? params.get('dynres') === '1' : !ctx.debug.enabled;
  let lastFrameAt = 0;
  let contextLost = false;
  /** Set on entering a run: build the shaders of things that are still hidden (flare, lantern, markers). */
  let warmUp = false;

  let blurTarget = 0;
  let blur = 0;
  let shake = 0;
  let shakeTime = 0;
  let fogBase = 0;
  let fogBaseReady = false;
  let time = 0;
  let testScene: { apply(dt: number): void; restore(): void } | null = null;

  const savedPosition = new THREE.Vector3();
  const savedQuaternion = new THREE.Quaternion();
  const shakeEuler = new THREE.Euler();
  const shakeQuaternion = new THREE.Quaternion();
  const drawingSize = new THREE.Vector2();
  const moodTarget = new THREE.Vector4(0, 0, 0, 0);
  let beat = 0;
  const beamSource: BeamSource = { map: null as unknown as THREE.Texture, near: new THREE.Matrix4(), far: new THREE.Matrix4() };
  const postSettings: PostSettings = {
    shafts: false,
    occlusion: false,
    blur: 0,
    grade: true,
    scale: lightScale,
    mood: new THREE.Vector4(0, 0, 0, 0),
    pulse: 0,
    heat: fire.heat,
    beams: null,
  };
  const smoke = (at: THREE.Vector3, opts: { count: number; scale: number }) => api.spawnParticles('smoke', at, opts);
  const updateMood = (dt: number) => {
    const { mood } = postSettings;
    const calm = ctx.save.data.settings.reduceMotion;
    const soft = calm ? 0.55 : 1;
    mood.x = THREE.MathUtils.damp(mood.x, moodTarget.x * soft, 5, dt);
    mood.y = THREE.MathUtils.damp(mood.y, moodTarget.y * soft, 2.5, dt);
    // Slow motion starts at once and has no colour split or edge blur when motion is reduced.
    mood.z = calm ? 0 : THREE.MathUtils.damp(mood.z, moodTarget.z, 14, dt);
    mood.w = THREE.MathUtils.damp(mood.w, moodTarget.w * soft, 4, dt);
    // About 50 beats a minute, faster when it gets worse; still when motion is reduced.
    beat = (beat + dt * (0.85 + moodTarget.x * 0.5)) % 1;
    postSettings.pulse = calm ? 0.5 : Math.exp(-beat * 5) + 0.6 * Math.exp(-(((beat - 0.28) / 0.09) ** 2));
  };

  // Frame totals, and what the mirror pass cost, for the reflection governor.
  const stats: RenderStats = { drawCalls: 0, triangles: 0, geometries: 0, textures: 0, pixelRatio: 1, tier };
  const governor = new MirrorGovernor();

  const applySize = () => {
    canvasRatio = Math.min(window.devicePixelRatio || 1, PERF_BUDGET[tier].pixelRatioMax);
    if (renderer.getPixelRatio() !== canvasRatio) renderer.setPixelRatio(canvasRatio);
    renderer.setSize(width, height, false);
    applyInternalSize();
  };
  const applyInternalSize = () => {
    renderer.getDrawingBufferSize(drawingSize);
    post.resize(Math.max(1, Math.round(drawingSize.x * resolution.scale)), Math.max(1, Math.round(drawingSize.y * resolution.scale)));
  };

  const applyTier = () => {
    config = TIERS[tier];
    keyLight.configure(config.shadow);
    materials.setCheap(config.cheapMaterials);
    particles.setCapacity(config.burstParticles, config.ambientParticles);
    detail.value.anisotropy = Math.min(config.anisotropy, renderer.capabilities.getMaxAnisotropy());
    detail.value.needsUpdate = true;
    // `procedural=1` keeps the generated surfaces and sky, to compare or to test the fallback.
    if (params.get('procedural') !== '1') {
      scans.configure(config.photo, renderer.capabilities.getMaxAnisotropy());
      skyPhotos.configure(config.skyWidth);
    } else scans.configure({ ...config.photo, color: 256, data: 256 }, 1);
    post.configure(config);
    if (config.reflectionScale === 0) water.releaseTarget();
    resolution.reset();
    governor.reset();
    applySize();
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
  };
  const onContextRestored = () => {
    contextLost = false;
    // Render-target contents are gone: bake the sky again. three re-uploads everything else.
    scans.reload();
    skyPhotos.reset();
    sky.invalidate();
    env.dirty = true;
    lastFrameAt = 0;
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const updateGlobals = () => {
    const g = globals;
    g[G.fx] = running('normalMaps') ? 1 : 0;
    g[G.fx + 1] = running('roughnessMaps') ? 1 : 0;
    g[G.fx + 2] = running('ambientOcclusion') ? 1 : 0;
    g[G.fx + 3] = running('subsurfaceScattering') ? 1 : 0;
    g[G.fx2] = running('proceduralNoise') ? 1 : 0;
    g[G.fx2 + 2] = time;
    g[G.sun] = sunDirection.x;
    g[G.sun + 1] = sunDirection.y;
    g[G.sun + 2] = sunDirection.z;
    const volumetric = running('volumetricLight');
    g[G.sun + 3] = volumetric ? 1 : 0;
    g[G.glow] = env.glowColor[0] * lightScale;
    g[G.glow + 1] = env.glowColor[1] * lightScale;
    g[G.glow + 2] = env.glowColor[2] * lightScale;
    g[G.glow + 3] = volumetric ? env.heightFog : 0;
    g[G.fog] = fogBase;
    g[G.fog + 1] = 0.09;
    g[G.fog + 2] = 1;
    const wind = Math.hypot(env.windX, env.windZ);
    g[G.fog + 3] = Math.min(1.2, 0.16 + wind * 0.075 + env.blizzard * 0.35);
    g[G.wind] = wind > 1e-3 ? env.windX / wind : 1;
    g[G.wind + 1] = wind > 1e-3 ? env.windZ / wind : 0;
    g[G.wind + 3] = env.glacier;
    for (let i = 0; i < 3; i++) {
      g[G.sky + i] = env.skyTint[i] * lightScale;
      g[G.key + i] = env.keyColor[i] * env.keyIntensity * lightScale;
    }
    g[G.sky + 3] = lightScale;
    g[G.key + 3] = env.night;
  };

  const updateLight = () => {
    sunDirection.set(env.keyDirection.x, env.keyDirection.y, env.keyDirection.z).normalize();
    moonDirectionAt(env.hour, moonRaw);
    moonDirection.set(moonRaw.x, moonRaw.y, moonRaw.z);
    const skyOn = running('hdriSky');
    sky.mesh.visible = skyOn;
    ambient.visible = !skyOn;
    scene.environmentIntensity = THREE.MathUtils.lerp(1.5, 1.15, skyPhotos.light.weight);
    if (skyOn) {
      scene.background = null;
      fog.color.setRGB(env.fogColor[0] * lightScale, env.fogColor[1] * lightScale, env.fogColor[2] * lightScale);
    } else {
      scene.background = flatBackground;
      fog.color.copy(flatBackground);
    }
    fog.near = env.fogNear;
    fog.far = env.fogFar;
    keyLight.update(camera, sunDirection, env.keyColor, env.keyIntensity * lightScale, running('softShadows'));
  };

  const applyShake = (dt: number) => {
    savedPosition.copy(camera.position);
    savedQuaternion.copy(camera.quaternion);
    if (shake <= 0.001) return;
    shakeTime += dt;
    const power = shake * shake;
    const t = shakeTime * 31;
    shakeEuler.set(
      power * 0.05 * Math.sin(t * 1.13 + 0.7) * Math.cos(t * 0.37),
      power * 0.045 * Math.sin(t * 0.91 + 2.1) * Math.cos(t * 0.53),
      power * 0.06 * Math.sin(t * 0.77 + 4.2),
    );
    camera.quaternion.multiply(shakeQuaternion.setFromEuler(shakeEuler));
    camera.position.y += power * 0.12 * Math.sin(t * 1.7);
    camera.position.x += power * 0.08 * Math.sin(t * 1.31 + 1);
    shake = Math.max(0, shake - dt * (0.8 + shake * 2.2));
  };

  const api: RenderApi = {
    renderer,
    scene,
    camera,
    materials: materials.library,
    sunDirection,
    get tier() {
      return tier;
    },
    async init() {
      // A run or the camp starts in its own light instead of drifting there.
      ctx.events.on('state:changed', ({ from, to }) => {
        if (from !== 'paused' && (to === 'run' || to === 'camp' || to === 'menu')) env.snap();
        if (from !== 'paused' && to === 'run') warmUp = true;
      });
      ctx.events.on('run:started', () => env.snap());
      if (params.get('rendertest')) {
        const { createTestScene } = await import('./testScene');
        testScene = createTestScene(ctx, api, env, params);
      }
    },
    setQuality(next) {
      if (next === tier && post.target) return;
      tier = next;
      applyTier();
    },
    setLayerEnabled(layer, on) {
      if (layers.get(layer) === on) return;
      layers.set(layer, on);
      if (layer === 'hdriSky' && on) sky.invalidate();
    },
    isLayerEnabled: running,
    setEnvironment(state: EnvironmentState) {
      if (testScene) return;
      if (snapEnvironment) env.snap();
      env.set(state);
    },
    createWater: (options) => water.create(options),
    spawnParticles(kind, position, opts) {
      if (running('particles')) particles.spawn(kind, position, opts);
    },
    setMotionBlur(amount) {
      blurTarget = THREE.MathUtils.clamp(amount, 0, 1);
    },
    setScreenEffect(kind, amount) {
      const value = THREE.MathUtils.clamp(Number.isFinite(amount) ? amount : 0, 0, 1);
      if (kind === 'lowHealth') moodTarget.x = value;
      else if (kind === 'cold') moodTarget.y = value;
      else if (kind === 'slowMo') moodTarget.z = value;
      else moodTarget.w = value;
    },
    addCameraShake(amount) {
      shake = Math.min(1, shake + Math.max(0, amount));
    },
    resize(nextWidth, nextHeight) {
      width = Math.max(1, nextWidth);
      height = Math.max(1, nextHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      applySize();
    },
    render(dt) {
      if (contextLost) return;
      if (!post.target) applyTier();
      if (dynamicResolution && dt > 0) {
        const now = performance.now();
        const cap = ctx.save.data.settings.fpsCap >= 60 ? 60 : 30;
        if (lastFrameAt > 0 && resolution.update(now - lastFrameAt, 1000 / cap)) applyInternalSize();
        lastFrameAt = now;
      } else lastFrameAt = 0;

      scans.update(renderer);
      renderer.info.reset();
      time = (time + dt) % 3600;
      testScene?.apply(dt);
      env.advance(dt);
      skyMoment.elevation = env.elevation;
      skyMoment.overcast = env.cover;
      skyMoment.night = env.night;
      skyMoment.level = env.skyLevel;
      skyPhotos.update(skyMoment, dt, env.jumped);
      // A jump ends when its sky is up, so a picture that is still loading also appears at once.
      if (skyPhotos.settled) env.jumped = false;
      env.blendSky(skyPhotos.light);
      blur = THREE.MathUtils.damp(blur, blurTarget, 6, dt);
      if (blurTarget === 0 && blur < 0.02) blur = 0;
      applyShake(dt);
      camera.updateMatrixWorld();
      // Low-lying fog follows the climb slowly instead of the camera's every move.
      const base = camera.position.y - 7;
      fogBase = fogBaseReady && Math.abs(base - fogBase) < 25 ? THREE.MathUtils.damp(fogBase, base, 0.6, dt) : base;
      fogBaseReady = true;
      globals[G.wind + 2] += dt * (0.7 + globals[G.fog + 3] * 0.8);

      updateLight();
      updateGlobals();
      sky.update(env, moonDirection, dt);
      particles.update(env, dt, running('particles'), camera.position);
      fire.update(dt, camera, smoke);
      // The world gives the low tier no point light at its fires.
      const firelight = tier === 'low' ? fire.heat.strength : 0;
      globals[G.fire] = fire.heat.at.x;
      globals[G.fire + 1] = fire.heat.at.y + 0.9;
      globals[G.fire + 2] = fire.heat.at.z;
      globals[G.fire + 3] = firelight * 8 * (0.88 + 0.08 * Math.sin(time * 11) + 0.06 * Math.sin(time * 17.3));
      // Play time may stand still during a hit stop; moods go on.
      updateMood(Math.max(dt, 1 / 120));
      if (running('hdriSky')) {
        sky.bake(renderer, env, dt, skyPhotos);
        scene.environment = sky.environment;
      } else scene.environment = null;

      const target = post.target!;
      const beforeCalls = renderer.info.render.calls;
      const beforeTriangles = renderer.info.render.triangles;
      if (running('planarReflection') && !resolution.overloaded && !governor.resting && water.wantsMirror) {
        const scale = config.reflectionScale;
        water.renderMirror(
          renderer,
          scene,
          camera,
          Math.max(1, Math.round(target.width * scale)),
          Math.max(1, Math.round(target.height * scale)),
          Math.max(40, config.reflectionFar * governor.reach),
          bufferType,
          dt,
          mirrorHidden,
        );
      } else water.disableMirror();
      const mirrorCalls = renderer.info.render.calls - beforeCalls;
      const mirrorTriangles = renderer.info.render.triangles - beforeTriangles;

      water.beginCollect();
      renderer.setRenderTarget(target);
      if (warmUp) {
        warmUp = false;
        renderer.compile(scene, camera);
      }
      renderer.clear();
      renderer.render(scene, camera);
      water.endCollect();

      postSettings.shafts = running('volumetricLight') && config.shaftTaps > 0;
      postSettings.occlusion = running('ambientOcclusion') && config.screenSpaceAO && !resolution.overloaded;
      postSettings.blur = running('motionBlur') ? blur : 0;
      postSettings.grade = running('colorGrade');
      postSettings.beams = postSettings.shafts && config.beamSteps > 0 ? keyLight.beamSource(beamSource) : null;
      post.render(renderer, camera, env, sunDirection, postSettings, dt);

      camera.position.copy(savedPosition);
      camera.quaternion.copy(savedQuaternion);
      camera.updateMatrixWorld();
      testScene?.restore();
      // Whoever wants blur asks for it every frame, so it cannot stay on after they stop.
      blurTarget = 0;

      const info = renderer.info;
      stats.drawCalls = info.render.calls;
      stats.triangles = info.render.triangles;
      stats.geometries = info.memory.geometries;
      stats.textures = info.memory.textures;
      governor.update(dt, stats, mirrorCalls, mirrorTriangles, PERF_BUDGET[tier]);
    },
    getStats() {
      return { ...stats, pixelRatio: canvasRatio * resolution.scale, tier };
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      water.dispose();
      particles.dispose();
      fire.dispose();
      sky.dispose();
      skyPhotos.dispose();
      scans.dispose();
      keyLight.dispose();
      post.dispose();
      materials.dispose();
      detail.value.dispose();
      renderer.dispose();
    },
  };
  return api;
}
