/**
 * The eight creatures. `system.ts` decides what they do (no rendering, unit tested),
 * `figures/` builds and animates their bodies, and this file joins both to the game.
 */
import * as THREE from 'three';
import type { CreatureKind, CreaturesApi, GameContext, QualityTier } from '../core/types';
import type { Creature } from './creature';
import { Figure, createCoat, createGeometry, figureData, type Detail } from './figures';
import { BOSS_NAME_KEY } from './boss';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { smoothNoise } from './figures/sculpt';
import { createCreatureMaterials, type CreatureMaterials } from './figures/surface';
import { MarkerPool } from './markers';
import { CreatureSystem, type CreatureHost } from './system';

/**
 * What each tier can afford: how far bodies appear and how many (nearest first), how many of
 * those use the detailed mesh within `detail` metres, and how many cast a shadow within `shadow`.
 */
const VIEW: Record<QualityTier, { show: number; max: number; near: number; detail: number; shadows: number; shadow: number; furred: number; shells: number }> = {
  low: { show: 70, max: 6, near: 1, detail: 14, shadows: 2, shadow: 14, furred: 0, shells: 0 },
  medium: { show: 90, max: 8, near: 2, detail: 18, shadows: 3, shadow: 24, furred: 1, shells: 3 },
  high: { show: 105, max: 12, near: 3, detail: 24, shadows: 4, shadow: 36, furred: 2, shells: 4 },
};
const EVENT = {
  spawned: 'creature:spawned',
  alert: 'creature:alert',
  attack: 'creature:attack',
} as const;
const BOSS_SCALE = 1.12;
/** The jaw is the sixth joint of both the four-legged and the two-legged bodies. */
const JAW = 5;
/** Fur layers are drawn within this many metres. */
const FUR_DISTANCE = 13;
const HAND_L = 8;
const HAND_R = 11;

export function createCreatures(ctx: GameContext): CreaturesApi {
  const root = new THREE.Group();
  root.name = 'creatures';

  const particleAt = new THREE.Vector3();
  const particleOptions = { count: 8, scale: 1 };
  const impulse = new THREE.Vector3();

  const host: CreatureHost = {
    get now() {
      return ctx.clock.now;
    },
    get seed() {
      return ctx.gameplay.run?.plan.seed ?? ctx.debug.seed ?? 1;
    },
    get heroPosition() {
      return ctx.player.position;
    },
    get heroVelocity() {
      return ctx.player.velocity;
    },
    get heroSprinting() {
      return ctx.player.state === 'sprint';
    },
    get heroInvulnerable() {
      return ctx.player.invulnerable;
    },
    get heroDown() {
      return ctx.flow.state !== 'run' || (ctx.gameplay.run?.down ?? false);
    },
    get minZ() {
      return ctx.world.bounds.minZ;
    },
    get maxZ() {
      return ctx.world.bounds.maxZ;
    },
    get halfWidth() {
      return ctx.world.bounds.halfWidth;
    },
    heightAt: (x, z) => ctx.world.heightAt(x, z),
    waterDepthAt: (x, z) => ctx.world.waterDepthAt(x, z),
    pathCenterX: (z) => ctx.world.pathCenterX(z),
    resolveCollision: (position, radius) => ctx.world.resolveCollision(position, radius),
    damage: (amount, kind, from) => ctx.gameplay.damagePlayer(amount, kind, from),
    impulse(x, y, z) {
      ctx.player.applyImpulse(impulse.set(x, y, z));
    },
    emit(type, c, damage) {
      if (type === 'hit') ctx.events.emit('creature:hit', { kind: c.kind, position: c.position, damage });
      else if (type === 'died') ctx.events.emit('creature:died', { kind: c.kind, position: c.position.clone() });
      else ctx.events.emit(EVENT[type], { kind: c.kind, position: c.position });
    },
    particles(kind, x, y, z, count, scale) {
      // Nothing is drawn for creatures the camera cannot make out.
      if (Math.hypot(x - ctx.player.position.x, z - ctx.player.position.z) > 60) return;
      particleOptions.count = count;
      particleOptions.scale = scale;
      ctx.render.spawnParticles(kind, particleAt.set(x, y, z), particleOptions);
    },
    shake(amount, x, z) {
      const near = 1 - Math.hypot(x - ctx.player.position.x, z - ctx.player.position.z) / 30;
      if (near > 0) ctx.render.addCameraShake(amount * near);
    },
    onBridge(x, z) {
      for (const f of ctx.world.features) {
        if (f.kind !== 'bridge') continue;
        const dx = x - f.position.x;
        const dz = z - f.position.z;
        const s = Math.sin(f.heading ?? 0);
        const c = Math.cos(f.heading ?? 0);
        if (Math.abs(dx * s + dz * c) < f.radius + 1.2 && Math.abs(dx * c - dz * s) < 2.4) return true;
      }
      return false;
    },
    perfectDodge(c) {
      ctx.events.emit('thrill:nearMiss', { source: c.kind, position: c.position.clone() });
    },
    bossMoment(kind, c, seconds) {
      ctx.events.emit('thrill:cinematic', { kind, target: c.position.clone(), seconds, titleKey: BOSS_NAME_KEY });
    },
  };
  const system = new CreatureSystem(host);

  // ------------------------------------------------------------ bodies

  let materials: CreatureMaterials | null = null;
  let boulderMaterial: THREE.Material | null = null;
  let boulderGeometry: THREE.BufferGeometry | null = null;
  let markers: MarkerPool | null = null;
  let tier: QualityTier | null = null;
  const boulders: THREE.Mesh[] = [];
  const geometries: Record<Detail, Map<CreatureKind, THREE.BufferGeometry>> = { near: new Map(), far: new Map() };
  const coats = new Map<CreatureKind, THREE.InstancedBufferGeometry>();
  const figures = new Map<Creature, Figure>();
  const spare = new Map<CreatureKind, Figure[]>();
  let frame = 0;
  let waitingTime = 0;
  let snowfall = 0;
  const breathAt = new THREE.Vector3();
  const breathWay = new THREE.Vector3();

  const geometryOf = (kind: CreatureKind, forTier: QualityTier, detail: Detail) => {
    let geometry = geometries[detail].get(kind);
    if (!geometry) {
      geometry = createGeometry(figureData(kind, forTier, detail));
      geometries[detail].set(kind, geometry);
    }
    return geometry;
  };

  const coatOf = (kind: CreatureKind, forTier: QualityTier) => {
    let coat = coats.get(kind);
    if (!coat) {
      coat = createCoat(geometryOf(kind, forTier, 'far'));
      coats.set(kind, coat);
    }
    return coat;
  };

  const release = (c: Creature, figure: Figure) => {
    figure.rig.mesh.visible = false;
    figures.delete(c);
    const list = spare.get(c.kind);
    if (list) list.push(figure);
    else spare.set(c.kind, [figure]);
  };

  const releaseRemoved = (figure: Figure, c: Creature) => {
    if (c.removed) release(c, figure);
  };

  /** Drops every body, geometry and material. The numbers behind them stay cached for the next run. */
  const dropBodies = () => {
    for (const figure of figures.values()) figure.dispose();
    for (const list of spare.values()) for (const figure of list) figure.dispose();
    figures.clear();
    spare.clear();
    for (const coat of coats.values()) coat.dispose();
    coats.clear();
    for (const map of [geometries.near, geometries.far]) {
      for (const geometry of map.values()) geometry.dispose();
      map.clear();
    }
    materials?.dispose();
    materials = null;
    for (const mesh of boulders) root.remove(mesh);
    boulders.length = 0;
    boulderGeometry?.dispose();
    boulderGeometry = null;
    boulderMaterial?.dispose();
    boulderMaterial = null;
    markers?.clear();
  };

  const acquire = (c: Creature, forTier: QualityTier): Figure => {
    materials ??= createCreatureMaterials(ctx.render.materials, VIEW[forTier].shells);
    const figure = spare.get(c.kind)?.pop() ?? new Figure(c.kind, figureData(c.kind, forTier, 'far'), geometryOf(c.kind, forTier, 'far'), materials);
    if (!figure.rig.mesh.parent) root.add(figure.rig.mesh);
    figure.rig.mesh.visible = true;
    figures.set(c, figure);
    return figure;
  };

  const slopeUnder = (c: Creature) => {
    if (c.kind === 'wraith' || c.kind === 'yeti' || c.kind === 'guardian') return 0;
    const l = c.def.halfLength;
    const x = Math.sin(c.heading) * l;
    const z = Math.cos(c.heading) * l;
    const p = c.position;
    return Math.atan2(ctx.world.heightAt(p.x + x, p.z + z) - ctx.world.heightAt(p.x - x, p.z - z), l * 2);
  };

  const buildBoulder = () => {
    const geometry = mergeVertices(new THREE.IcosahedronGeometry(0.62, 4).deleteAttribute('uv').deleteAttribute('normal'));
    const p = geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      // Split along a few planes like glacier ice, then roughened.
      let k = 0.86 + 0.42 * smoothNoise(x * 2.6 + 11, y * 2.6 + 5, z * 2.6 + 7) + 0.09 * smoothNoise(x * 11 + 3, y * 11 + 9, z * 11 + 1);
      for (let f = 0; f < 9; f++) {
        const up = 1 - (2 * f + 1) / 9;
        const flat = Math.sqrt(1 - up * up);
        const along = (x * Math.cos(f * 2.4) * flat + y * up + z * Math.sin(f * 2.4) * flat) / 0.62;
        if (along > 0.1) k = Math.min(k, (0.74 + 0.05 * (f % 3)) / along);
      }
      p.setXYZ(i, x * k, y * k, z * k);
    }
    geometry.computeVertexNormals();
    return geometry;
  };

  const boulderMesh = (i: number) => {
    boulderGeometry ??= buildBoulder();
    boulderMaterial ??= ctx.render.materials.standard({ color: 0x9cc8de, roughness: 0.18, emissive: 0x0d2a3a, emissiveIntensity: 0.7 });
    while (boulders.length <= i) {
      const mesh = new THREE.Mesh(boulderGeometry, boulderMaterial);
      mesh.castShadow = true;
      mesh.name = 'creature:boulder';
      root.add(mesh);
      boulders.push(mesh);
    }
    return boulders[i];
  };

  const showBody = (c: Creature, dt: number, view: (typeof VIEW)[QualityTier]) => {
    let figure = figures.get(c);
    let rank = 0;
    for (const other of system.live) if (other.distance < c.distance) rank++;
    if (c.removed || rank >= view.max || c.distance > view.show + (figure ? 6 : 0)) {
      if (figure) release(c, figure);
      return;
    }
    figure ??= acquire(c, tier as QualityTier);
    // Distant bodies animate every other frame.
    const far = c.distance > 45;
    if (far && (frame + c.id) % 2 === 0) return;
    const mesh = figure.rig.mesh;
    const shadow = c.kind !== 'wraith' && rank < view.shadows && c.distance < view.shadow;
    const detail: Detail = rank < view.near && c.distance < view.detail ? 'near' : 'far';
    if (mesh.userData.detail !== detail) {
      mesh.userData.detail = detail;
      mesh.geometry = geometryOf(c.kind, tier as QualityTier, detail);
    }
    const furry = c.kind !== 'wraith' && c.kind !== 'guardian' && c.kind !== 'crawler';
    const shells = furry && detail === 'near' && rank < view.furred && c.distance < FUR_DISTANCE ? view.shells : 0;
    if (c.kind !== 'wraith' && detail === 'near') {
      figure.rig.wear(coatOf(c.kind, tier as QualityTier));
      mesh.castShadow = false;
      figure.rig.coat!.castShadow = shadow;
    } else {
      figure.rig.wear(null);
      mesh.castShadow = shadow;
    }
    figure.update(c, far ? dt * 2 : dt, slopeUnder(c), c.boss ? BOSS_SCALE : 1, c.kind === 'yeti' ? Math.max(0.75, snowfall) : c.kind === 'wraith' || c.kind === 'crawler' ? 0 : snowfall, shells);
    if (!far) breathe(c, figure, dt);
  };

  /** Vapour from the mouth in cold air: with each breath, faster in a fight. */
  const breathe = (c: Creature, figure: Figure, dt: number) => {
    if (c.kind === 'wraith' || c.kind === 'guardian' || c.kind === 'crawler' || c.state === 'dead' || c.distance > 22) return;
    figure.breath -= dt;
    if (figure.breath > 0 || ctx.world.weather.temperature > (c.kind === 'yeti' ? 40 : 6)) return;
    figure.breath = c.state === 'alert' || c.state === 'warn' || c.state === 'windup' ? 0.16 : c.alerted ? 1.1 : 2.4;
    const jaw = figure.rig.bones[JAW].matrixWorld.elements;
    const reach = c.kind === 'yeti' ? 0.25 : c.kind === 'bear' || c.kind === 'yak' ? 0.4 : 0.25;
    const [x, z] = [Math.sin(c.heading), Math.cos(c.heading)];
    breathAt.set(jaw[12] + x * reach, jaw[13], jaw[14] + z * reach);
    breathWay.set(x, 0.25, z);
    ctx.render.spawnParticles('snowPuff', breathAt, { count: 2, scale: c.kind === 'yeti' ? 0.55 : c.kind === 'bear' || c.kind === 'yak' ? 0.4 : 0.22, direction: breathWay });
  };

  /** What the hour and the weather do to every coat. */
  const readSky = (dt: number) => {
    const { world } = ctx;
    // The haze tells how dark it is, whatever the hour and the weather.
    const haze = (ctx.render.scene.fog as THREE.Fog | null)?.color;
    const light = haze ? haze.r * 0.3 + haze.g * 0.55 + haze.b * 0.15 : 0.5;
    const night = 1 - Math.min(1, Math.max(0, (light - 0.03) / 0.2));
    const kind = world.weather.kind;
    const storm = kind === 'blizzard' ? world.weather.intensity : 0;
    if (materials) {
      const k = 0.16 + 0.95 * night + 0.35 * storm * (1 - night);
      materials.rim.setRGB(0.62 * k, 0.78 * k, 1.0 * k);
    }
    const lying = kind === 'blizzard' ? 0.75 : kind === 'snow' ? 0.55 * world.weather.intensity : 0;
    snowfall += (lying - snowfall) * Math.min(1, dt * 0.15);
  };

  const showMarker = (c: Creature) => {
    const def = c.attack;
    if (!markers || !def || def.marker === 'none' || c.distance > 45) return;
    if (c.state === 'windup' || c.state === 'travel') {
      const total = c.stateSpan + (c.state === 'windup' ? def.travel : 0);
      const progress = c.state === 'windup' ? c.stateTime / total : 1;
      const arc = def.marker === 'cone' ? def.arc : Math.PI;
      markers.show(c.id, c.aimX, c.aimZ, c.heading, def.reach, arc, Math.min(1, progress), def.heavy ? 1 : 0.55);
    } else if (c.state === 'active' && (def.id === 'slam' || def.id === 'leapSlam' || def.id === 'roar')) {
      markers.show(c.id, c.aimX, c.aimZ, c.heading, def.reach, Math.PI, 1, 1, c.stateTime / def.active);
    }
  };

  const showBoulders = () => {
    let used = 0;
    for (let i = 0; i < system.boulders.length; i++) {
      const b = system.boulders[i];
      if (!b.active) continue;
      const mesh = boulderMesh(used++);
      mesh.visible = true;
      mesh.position.set(b.x, b.y, b.z);
      mesh.rotation.set(b.t * 5, b.t * 2, 0);
      markers?.show(10_000_000 + i, b.toX, b.toZ, 0, 2.2, Math.PI, 0.5 + (0.5 * b.t) / b.span);
    }
    // The block still in the yeti's hands.
    for (const c of system.live) {
      if (c.state !== 'windup' || (c.attack?.id !== 'boulder' && c.attack?.id !== 'volley')) continue;
      const figure = figures.get(c);
      const t = c.stateTime / c.stateSpan;
      if (!figure || t < 0.22) continue;
      figure.rig.mesh.updateMatrixWorld();
      const left = figure.rig.bones[HAND_L].matrixWorld.elements;
      const right = figure.rig.bones[HAND_R].matrixWorld.elements;
      const mesh = boulderMesh(used++);
      mesh.visible = true;
      const up = 0.25 + 0.45 * Math.min(1, (t - 0.22) * 3);
      mesh.position.set((left[12] + right[12]) / 2, (left[13] + right[13]) / 2 + up, (left[14] + right[14]) / 2);
      mesh.rotation.set(0.4, c.heading, 0.2);
    }
    for (let i = used; i < boulders.length; i++) boulders[i].visible = false;
  };

  const draw = (dt: number) => {
    frame++;
    if (tier !== ctx.render.tier) {
      if (tier !== null) dropBodies();
      tier = ctx.render.tier;
    }
    const view = VIEW[tier];
    readSky(dt);
    // Bodies of creatures that were removed quietly go back to the pool.
    figures.forEach(releaseRemoved);
    for (const c of system.live) showBody(c, dt, view);
    for (const c of system.dying) showBody(c, dt, view);
    if (!markers) markers = new MarkerPool(root, host.heightAt);
    markers.begin();
    for (const c of system.live) showMarker(c);
    showBoulders();
    markers.end(dt);
  };

  // ------------------------------------------------------------ module

  const api: CreaturesApi = {
    async init() {
      ctx.render.scene.add(root);
      ctx.events.on('item:collected', (item) => {
        if (item.kind === 'relic') system.relicTaken(item.position);
      });
      ctx.events.on('player:dodge', () => system.heroDodged());
      // Development only: loaded on request, so it adds nothing to the normal game.
      if (typeof location !== 'undefined' && /[?&]creature(test|attack)=/.test(location.search)) {
        const { installCreatureTools } = await import('./debugTools');
        installCreatureTools(ctx, system);
      }
    },
    spawn(kind, position, opts) {
      // Sculpt now, while the run is loading, instead of when the creature comes into view.
      figureData(kind, ctx.render.tier);
      figureData(kind, ctx.render.tier, 'far');
      return system.spawn(kind, position, opts?.difficulty ?? 0, opts?.boss === true);
    },
    list: () => system.live,
    damageInArc: (origin, direction, range, arc, damage) => system.damageInArc(origin, direction, range, arc, damage),
    scare: (position, radius, seconds) => system.scare(position, radius, seconds),
    setLantern: (on, radius) => system.setLantern(on, radius),
    clear() {
      system.clear();
      dropBodies();
      waitingTime = 0;
    },
    update(dt) {
      const state = ctx.flow.state;
      if (state === 'run') {
        waitingTime = 0;
        system.update(dt);
      } else {
        // The run is over: they finish stepping back from the fallen hero, then just breathe.
        waitingTime += dt;
        if (waitingTime < 6) system.update(dt);
        else for (const c of system.live) {
          c.age += dt;
          c.speed = 0;
        }
      }
      draw(dt);
    },
    dispose() {
      system.clear();
      dropBodies();
      markers?.dispose();
      markers = null;
      ctx.render.scene.remove(root);
    },
  };
  return api;
}
