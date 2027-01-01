/**
 * The eight creatures. `system.ts` decides what they do (no rendering, unit tested),
 * `figures/` builds and animates their bodies, and this file joins both to the game.
 */
import * as THREE from 'three';
import type { CreatureKind, CreaturesApi, GameContext, QualityTier, WorldFeature } from '../core/types';
import type { Creature } from './creature';
import { Figure, createCoat, createGeometry, figureData, type Detail } from './figures';
import { BOSS_NAME_KEY } from './boss';
import { WarmUp } from '../gameplay/warmup';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { smoothNoise } from './figures/sculpt';
import { createCreatureMaterials, type CreatureMaterials } from './figures/surface';
import { MarkerPool } from './markers';
import { onTheMountain } from '../core/shared';
import { TOOLS } from '../gameplay/balance';
import type { CoopHero } from '../coop/types';
import { CreatureMirror } from './mirror';
import { CreatureSystem, THINK_FAR, type CreatureHost, type HeroTarget } from './system';

/**
 * What each tier can afford: how far bodies appear and how many (nearest first), how many of those
 * use the detailed mesh within `detail` metres, how many cast a shadow within `shadow`, and how many
 * wear `shells` layers of fur. On phones there is no fur layer at all: each one is a second, half
 * see-through body over the first.
 */
export const VIEW: Record<QualityTier, { show: number; max: number; near: number; detail: number; shadows: number; shadow: number; furred: number; shells: number }> = {
  low: { show: 42, max: 6, near: 2, detail: 15, shadows: 2, shadow: 14, furred: 0, shells: 0 },
  medium: { show: 60, max: 8, near: 2, detail: 18, shadows: 3, shadow: 20, furred: 1, shells: 2 },
  high: { show: 90, max: 12, near: 3, detail: 24, shadows: 4, shadow: 34, furred: 2, shells: 3 },
};
/** The boss is seen from further away: it is what the whole trek leads to. */
const BOSS_SHOW = 1.4;
/** So is a herd that comes thundering down the trail: it has to be seen in time. */
const HERD_SHOW = 1.4;
/** Bodies thin out over the last metres before they are gone. */
const THIN_OVER = 5;
/** Bodies beyond these distances move their limbs every second or every third frame. */
const POSE_HALF = 16;
const POSE_THIRD = 30;

/** What a run will need at the same time, so that every body exists before it starts. */
export type CreatureNeed = Partial<Record<CreatureKind, number>>;
export interface PreparedCreatures extends CreaturesApi {
  /** Builds the bodies, marks and thrown blocks of a run. Called while the loading screen is up. */
  prepare(need: CreatureNeed): void;
}
const EVENT = {
  spawned: 'creature:spawned',
  alert: 'creature:alert',
  attack: 'creature:attack',
} as const;
const BOSS_SCALE = 1.12;
/** The jaw is the sixth joint of both the four-legged and the two-legged bodies. */
const JAW = 5;
/** Fur layers are drawn within this many metres. */
const FUR_DISTANCE = 12;
const HAND_L = 8;
const HAND_R = 11;

export function createCreatures(ctx: GameContext): PreparedCreatures {
  const root = new THREE.Group();
  root.name = 'creatures';

  const particleAt = new THREE.Vector3();
  const particleOptions = { count: 8, scale: 1 };
  const impulse = new THREE.Vector3();

  /** The bridges of this run, measured once. */
  const spans: { x: number; z: number; sin: number; cos: number; long: number; far: number }[] = [];
  let spansOf: readonly WorldFeature[] | null = null;
  let spansCount = -1;
  const measureBridges = (features: readonly WorldFeature[]) => {
    spansOf = features;
    spansCount = features.length;
    spans.length = 0;
    for (const f of features) {
      if (f.kind !== 'bridge') continue;
      const long = f.radius + 1.2;
      spans.push({ x: f.position.x, z: f.position.z, sin: Math.sin(f.heading ?? 0), cos: Math.cos(f.heading ?? 0), long, far: long + 2.4 });
    }
  };

  // ---- playing together
  /** The run is shared and this machine is the one that decides. */
  const hosting = () => (ctx.coop?.host ? ctx.coop.party : null);
  const targets = new Map<CoopHero, HeroTarget>();
  const others: HeroTarget[] = [];
  const targetOf = (h: CoopHero): HeroTarget => {
    let t = targets.get(h);
    if (!t) {
      t = {
        slot: h.slot,
        position: h.position,
        velocity: h.velocity,
        get sprinting() {
          return h.state === 'sprint';
        },
        get down() {
          return h.down;
        },
        get light() {
          return h.lantern ? TOOLS.lanternRadius : 0;
        },
      };
      targets.set(h, t);
    }
    return t;
  };

  const host: CreatureHost = {
    get slot() {
      return ctx.coop?.self ?? 0;
    },
    get others() {
      others.length = 0;
      if (ctx.coop) for (const h of ctx.coop.heroes) others.push(targetOf(h));
      return others;
    },
    get keepIds() {
      return !!ctx.coop;
    },
    healthScale: (boss) => (ctx.coop ? (boss ? ctx.coop.scale.bossHealth : ctx.coop.scale.creatureHealth) : 1),
    struck(c, attack) {
      const party = hosting();
      party?.sendHost('creatureStrike', { id: c.id, attack: attack.id, time: party.time, x: c.position.x, z: c.position.z, heading: c.heading, aimX: c.aimX, aimZ: c.aimZ });
    },
    threw(b, c) {
      const party = hosting();
      party?.sendHost('projectile', {
        id: system.boulders.indexOf(b), owner: c.id, attack: c.lastAttack, time: party.time, span: b.span,
        fromX: b.fromX, fromY: b.fromY, fromZ: b.fromZ, toX: b.toX, toY: b.toY, toZ: b.toZ,
      });
    },
    gone: (c) => hosting()?.sendHost('creatureGone', { id: c.id }),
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
      return !onTheMountain(ctx) || (ctx.gameplay.run?.down ?? false);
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
    emit(type, c, damage, by = 0) {
      const party = hosting();
      if (party) {
        const { x, z } = c.position;
        if (type === 'spawned') party.sendHost('creatureSpawned', { id: c.id, kind: c.kind, x, z, heading: c.heading, maxHealth: c.maxHealth, boss: c.boss, difficulty: c.difficulty });
        else if (type === 'hit') party.sendHost('creatureHit', { id: c.id, damage: Math.round(damage), by, health: Math.ceil(c.health) });
        else if (type === 'died') party.sendHost('creatureDied', { id: c.id, kind: c.kind, by, x, z });
      }
      if (type === 'hit') ctx.events.emit('creature:hit', { kind: c.kind, position: c.position, damage });
      else if (type === 'died') ctx.events.emit('creature:died', { kind: c.kind, position: c.position.clone(), ...(ctx.coop ? { by } : null) });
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
      const { features } = ctx.world;
      if (features !== spansOf || features.length !== spansCount) measureBridges(features);
      for (let i = 0; i < spans.length; i++) {
        const f = spans[i];
        const dz = z - f.z;
        if (dz > f.far || dz < -f.far) continue;
        const dx = x - f.x;
        if (Math.abs(dx * f.sin + dz * f.cos) < f.long && Math.abs(dx * f.cos - dz * f.sin) < 2.4) return true;
      }
      return false;
    },
    perfectDodge(c) {
      ctx.events.emit('thrill:nearMiss', { source: c.kind, position: c.position.clone() });
    },
    bossMoment(kind, c, seconds) {
      ctx.events.emit('thrill:cinematic', { kind, target: c.position.clone(), seconds, titleKey: BOSS_NAME_KEY });
      // Its fall is told by its death; that it rises has to be said.
      const party = kind === 'bossIntro' ? hosting() : null;
      party?.sendHost('cinematic', { kind, time: party.time, seconds, x: c.position.x, z: c.position.z });
    },
  };
  const system = new CreatureSystem(host);
  const mirror = new CreatureMirror(system, host, (z) => ctx.gameplay.run?.plan.stages.find((st) => z < st.zEnd)?.difficulty ?? 0.5);
  /** On a guest's machine nothing here decides anything. */
  const guest = () => !!ctx.coop && !ctx.coop.host;

  // ------------------------------------------------------------ bodies

  let materials: CreatureMaterials | null = null;
  /** Blocks of ice in the air or in the yeti's hands. */
  let boulders: THREE.InstancedMesh | null = null;
  let markers: MarkerPool | null = null;
  let tier: QualityTier | null = null;
  const geometries: Record<Detail, Map<CreatureKind, THREE.BufferGeometry>> = { near: new Map(), far: new Map() };
  const coats = new Map<CreatureKind, THREE.InstancedBufferGeometry>();
  const figures = new Map<Creature, Figure>();
  const spare = new Map<CreatureKind, Figure[]>();
  let frame = 0;
  let waitingTime = 0;
  let snowfall = 0;
  let need: CreatureNeed = {};
  const warmUp = new WarmUp();
  /** Bodies in order of distance, nearest first. */
  const order: Creature[] = [];
  const breathOptions = { count: 2, scale: 1, direction: new THREE.Vector3() };
  const handL = new THREE.Vector3();
  const handR = new THREE.Vector3();
  const boulderAt = new THREE.Object3D();
  const breathAt = new THREE.Vector3();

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
    pool(c.kind).push(figure);
  };

  const pool = (kind: CreatureKind): Figure[] => {
    let list = spare.get(kind);
    if (!list) spare.set(kind, (list = []));
    return list;
  };

  const releaseRemoved = (figure: Figure, c: Creature) => {
    if (c.removed) release(c, figure);
  };

  const dropKind = (kind: CreatureKind) => {
    for (const figure of spare.get(kind) ?? []) figure.dispose();
    spare.delete(kind);
    coats.get(kind)?.dispose();
    coats.delete(kind);
    for (const map of [geometries.near, geometries.far]) {
      map.get(kind)?.dispose();
      map.delete(kind);
    }
  };

  /** Drops every body, geometry and material. The numbers behind them stay cached for the next run. */
  const dropBodies = () => {
    figures.forEach((figure, c) => release(c, figure));
    for (const kind of [...spare.keys()]) dropKind(kind);
    materials?.dispose();
    materials = null;
    if (boulders) {
      root.remove(boulders);
      boulders.dispose();
      boulders.geometry.dispose();
      (boulders.material as THREE.Material).dispose();
      boulders = null;
    }
    markers?.dispose();
    markers = null;
  };

  /** One hidden body, wearing its detailed skin and, for shadows and fur, the simple build. */
  const build = (kind: CreatureKind, forTier: QualityTier): Figure => {
    materials ??= createCreatureMaterials(ctx.render.materials, VIEW[forTier].shells, forTier === 'low');
    const figure = new Figure(kind, figureData(kind, forTier, 'far'), geometryOf(kind, forTier, 'near'), materials);
    figure.rig.mesh.userData.detail = 'near';
    figure.rig.wear(coatOf(kind, forTier));
    figure.rig.coat!.castShadow = kind !== 'wraith';
    figure.rig.mesh.visible = false;
    root.add(figure.rig.mesh);
    return figure;
  };

  const acquire = (c: Creature, forTier: QualityTier): Figure => {
    // The pool was sized from the run plan; only the debug tools ask for more.
    const figure = pool(c.kind).pop() ?? build(c.kind, forTier);
    figure.rig.mesh.visible = true;
    figure.reset(c);
    figures.set(c, figure);
    return figure;
  };

  const fillPools = (forTier: QualityTier) => {
    const { max } = VIEW[forTier];
    for (const kind of [...spare.keys()]) {
      if (!need[kind]) dropKind(kind);
      else for (const extra of pool(kind).splice(Math.min(max, need[kind] ?? 0))) extra.dispose();
    }
    for (const kind of Object.keys(need) as CreatureKind[]) {
      const list = pool(kind);
      const wanted = Math.min(max, need[kind] ?? 0);
      while (list.length < wanted) list.push(build(kind, forTier));
    }
    if (need.yeti && !boulders) boulders = buildBoulders(forTier);
    markers ??= new MarkerPool(root, host.heightAt);
    warmUp.arm();
  };

  const slopeUnder = (c: Creature) => {
    if (c.kind === 'wraith' || c.kind === 'yeti' || c.kind === 'guardian') return 0;
    const l = c.def.halfLength;
    const x = Math.sin(c.heading) * l;
    const z = Math.cos(c.heading) * l;
    const p = c.position;
    return Math.atan2(ctx.world.heightAt(p.x + x, p.z + z) - ctx.world.heightAt(p.x - x, p.z - z), l * 2);
  };

  const buildBoulders = (forTier: QualityTier) => {
    const raw = new THREE.IcosahedronGeometry(0.62, forTier === 'low' ? 2 : 4);
    const geometry = mergeVertices(raw.deleteAttribute('uv').deleteAttribute('normal'));
    raw.dispose();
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
    const material = ctx.render.materials.standard({ color: 0x9cc8de, roughness: 0.18, emissive: 0x0d2a3a, emissiveIntensity: 0.7 });
    // Three in the air and one in each hand of two.
    const mesh = new THREE.InstancedMesh(geometry, material, system.boulders.length + 2);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.count = 0;
    mesh.name = 'creature:boulders';
    root.add(mesh);
    return mesh;
  };

  const isFurry = (kind: CreatureKind) => kind !== 'wraith' && kind !== 'guardian' && kind !== 'crawler';

  /** `rank` 0 is the nearest body. */
  const showBody = (c: Creature, rank: number, dt: number, view: (typeof VIEW)[QualityTier]) => {
    let figure = figures.get(c);
    const show = view.show * (c.boss ? BOSS_SHOW : c.driven || c.boltFor > 6 ? HERD_SHOW : 1);
    if (c.removed || rank >= view.max || c.viewDistance > show) {
      if (figure) release(c, figure);
      return;
    }
    figure ??= acquire(c, tier as QualityTier);
    const { rig } = figure;
    const { mesh } = rig;
    const detail: Detail = rank < view.near && c.viewDistance < view.detail ? 'near' : 'far';
    if (mesh.userData.detail !== detail) {
      mesh.userData.detail = detail;
      mesh.geometry = geometryOf(c.kind, tier as QualityTier, detail);
    }
    const shadow = c.kind !== 'wraith' && rank < view.shadows && c.viewDistance < view.shadow;
    const shells = view.shells > 0 && detail === 'near' && rank < view.furred && c.viewDistance < FUR_DISTANCE && isFurry(c.kind) ? view.shells : 0;
    // A detailed body leaves its shadow (and its fur) to the simple build it wears.
    const coat = rig.coat as THREE.SkinnedMesh;
    coat.visible = detail === 'near' && (shadow || shells > 0);
    coat.castShadow = shadow;
    mesh.castShadow = shadow && detail === 'far';

    // Limbs: every frame up close, less often further away, in turns.
    figure.pending += dt;
    const every = c.viewDistance < POSE_HALF || c.boss ? 1 : c.viewDistance < POSE_THIRD ? 2 : 3;
    if (every === 1 || (frame + c.id) % every === 0) {
      figure.pose(c, figure.pending);
      figure.pending = 0;
    }
    // The pitch of the ground changes slowly: ten looks a second are plenty.
    figure.slopeIn -= dt;
    if (figure.slopeIn <= 0) {
      figure.slopeIn = 0.1;
      figure.slope = slopeUnder(c);
    }
    const snow = c.kind === 'yeti' ? Math.max(0.75, snowfall) : c.kind === 'wraith' || c.kind === 'crawler' ? 0 : snowfall;
    // Beyond this distance creatures think ten times a second: glide between the steps.
    const ease = c.distance > THINK_FAR && !c.attack ? Math.min(1, dt * 9) : 1;
    figure.place(c, dt, ease, c.boss ? BOSS_SCALE : 1, snow, shells, Math.max(0, (c.viewDistance - show) / THIN_OVER + 1));
    if (c.viewDistance < 22) breathe(c, figure, dt);
  };

  /** Vapour from the mouth in cold air: with each breath, faster in a fight. */
  const breathe = (c: Creature, figure: Figure, dt: number) => {
    if (c.kind === 'wraith' || c.kind === 'guardian' || c.kind === 'crawler' || c.state === 'dead') return;
    figure.breath -= dt;
    if (figure.breath > 0 || ctx.world.weather.temperature > (c.kind === 'yeti' ? 40 : 6)) return;
    figure.breath = c.state === 'alert' || c.state === 'warn' || c.state === 'windup' ? 0.24 : c.alerted ? 1.1 : 2.4;
    const large = c.kind === 'bear' || c.kind === 'yak';
    const reach = large ? 0.4 : 0.25;
    const x = Math.sin(c.heading);
    const z = Math.cos(c.heading);
    figure.rig.jointAt(JAW, breathAt);
    breathAt.x += x * reach;
    breathAt.z += z * reach;
    breathOptions.direction.set(x, 0.25, z);
    breathOptions.scale = c.kind === 'yeti' ? 2.6 : large ? 1.9 : 1;
    ctx.render.spawnParticles('breath', breathAt, breathOptions);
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
    if (!markers || !def || def.marker === 'none' || c.viewDistance > 42) return;
    if (c.state === 'windup' || c.state === 'travel') {
      const total = c.stateSpan + (c.state === 'windup' ? def.travel : 0);
      const progress = c.state === 'windup' ? c.stateTime / total : 1;
      const arc = def.marker === 'cone' ? def.arc : Math.PI;
      markers.show(c.id, c.aimX, c.aimZ, c.heading, def.reach, arc, Math.min(1, progress), def.heavy ? 1 : 0.55);
    } else if (c.state === 'active' && (def.id === 'slam' || def.id === 'leapSlam' || def.id === 'roar')) {
      markers.show(c.id, c.aimX, c.aimZ, c.heading, def.reach, Math.PI, 1, 1, c.stateTime / def.active);
    }
  };

  const placeBoulder = (index: number, x: number, y: number, z: number, rx: number, ry: number, rz: number) => {
    if (!boulders || index >= boulders.instanceMatrix.count) return;
    boulderAt.position.set(x, y, z);
    boulderAt.rotation.set(rx, ry, rz);
    boulderAt.updateMatrix();
    boulders.setMatrixAt(index, boulderAt.matrix);
  };

  const showBoulders = () => {
    let used = 0;
    for (let i = 0; i < system.boulders.length; i++) {
      const b = system.boulders[i];
      if (!b.active) continue;
      boulders ??= buildBoulders(tier as QualityTier);
      placeBoulder(used++, b.x, b.y, b.z, b.t * 5, b.t * 2, 0);
      markers?.show(10_000_000 + i, b.toX, b.toZ, 0, 2.2, Math.PI, 0.5 + (0.5 * b.t) / b.span);
    }
    // The block still in the yeti's hands.
    for (const c of system.live) {
      if (c.state !== 'windup' || (c.attack?.id !== 'boulder' && c.attack?.id !== 'volley')) continue;
      const figure = figures.get(c);
      const t = c.stateTime / c.stateSpan;
      if (!figure || t < 0.22) continue;
      boulders ??= buildBoulders(tier as QualityTier);
      figure.rig.jointAt(HAND_L, handL);
      figure.rig.jointAt(HAND_R, handR);
      placeBoulder(used++, (handL.x + handR.x) / 2, (handL.y + handR.y) / 2 + 0.25 + 0.45 * Math.min(1, (t - 0.22) * 3), (handL.z + handR.z) / 2, 0.4, c.heading, 0.2);
    }
    if (!boulders) return;
    boulders.visible = used > 0;
    boulders.count = Math.min(used, boulders.instanceMatrix.count);
    if (used > 0) boulders.instanceMatrix.needsUpdate = true;
  };

  /** Nearest first. Nearly sorted from the frame before, so an insertion sort hardly moves anything. */
  const sortBodies = () => {
    order.length = 0;
    for (let which = 0; which < 2; which++) {
      const list = which === 0 ? system.live : system.dying;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        let at = order.length;
        order.push(c);
        while (at > 0 && order[at - 1].viewDistance > c.viewDistance) {
          order[at] = order[at - 1];
          at--;
        }
        order[at] = c;
      }
    }
  };

  const draw = (dt: number) => {
    frame++;
    if (tier === null) {
      tier = ctx.render.tier;
      fillPools(tier);
    }
    // Quality changed on the way: sculpting new bodies now would stop the game for seconds. The ones
    // built for this run stay, seen as the cheaper of the two tiers allows, and the next run gets new ones.
    const asked = VIEW[ctx.render.tier];
    const view = asked.max < VIEW[tier].max ? asked : VIEW[tier];
    readSky(dt);
    // Bodies of creatures that were removed quietly go back to the pool.
    figures.forEach(releaseRemoved);
    sortBodies();
    for (let i = 0; i < order.length; i++) showBody(order[i], i, dt, view);
    if (!markers) markers = new MarkerPool(root, host.heightAt);
    markers.begin();
    for (const c of system.live) showMarker(c);
    showBoulders();
    markers.end(dt);
  };

  // ------------------------------------------------------------ module

  const api: PreparedCreatures = {
    async init() {
      ctx.render.scene.add(root);
      ctx.events.on('item:collected', (item) => {
        if (item.kind === 'relic' && !guest()) system.relicTaken(item.position);
      });
      ctx.events.on('player:dodge', () => system.heroDodged());
      // Development only: loaded on request, so it adds nothing to the normal game.
      if (typeof location !== 'undefined' && /[?&]creature(test|attack)=/.test(location.search)) {
        const { installCreatureTools } = await import('./debugTools');
        installCreatureTools(ctx, system);
      }
    },
    spawn(kind, position, opts) {
      return system.spawn(kind, position, opts?.difficulty ?? 0, opts?.boss === true);
    },
    list: () => system.live,
    damageInArc(origin, direction, range, arc, damage) {
      const { coop } = ctx;
      if (!coop) return system.damageInArc(origin, direction, range, arc, damage);
      if (!coop.host) return mirror.strike(coop.party, origin, direction, range, arc, damage);
      const hits = system.damageInArc(origin, direction, range, arc, damage);
      // For the tally in the results; the blow itself has just been struck.
      if (hits > 0) coop.party.send('strike', { targets: new Array<number>(hits).fill(0), damage: Math.round(damage), dir: 0 });
      return hits;
    },
    scare(position, radius, seconds) {
      if (!guest()) system.scare(position, radius, seconds);
    },
    receive(event) {
      const { coop } = ctx;
      if (!coop) return;
      if (!coop.host) {
        mirror.receive(event, coop.party);
        if (event.type === 'cinematic') {
          const { kind, seconds, x, z } = event.data;
          ctx.events.emit('thrill:cinematic', { kind, target: new THREE.Vector3(x, ctx.world.heightAt(x, z), z), seconds, titleKey: BOSS_NAME_KEY });
        }
        return;
      }
      if (event.type === 'strike') system.strikeIds(event.data.targets, event.data.damage, Math.sin(event.data.dir), Math.cos(event.data.dir), event.from);
      else if (event.type === 'pickup' && event.data.item === 'relic') system.relicTaken(particleAt.set(event.data.x, 0, event.data.z));
      else if (event.type === 'flare') system.scare(particleAt.set(event.data.x, ctx.world.heightAt(event.data.x, event.data.z), event.data.z), TOOLS.flareRadius, TOOLS.flareSeconds);
    },
    setLantern: (on, radius) => system.setLantern(on, radius),
    prepare(wanted) {
      need = { ...wanted };
      figures.forEach((figure, c) => release(c, figure));
      if (tier !== ctx.render.tier) {
        if (tier !== null) dropBodies();
        tier = ctx.render.tier;
      }
      fillPools(tier);
    },
    clear() {
      // The bodies go back to the pool: this is also called in the middle of a run.
      system.clear();
      mirror.clear();
      targets.clear();
      figures.forEach((figure, c) => release(c, figure));
      markers?.clear();
      if (boulders) boulders.visible = false;
      waitingTime = 0;
    },
    update(dt) {
      warmUp.restore();
      const { coop } = ctx;
      if (coop && !coop.host) mirror.update(dt, coop.party.creatures);
      else if (onTheMountain(ctx)) {
        waitingTime = 0;
        system.update(dt);
        coop?.party.publish(system.live);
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
      warmUp.show(root);
    },
    dispose() {
      system.clear();
      warmUp.clear();
      dropBodies();
      ctx.render.scene.remove(root);
    },
  };
  return api;
}
