/**
 * The game's renderer: owns the WebGL context, sky, key light, materials,
 * water, particles and post chain, and decides per tier what runs.
 *
 * Frame: [environment bake step] -> [mirror pass] -> [shadows] -> scene -> [aux
 * pass] -> composite. Brackets run only when needed.
 *
 * The canvas keeps the screen's resolution (up to a limit per tier); the scene is drawn at
 * the size `AutoQuality` allows and enlarged with a sharpening filter in the composite.
 */
import * as THREE from 'three';
import { PERF_BUDGET } from '../core/constants';
import { isPhoneOrTablet } from '../core/quality';
import { REALISM_LAYERS, type EnvironmentState, type GameContext, type QualityTier, type RealismLayer, type RenderApi, type RenderStats } from '../core/types';
import { createDetailTexture } from './detailTextures';
import { updateAmbient } from './ambient';
import { AutoQuality, internalSize, OUTPUT_BUDGET, sizeFor, type Settled } from './autoQuality';
import { EnvironmentModel } from './environment';
import { FireSystem } from './fire';
import { GpuClock, RefreshWatch } from './frameClock';
import { createMaterialSystem } from './materials';
import { MirrorGovernor } from './mirrorGovernor';
import { ParticleSystem } from './particles';
import { PostChain, type BeamSource, type PostSettings } from './post';
import { PhotoTextures } from './photoTextures';
import { drawEverything, SceneCare, sortSolid } from './sceneCare';
import { G, globals, installShaderPatches, isLite, setLiteShaders } from './shared';
import { KeyLightSystem } from './shadows';
import { SkySystem } from './sky';
import { SkyPhotos } from './skyPhotos';
import { moonDirectionAt } from './sun';
import { LAYER_MODES, TIERS } from './tiers';
import { WaterSystem } from './water';

const FLAT_SKY = 0x9fc4e8;
/** Raise when a tier's cost changes much: what a device settled on before no longer holds. */
const SETTLED_VERSION = 1;

interface SavedQuality {
  device: string;
  settled: Settled | null;
}

export function createRender(ctx: GameContext, canvas: HTMLCanvasElement): RenderApi {
  installShaderPatches();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  // Drawn when due, by the main pass only.
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setOpaqueSort(sortSolid);

  const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  const floatTargets =
    params.get('ldr') !== '1' && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
  const bufferType: THREE.TextureDataType = floatTargets ? THREE.HalfFloatType : THREE.UnsignedByteType;
  /** Without float targets, scene light is scaled down to fit 0..1 and scaled back in the composite. */
  const lightScale = floatTargets ? 1 : 0.4;

  const scene = new THREE.Scene();
  // Once per frame by hand; three would do it again for the mirror.
  scene.matrixWorldAutoUpdate = false;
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
  const fire = new FireSystem(ctx);
  const post = new PostChain(bufferType, detail, floatTargets && renderer.extensions.has('EXT_color_buffer_float'));
  const water = new WaterSystem(materials, groundAt);
  scene.add(sky.mesh);
  for (const object of particles.objects) scene.add(object);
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
  const phone = isPhoneOrTablet();
  const quality = new AutoQuality(phone);
  const refresh = new RefreshWatch();
  const gpu = new GpuClock(renderer.getContext() as WebGL2RenderingContext);
  const care = new SceneCare();
  /** The tier was changed and its resources still have to follow. */
  let tierDue = true;
  let shadowClock = 0;
  let mirrorClock = 0;
  let careClock = 0;
  /** Screenshots: apply every environment change at once instead of easing into it. */
  const snapEnvironment = ctx.debug.enabled && params.get('snap') === '1';
  // Automated checks need the same picture every time.
  const measuring = params.has('dynres') ? params.get('dynres') === '1' : !ctx.debug.enabled;
  let lastFrameAt = 0;
  let contextLost = false;
  /** Set while a new scene is prepared behind the loading screen. */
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
  const lampAt = new THREE.Vector3();
  const moodTarget = new THREE.Vector4(0, 0, 0, 0);
  let beat = 0;
  const beamSource: BeamSource = { map: null as unknown as THREE.Texture, near: new THREE.Matrix4(), far: new THREE.Matrix4() };
  const postSettings: PostSettings = {
    shafts: false,
    occlusion: false,
    blur: 0,
    grade: true,
    bloom: true,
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
  /** A mirror drawn every other frame may take twice what is left in the budget. */
  const mirrorBudget = { drawCalls: 0, triangles: 0 };

  const applySize = () => {
    const ratio = window.devicePixelRatio || 1;
    const size = internalSize(width, height, ratio, quality.budget, quality.level);
    const output = sizeFor(width, height, ratio, OUTPUT_BUDGET[tier][phone ? 'phone' : 'desktop']);
    // Setting the size throws the canvas' memory away even when nothing changed.
    renderer.getDrawingBufferSize(drawingSize);
    if (Math.abs(drawingSize.x - output.width) > 1 || Math.abs(drawingSize.y - output.height) > 1) renderer.setDrawingBufferSize(width, height, output.ratio);
    post.resize(size.width, size.height);
    stats.pixelRatio = size.ratio;
    stats.width = size.width;
    stats.height = size.height;
  };

  const applyExtras = () => {
    const less = !quality.runs('particles');
    particles.setCapacity(config.burstParticles >> (less ? 1 : 0), config.ambientParticles >> (less ? 1 : 0), config.wisps * (less ? 0.5 : 1));
    keyLight.setReach(quality.runs('shadows') ? 1 : 0.7);
    post.setSamples(quality.runs('samples') ? config.samples : config.samples > 2 ? 2 : 0);
    shadowClock = 0;
  };

  const applyTier = () => {
    tierDue = false;
    config = TIERS[tier];
    const relit = setLiteShaders(config.surfaces === 'lite');
    keyLight.configure(config.shadow);
    materials.setSurfaces(config.surfaces);
    // What is on screen already was built for the other lighting.
    if (relit) care.rebuild(scene);
    care.scan(scene);
    sky.configure(config.env);
    const anisotropy = Math.min(config.anisotropy, renderer.capabilities.getMaxAnisotropy());
    if (detail.value.anisotropy !== anisotropy) {
      detail.value.anisotropy = anisotropy;
      detail.value.needsUpdate = true;
    }
    // `procedural=1` keeps the generated surfaces and sky, to compare or to test the fallback.
    if (params.get('procedural') !== '1') {
      scans.configure(config.photo, renderer.capabilities.getMaxAnisotropy());
      skyPhotos.configure(config.skyWidth);
    } else scans.configure({ ...config.photo, color: 256, data: 256 }, 1);
    post.configure(config);
    if (config.reflectionScale === 0) water.releaseTarget();
    governor.reset();
    const spare = 1 + 0.25 * (config.mirrorEvery - 1);
    mirrorBudget.drawCalls = PERF_BUDGET[tier].drawCalls * spare;
    mirrorBudget.triangles = PERF_BUDGET[tier].triangles * spare;
    gpu.reset();
    applyExtras();
    applySize();
  };

  const useTier = (next: QualityTier) => {
    tier = next;
    stats.tier = next;
    tierDue = true;
    ctx.events.emit('render:tierChanged', { tier, auto: quality.auto });
  };

  // What this device settled on, so the next launch starts there.
  let device = '';
  const slot = () => ctx.save.module<SavedQuality>('render', { device: '', settled: null });
  const deviceName = () => {
    if (device) return device;
    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const chip = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const { width: w = 0, height: h = 0 } = typeof screen === 'undefined' ? {} : screen;
    return (device = `${SETTLED_VERSION}|${chip}|${Math.max(w, h)}x${Math.min(w, h)}`);
  };
  const remember = () => {
    if (!measuring || !quality.auto) return;
    const saved = slot();
    const settled = quality.settled();
    if (saved.device === deviceName() && JSON.stringify(saved.settled) === JSON.stringify(settled)) return;
    saved.device = deviceName();
    saved.settled = settled;
    ctx.save.commit();
  };

  /** Feeds the last frame's timing to the governor and does what it says. Only while the game moves. */
  const govern = () => {
    const now = performance.now();
    const unhurried = refresh.take();
    const { state } = ctx.flow;
    if (!measuring || (state !== 'run' && state !== 'camp' && state !== 'menu') || document.hidden) {
      lastFrameAt = 0;
      return;
    }
    const since = lastFrameAt;
    lastFrameAt = now;
    if (since === 0) {
      quality.settle(1);
      return;
    }
    timing.frameMs = now - since;
    timing.targetMs = 1000 / (ctx.save.data.settings.fpsCap >= 60 ? 60 : 30);
    timing.scriptMs = ctx.perf?.sample.scriptMs ?? 0;
    timing.gpuMs = gpu.ms;
    timing.unhurried = unhurried;
    const change = quality.frame(timing);
    if (change === 'none') return;
    gpu.reset();
    if (change === 'resolution') applySize();
    else if (change === 'extras') applyExtras();
    else {
      useTier(quality.tier);
      applyTier();
      remember();
    }
  };
  const timing = { frameMs: 0, targetMs: 33, scriptMs: 0, gpuMs: 0, unhurried: false };

  /**
   * Everything a new scene needs is compiled, uploaded and drawn once while the loading
   * screen is still up. Costs one long frame there instead of a stutter at every first sight.
   */
  const prepareScene = () => {
    if (contextLost) return;
    warmUp = true;
    try {
      api.render(0);
    } catch (error) {
      console.warn('[render] could not prepare the scene ahead', error);
    } finally {
      warmUp = false;
    }
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
  };
  const onContextRestored = () => {
    contextLost = false;
    gpu.reset(true);
    shadowClock = 0;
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
    scene.environmentIntensity = THREE.MathUtils.lerp(1.5, THREE.MathUtils.lerp(0.82, 1.02, THREE.MathUtils.smoothstep(env.elevation, 0.2, 0.5)), skyPhotos.light.weight);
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
      if (measuring) refresh.start();
      ctx.events.on('state:changed', ({ from, to }) => {
        // The next scene is about to be built: the cheap moment for a tier change.
        if (to === 'boot' && quality.takePending()) useTier(quality.tier);
        if (to !== 'run') remember();
        lastFrameAt = 0;
        if (to !== 'run' && to !== 'camp' && to !== 'menu') return;
        const size = quality.level;
        quality.enter(to === 'run' ? 'run' : 'camp');
        if (quality.level !== size) applySize();
        // A resumed or revived run, or the step from menu to camp, shows what was there before.
        if (from !== 'boot') return;
        env.snap();
        prepareScene();
        env.snap();
      });
      ctx.events.on('run:started', () => env.snap());
      if (params.get('rendertest')) {
        const { createTestScene } = await import('./testScene');
        testScene = createTestScene(ctx, api, env, params);
      }
    },
    setQuality(next) {
      if (next === tier && quality.tier === next && post.target) return;
      quality.setTier(next);
      // `floor=1` shows a tier as it looks when a device cannot keep up.
      if (ctx.debug.enabled && params.get('floor') === '1') quality.pin(99, 99);
      useTier(next);
    },
    setAutoQuality(on) {
      if (quality.auto === on) return;
      quality.auto = on;
      const saved = on && measuring ? slot() : null;
      if (saved?.settled && saved.device === deviceName() && saved.settled.tier in TIERS) quality.restore(saved.settled);
      if (quality.tier !== tier) useTier(quality.tier);
      else ctx.events.emit('render:tierChanged', { tier, auto: on });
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
      // Only real speed blurs: a sprint or a fall. Walking and standing stay sharp.
      blurTarget = THREE.MathUtils.smoothstep(amount, 0.6, 1);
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
      if (tierDue) applyTier();
      else applySize();
    },
    render(dt) {
      if (contextLost) return;
      if (!warmUp) govern();
      if (tierDue) applyTier();
      gpu.begin();

      const { state } = ctx.flow;
      // One upload per frame while playing: a sky picture or a file of a surface, not both.
      if (!skyPhotos.upload(renderer)) scans.update(renderer, state === 'run');
      // Behind the loading screen everything that has been decoded goes up at once.
      if (warmUp) for (let i = 0; i < 12; i++) scans.update(renderer);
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
      if (warmUp || --careClock <= 0) {
        careClock = 90;
        care.scan(scene);
      }
      scene.updateMatrixWorld();
      care.updateLamp(camera, lightScale);
      // The world gives the low tier no point light at its fires; one built for a higher tier counts as the lamp.
      const lit = care.lamp !== null && fire.heat.at.distanceToSquared(lampAt.setFromMatrixPosition(care.lamp.matrixWorld)) < 9;
      const firelight = isLite() && !lit ? fire.glow : 0;
      lampAt.copy(fire.heat.at).setY(fire.heat.at.y + 0.9).applyMatrix4(camera.matrixWorldInverse);
      globals[G.fire] = lampAt.x;
      globals[G.fire + 1] = lampAt.y;
      globals[G.fire + 2] = lampAt.z;
      globals[G.fire + 3] = firelight * 8 * (0.88 + 0.08 * Math.sin(time * 11) + 0.06 * Math.sin(time * 17.3));
      // Play time may stand still during a hit stop; moods go on.
      updateMood(Math.max(dt, 1 / 120));
      if (running('hdriSky')) {
        sky.bake(renderer, env, dt, skyPhotos);
        // The low tier's materials work the sky's light out themselves; only ice and water reflect the map.
        scene.environment = isLite() ? null : sky.environment;
        if (isLite()) materials.setReflections(sky.environment, scene.environmentIntensity);
        else materials.setReflections(null, 1);
      } else {
        scene.environment = null;
        materials.setReflections(null, 1);
      }
      updateAmbient(env, sunDirection.y, sky.hazeFalloff, sky.veil, scene.environmentIntensity, lightScale, running('hdriSky'));

      const target = post.target!;
      const beforeCalls = renderer.info.render.calls;
      const beforeTriangles = renderer.info.render.triangles;
      if (running('planarReflection') && quality.runs('mirror') && !governor.resting && water.wantsMirror) {
        // Between two updates the old picture stays, with the matrix it was drawn with.
        if (mirrorClock++ % config.mirrorEvery === 0) {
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
        }
      } else water.disableMirror();
      const mirrorCalls = renderer.info.render.calls - beforeCalls;
      const mirrorTriangles = renderer.info.render.triangles - beforeTriangles;

      water.beginCollect();
      renderer.setRenderTarget(target);
      if (warmUp) {
        renderer.compile(scene, camera);
        renderer.shadowMap.needsUpdate = true;
        drawEverything(renderer, scene, camera, target);
        renderer.setRenderTarget(target);
        shadowClock = 0;
      }
      if (--shadowClock <= 0) {
        shadowClock = config.shadowEvery + (quality.runs('shadows') ? 0 : 1);
        renderer.shadowMap.needsUpdate = true;
      }
      renderer.clear();
      renderer.render(scene, camera);
      water.endCollect();

      postSettings.shafts = running('volumetricLight') && config.shaftTaps > 0 && quality.runs('beams');
      postSettings.occlusion = running('ambientOcclusion') && config.screenSpaceAO && quality.runs('occlusion');
      postSettings.bloom = quality.runs('bloom');
      postSettings.blur = running('motionBlur') ? blur : 0;
      postSettings.grade = running('colorGrade');
      postSettings.beams = postSettings.shafts && config.beamSteps > 0 ? keyLight.beamSource(beamSource) : null;
      post.render(renderer, camera, env, sunDirection, postSettings, dt);
      gpu.end();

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
      governor.update(dt, stats, mirrorCalls, mirrorTriangles, mirrorBudget);
    },
    getStats() {
      return { ...stats, tier, auto: quality.auto };
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      refresh.stop();
      care.dispose();
      water.dispose();
      particles.dispose();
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
