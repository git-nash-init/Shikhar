/**
 * Shared contracts for every module. FROZEN during the parallel build:
 * module owners implement these interfaces and must not edit this file.
 * If a contract is missing something, extend it inside your own folder and
 * report the gap so the lead can fold it in during integration.
 *
 * Conventions: metres, seconds, Y up. A run travels towards +Z from z = 0.
 * X is lateral, with the valley centre line near x = world.pathCenterX(z).
 */
import type * as THREE from 'three';
import type { EventBus } from './events';
import type { InputState } from './input';
import type { SaveStore } from './save';
import type { I18n } from './i18n';
import type { DebugOptions } from './debug';
import type { MapApi } from '../map/types';
import type { Progress } from '../meta/connect';
import type { CoopResult, HeroSample, IncomingEvent, NetApi } from '../net';
import type { CoopRun } from '../coop/types';

// ---------------------------------------------------------------- identifiers

export type QualityTier = 'low' | 'medium' | 'high';

/** The 12 realism layers. Each can be toggled at runtime for the before/after gallery. */
export type RealismLayer =
  | 'proceduralNoise'
  | 'normalMaps'
  | 'roughnessMaps'
  | 'ambientOcclusion'
  | 'hdriSky'
  | 'softShadows'
  | 'planarReflection'
  | 'subsurfaceScattering'
  | 'particles'
  | 'volumetricLight'
  | 'motionBlur'
  | 'colorGrade';

export const REALISM_LAYERS: readonly RealismLayer[] = [
  'proceduralNoise',
  'normalMaps',
  'roughnessMaps',
  'ambientOcclusion',
  'hdriSky',
  'softShadows',
  'planarReflection',
  'subsurfaceScattering',
  'particles',
  'volumetricLight',
  'motionBlur',
  'colorGrade',
];

export type GameState = 'boot' | 'menu' | 'camp' | 'run' | 'paused' | 'runOver';

export type CharacterId = 'tara' | 'dorje' | 'kabir' | 'meher';
export type NpcId = 'pema' | 'tenzin' | 'sheru';
export type RouteId = 'route1' | 'route2' | 'route3' | 'route4' | 'route5';
export type BiomeId = 'camp' | 'valley' | 'forest' | 'ruins' | 'glacier';

export type CreatureKind =
  | 'yeti'
  | 'wraith'
  | 'guardian'
  | 'crawler'
  | 'leopard'
  | 'wolf'
  | 'bear'
  | 'yak';

export type HazardKind =
  | 'crevasse'
  | 'rockfall'
  | 'avalanche'
  | 'thinIce'
  | 'icicles'
  | 'ropeBridge'
  | 'spikeTrap'
  | 'riverCurrent';

export type ItemKind = 'herb' | 'tea' | 'flare' | 'lanternOil' | 'rope' | 'stone' | 'relic' | 'journalPage';
export type ToolId = 'flare' | 'tea' | 'lantern' | 'rope';

export type SurfaceKind = 'grass' | 'dirt' | 'rock' | 'snow' | 'ice' | 'water' | 'wood' | 'stone';
export type WeatherKind = 'clear' | 'mist' | 'snow' | 'blizzard';

export type DamageSource = CreatureKind | HazardKind | 'cold' | 'fall' | 'drowning' | 'exhaustion';

export type InputAction =
  | 'jump'
  | 'attack'
  | 'dodge'
  | 'interact'
  | 'flare'
  | 'tea'
  | 'lantern'
  | 'pause';

export type Language = 'en' | 'hi';

// ---------------------------------------------------------------- run data

export interface StageDef {
  index: number;
  biome: BiomeId;
  zStart: number;
  zEnd: number;
  /** 0..1, rises through the run and across routes. */
  difficulty: number;
  weather: WeatherKind;
  /** Hour of day, 0..24. */
  timeOfDay: number;
}

export interface RunPlan {
  seed: number;
  routeId: RouteId;
  daily: boolean;
  /** 0..1 base difficulty of the route. */
  difficulty: number;
  stages: StageDef[];
  /** Total length in metres: last stage zEnd. */
  length: number;
}

export interface Vitals {
  health: number;
  maxHealth: number;
  warmth: number;
  maxWarmth: number;
  stamina: number;
  maxStamina: number;
}

export interface RunStatus {
  plan: RunPlan;
  characterId: CharacterId;
  stageIndex: number;
  elapsed: number;
  /** Furthest z reached. */
  distance: number;
  stones: number;
  relics: number;
  kills: number;
  journalPages: string[];
  revivesUsed: number;
  tools: Record<ToolId, number>;
  lanternOn: boolean;
  /** True between the hero going down and a revive or the final result. */
  down: boolean;
}

export type RunOutcome = 'summit' | 'died' | 'abandoned';

export interface RunResult {
  outcome: RunOutcome;
  cause?: DamageSource;
  routeId: RouteId;
  seed: number;
  daily: boolean;
  characterId: CharacterId;
  elapsed: number;
  distance: number;
  /** 0..1 of the route completed. */
  progress: number;
  stageReached: number;
  stones: number;
  relics: number;
  kills: number;
  journalPages: string[];
  score: number;
  isBest: boolean;
  /** i18n keys describing anything newly unlocked by this run. */
  newUnlocks: string[];
}

export interface WeatherState {
  kind: WeatherKind;
  /** 0..1 */
  intensity: number;
  wind: { x: number; z: number };
  /** Felt temperature in degrees C; drives warmth loss. */
  temperature: number;
  /** Visibility in metres. */
  visibility: number;
}

export interface EnvironmentState {
  timeOfDay: number;
  weather: WeatherState;
  biome: BiomeId;
}

export type WorldFeatureKind =
  | 'river'
  | 'lake'
  | 'bridge'
  | 'ruin'
  | 'shrine'
  | 'gate'
  | 'cliff'
  | 'cave'
  | 'campfire'
  | 'tent';

export interface WorldFeature {
  kind: WorldFeatureKind;
  position: THREE.Vector3;
  radius: number;
  stageIndex: number;
  /** Heading in radians around Y, when it matters (bridges, gates). */
  heading?: number;
}

export type SpawnKind = 'onPath' | 'offPath' | 'ambush' | 'ruin' | 'ice' | 'ledge' | 'cave';

// ---------------------------------------------------------------- events

export interface GameEvents {
  'state:changed': { from: GameState; to: GameState };
  /** 'none' while state is 'runOver' is the quiet hold between the revive offer and the results. */
  'runOver:phase': { phase: 'none' | 'reviveOffer' | 'results'; result?: RunResult };
  'run:started': { plan: RunPlan; characterId: CharacterId };
  'run:stageEntered': { index: number; biome: BiomeId };
  'run:summit': Record<string, never>;
  'run:revived': Record<string, never>;
  'run:ended': { result: RunResult };
  'checkpoint:reached': { index: number };
  'player:damaged': { amount: number; source: DamageSource; healthAfter: number; from?: THREE.Vector3 };
  'player:healed': { amount: number };
  'player:died': { cause: DamageSource };
  /** Playing together: down and waiting for a teammate. There is no 'player:died' then; 'run:revived' follows when helped up. */
  'player:downed': { cause: DamageSource };
  'player:attack': {
    origin: THREE.Vector3;
    direction: THREE.Vector3;
    range: number;
    /** Half-angle in radians. */
    arc: number;
    damage: number;
  };
  'player:step': { surface: SurfaceKind; sprint: boolean };
  'player:jump': Record<string, never>;
  'player:land': { impact: number };
  'player:dodge': Record<string, never>;
  'creature:spawned': { kind: CreatureKind; position: THREE.Vector3 };
  'creature:alert': { kind: CreatureKind; position: THREE.Vector3 };
  'creature:attack': { kind: CreatureKind; position: THREE.Vector3 };
  'creature:hit': { kind: CreatureKind; position: THREE.Vector3; damage: number };
  /** `by`: playing together, the seat of the player who struck the last blow. */
  'creature:died': { kind: CreatureKind; position: THREE.Vector3; by?: number };
  'hazard:triggered': { kind: HazardKind; position: THREE.Vector3 };
  /** Once per obstacle, when the hero is past it. `untouched`: it did them no harm. */
  'hazard:cleared': { kind: HazardKind; untouched: boolean };
  /** Right after `run:started`: what this run has to find. */
  'run:layout': { relics: number };
  /** The hero went past the cairn of their last fall on this route. */
  'cairn:passed': Record<string, never>;
  /** Co-op: climbers in the party, this one included. After `run:started` and when someone joins. */
  'coop:party': { players: number };
  /** Co-op: this player helped a friend back up. */
  'coop:revivedTeammate': Record<string, never>;
  'item:collected': { kind: ItemKind; amount: number; position: THREE.Vector3 };
  'item:used': { kind: ToolId };
  'weather:changed': { weather: WeatherState };
  'meta:changed': Record<string, never>;
  'settings:changed': Record<string, never>;
  'ads:removed': Record<string, never>;
  /** The renderer changed tier (by hand or by itself). */
  'render:tierChanged': { tier: QualityTier; auto: boolean };
  'ui:toast': { key: string; params?: Record<string, string | number> };
  /** The hero avoided a hit at the last moment (a dodge through a wind-up, a rock that just missed). */
  'thrill:nearMiss': { source: DamageSource; position?: THREE.Vector3 };
  /**
   * A short directed moment: the camera leaves the hero to show `target`, the interface
   * letterboxes and input is ignored for `seconds` of real time. The camera owner plays it.
   */
  'thrill:cinematic': {
    kind: 'bossIntro' | 'bossDown' | 'summit' | 'setPiece';
    target?: THREE.Vector3;
    seconds: number;
    /** i18n key of a title to show, e.g. the boss's name. */
    titleKey?: string;
  };
  /** A scripted danger the hero must outrun or survive has begun or ended. */
  'setPiece:started': { kind: SetPieceKind; position?: THREE.Vector3 };
  'setPiece:ended': { kind: SetPieceKind; survived: boolean };
}

export type SetPieceKind = 'avalancheChase' | 'stampede' | 'bridgeCollapse' | 'rockslide' | 'blizzardFront' | 'iceBreakup';

/** Faces a figure can make. Rigs blend between them; unknown ones fall back to 'neutral'. */
export type ExpressionId =
  | 'neutral'
  | 'focused'
  | 'strained'
  | 'hurt'
  | 'afraid'
  | 'cold'
  | 'exhausted'
  | 'joy'
  | 'angry'
  | 'calm';

/** Where a frame's time went, averaged over about the last second. */
export interface PerfSample {
  /** Frames shown per second. */
  fps: number;
  /** Average time between two frames, in milliseconds. */
  frameMs: number;
  /** The longest gap between two frames in the window. */
  worstMs: number;
  /** Average main-thread time per frame in the game's own code (all modules together). */
  scriptMs: number;
  /** Average milliseconds per frame per module: gameplay, creatures, player, world, audio, ui, render... */
  modules: Record<string, number>;
  /** Frames in the window that took longer than 50 ms (visible stutters). */
  longFrames: number;
}

/** Frame timing, measured by the core loop. Cheap enough to be always on. */
export interface PerfApi {
  readonly sample: PerfSample;
}

/** Time control for impact and drama. Acts on play time only. */
export interface FeelApi {
  /** Current multiplier of play time: 0 during a hit-stop, below 1 in slow motion, else 1. */
  readonly timeScale: number;
  /** Freezes play for a moment (clamped to 0.18 s). Use on heavy hits landing either way. */
  hitStop(seconds: number): void;
  /** Slows play to `scale` (0.2..1) for `seconds` of real time (clamped to 2.5 s). */
  slowMo(scale: number, seconds: number): void;
}

// ---------------------------------------------------------------- module APIs

/** Every module factory returns an object with this lifecycle. */
export interface Module {
  /** Called once after every module exists. Other modules may be used from here on. */
  init?(): void | Promise<void>;
  /** Called every frame with a clamped delta in seconds. */
  update?(dt: number): void;
  dispose?(): void;
}

export interface MaterialLibrary {
  /**
   * Terrain. Works with position + normal. Optional vertex attributes improve it:
   * `color` (vec3 base albedo) and `surface` (vec4: x snow, y rock, z wetness, w baked AO 0..1).
   */
  terrain(): THREE.Material;
  rock(): THREE.Material;
  snow(): THREE.Material;
  ice(): THREE.Material;
  bark(): THREE.Material;
  /** Leaves and needles with light transmission. Optional `color` attribute tints per vertex. */
  foliage(tint?: THREE.ColorRepresentation): THREE.Material;
  /** Thin cloth such as prayer flags; sways with wind and transmits light. */
  cloth(tint?: THREE.ColorRepresentation): THREE.Material;
  stone(): THREE.Material;
  wood(): THREE.Material;
  /** Generic lit surface that picks up the sky lighting and shadows. */
  standard(opts: {
    color: THREE.ColorRepresentation;
    roughness?: number;
    metalness?: number;
    emissive?: THREE.ColorRepresentation;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    flatShading?: boolean;
  }): THREE.Material;
}

export type ParticleKind =
  | 'trailEmbers'
  | 'trailPetals'
  | 'trailGlow'
  | 'trailStars'
  | 'trailFireflies'
  | 'snowPuff'
  | 'dust'
  | 'splash'
  | 'spray'
  | 'embers'
  | 'sparks'
  | 'hit'
  | 'iceShards'
  | 'rockDebris'
  | 'flare'
  | 'wraithMist'
  | 'heal'
  // Added for the realism pass.
  | 'avalanchePowder'
  | 'avalancheDebris'
  | 'breath'
  | 'footDust'
  | 'footSnow'
  | 'hitSpark'
  | 'landingDust'
  | 'leafFall'
  | 'fireflies'
  | 'snowGlint'
  | 'smoke';

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  pixelRatio: number;
  tier: QualityTier;
  /** Internal picture size in pixels, after the pixel ratio and dynamic resolution. */
  width?: number;
  height?: number;
  /** True while the renderer is choosing the tier itself. */
  auto?: boolean;
}

export interface RenderApi extends Module {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly materials: MaterialLibrary;
  /** Unit vector pointing from the scene towards the sun (or moon at night). */
  readonly sunDirection: THREE.Vector3;
  readonly tier: QualityTier;
  setQuality(tier: QualityTier): void;
  /**
   * Lets the renderer choose and change the tier itself from measured frame pacing:
   * it steps down quickly when frames are late and up only after a long stretch with
   * clear spare time, and remembers what worked on this device. `setQuality` then sets
   * the starting point. Off when the player picks a tier by hand.
   */
  setAutoQuality?(on: boolean): void;
  setLayerEnabled(layer: RealismLayer, on: boolean): void;
  isLayerEnabled(layer: RealismLayer): boolean;
  setEnvironment(env: EnvironmentState): void;
  /** Builds a water surface for the given flat geometry (XZ plane, already positioned). */
  createWater(opts: { geometry: THREE.BufferGeometry; level: number; flow?: { x: number; z: number }; kind?: 'river' | 'lake' }): THREE.Object3D;
  /** One-shot burst. */
  spawnParticles(kind: ParticleKind, position: THREE.Vector3, opts?: { count?: number; scale?: number; direction?: THREE.Vector3 }): void;
  /** 0..1, set every frame by the camera controller from the hero's speed. */
  setMotionBlur(amount: number): void;
  /** Short screen-space kick for impacts, 0..1. */
  addCameraShake(amount: number): void;
  /**
   * Full-screen mood, 0..1 each, set every frame by whoever owns the state:
   * 'lowHealth' (red-edged vignette, pulse), 'cold' (frost creeping in from the edges),
   * 'slowMo' (slight desaturation and edge blur), 'danger' (darkened edges during set pieces).
   */
  setScreenEffect?(kind: 'lowHealth' | 'cold' | 'slowMo' | 'danger', amount: number): void;
  resize(width: number, height: number): void;
  render(dt: number): void;
  getStats(): RenderStats;
}

export interface WorldApi extends Module {
  readonly root: THREE.Group;
  readonly features: readonly WorldFeature[];
  readonly weather: WeatherState;
  /** Run bounds; the hero is kept inside. */
  readonly bounds: { minZ: number; maxZ: number; halfWidth: number };
  /** Builds the scenery for a run. Replaces anything built before. */
  buildRun(plan: RunPlan): Promise<void>;
  /** Builds the small base-camp scene around the origin. */
  buildCamp(): Promise<void>;
  clear(): void;
  /** Streams chunks around the focus point and advances weather. */
  update(dt: number, focus?: THREE.Vector3): void;
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3;
  surfaceAt(x: number, z: number): SurfaceKind;
  /** Depth of water above the ground at this point, 0 when dry. */
  waterDepthAt(x: number, z: number): number;
  biomeAt(x: number, z: number): BiomeId;
  /** X of the valley centre line (the trail) at z. */
  pathCenterX(z: number): number;
  /** Pushes `position` out of static scenery (trees, boulders, walls). Returns true if it moved. */
  resolveCollision(position: THREE.Vector3, radius: number): boolean;
  /** Deterministic candidate positions (on the ground) for gameplay to place things. */
  getSpawnPoints(kind: SpawnKind, stageIndex: number, count: number): THREE.Vector3[];
  setWeather(kind: WeatherKind, intensity: number): void;
}

export type PlayerMoveState =
  | 'idle'
  | 'walk'
  | 'sprint'
  | 'jump'
  | 'fall'
  | 'climb'
  | 'slide'
  | 'dodge'
  | 'attack'
  | 'hurt'
  | 'dead';

export type RigAnimation = 'idle' | 'walk' | 'run' | 'sit' | 'talk' | 'wave' | 'attack' | 'hurt' | 'die';

/** A posable procedural figure (hero, camp characters, the dog). */
export interface CharacterRig {
  readonly object: THREE.Object3D;
  play(animation: RigAnimation): void;
  update(dt: number): void;
  dispose(): void;
  /** Sets the face. `weight` 0..1 blends from neutral. Optional: older rigs have no face. */
  setExpression?(id: ExpressionId, weight?: number): void;
  /** Turns the eyes and head towards a world point; null looks straight ahead. */
  setGaze?(point: THREE.Vector3 | null): void;
}

/** The figure of a teammate. */
export interface RemoteHero {
  readonly group: THREE.Object3D;
  /** Draws the newest smoothed state. The view is only read, never kept. */
  update(dt: number, view: HeroSample, fresh: boolean): void;
  /** A preset greeting: the arm waves for a moment, or the whole body shows a gesture while standing still. */
  gesture(kind: 'wave' | 'cheer' | 'dance' | 'snowball'): void;
  endGesture(): void;
  /** Puts it somewhere before the first state has arrived. */
  place(x: number, y: number, z: number, facing: number): void;
  dispose(): void;
}

export interface PlayerApi extends Module {
  readonly object: THREE.Object3D;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  /** Heading in radians around Y; 0 faces +Z. */
  readonly facing: number;
  readonly state: PlayerMoveState;
  readonly grounded: boolean;
  /** True during the dodge roll's invulnerable window. */
  readonly invulnerable: boolean;
  spawn(characterId: CharacterId, position: THREE.Vector3): void;
  /** Hides the hero and stops control (menus, camp). */
  despawn(): void;
  setControlEnabled(on: boolean): void;
  applyImpulse(impulse: THREE.Vector3): void;
  playHurt(): void;
  playDeath(): void;
  revive(): void;
  /**
   * Camera mode: 'follow' behind the hero, 'orbit' slow turn around a point (camp, menu),
   * 'showcase' a close, slowly drifting portrait framing of the selected climber at camp,
   * placed in the right half of the screen so a panel can sit on the left.
   */
  setCameraMode(mode: 'follow' | 'orbit' | 'showcase', target?: THREE.Vector3): void;
  createRig(id: CharacterId | NpcId): CharacterRig;
  /** Playing together: a teammate's figure, driven by what the network says. */
  createRemoteHero?(id: CharacterId): RemoteHero;
  /** Playing together: this hero shows a wardrobe gesture where they stand. Moving on ends it. */
  gesture?(kind: 'dance' | 'snowball'): void;
  /** The gesture the hero's body is doing right now, or null. */
  readonly gesturing?: 'dance' | 'snowball' | null;
  /** Playing together: fills in what teammates need to see of this hero. */
  sample?(out: HeroSample): void;
  /**
   * A head-and-shoulders picture of a climber or camp character, rendered from the real
   * figure, as an image address usable in <img src>. Cached per id and expression.
   * Returns null when it cannot be made (no renderer yet).
   */
  /** The climber at camp shows a gesture from the wardrobe; false when it has no movement yet. */
  emote?(id: string): boolean;
  getPortrait?(id: CharacterId | NpcId, opts?: { size?: number; expression?: ExpressionId }): string | null;
}

export interface CreatureInfo {
  readonly id: number;
  readonly kind: CreatureKind;
  readonly position: THREE.Vector3;
  readonly health: number;
  readonly maxHealth: number;
  readonly alerted: boolean;
  readonly boss: boolean;
}

export interface CreaturesApi extends Module {
  spawn(kind: CreatureKind, position: THREE.Vector3, opts?: { difficulty?: number; boss?: boolean }): CreatureInfo;
  list(): readonly CreatureInfo[];
  /** Applies damage to everything inside the arc. Returns how many were hit. */
  damageInArc(origin: THREE.Vector3, direction: THREE.Vector3, range: number, arc: number, damage: number): number;
  /** Frightens creatures inside the radius for a time (flares). Bosses resist. */
  scare(position: THREE.Vector3, radius: number, seconds: number): void;
  /** Lantern light: wraiths inside the radius are held back while it is on. */
  setLantern(on: boolean, radius: number): void;
  clear(): void;
  /** Playing together: news from the party. */
  receive?(event: IncomingEvent): void;
}

export interface UpgradeView {
  id: string;
  nameKey: string;
  descKey: string;
  level: number;
  maxLevel: number;
  /** Cost of the next level in stones; null at max level. */
  cost: number | null;
  /** The cost before the rank's discount, when there is one. */
  fullCost?: number;
}

export interface RouteView {
  id: RouteId;
  unlocked: boolean;
  /** i18n key explaining how to unlock, when locked. */
  lockKey?: string;
  bestScore: number;
  summits: number;
  difficulty: number;
  biomes: BiomeId[];
}

export interface CharacterView {
  id: CharacterId;
  unlocked: boolean;
  cost: number;
  selected: boolean;
}

export interface MetaApi {
  listUpgrades(): UpgradeView[];
  buyUpgrade(id: string): boolean;
  listRoutes(): RouteView[];
  listCharacters(): CharacterView[];
  unlockCharacter(id: CharacterId): boolean;
  selectCharacter(id: CharacterId): void;
  /** Day key and seed of today's shared daily expedition. */
  getDaily(): { dayKey: string; seed: number; routeId: RouteId; bestScore: number };
}

export interface GameplayApi extends Module {
  readonly run: RunStatus | null;
  readonly meta: MetaApi;
  /** i18n key of what 'interact' would do right now, or null when nothing is in reach. */
  readonly interactHint?: string | null;
  createRunPlan(routeId: RouteId, opts?: { daily?: boolean; seed?: number }): RunPlan;
  /** Resets vitals, places obstacles, items and creatures for the plan. World is already built. */
  startRun(plan: RunPlan, characterId: CharacterId): void;
  damagePlayer(amount: number, source: DamageSource, from?: THREE.Vector3): void;
  healPlayer(amount: number): void;
  canRevive(): boolean;
  /** Brings the hero back once per run with part of the vitals restored. */
  revive(): void;
  /** Ends the run, banks rewards into the save, emits 'run:ended' and returns the result. */
  finalizeRun(outcome: RunOutcome): RunResult;
  /** Removes everything spawned for the run. */
  clearRun(): void;
  /** Playing together: news from the party. */
  receive?(event: IncomingEvent): void;
  /** Playing together: what this run is made of, to check that every game built the same one. */
  layoutParts?(): string[];
  /** Playing together: the party has reached the shrine. */
  partySummit?(): void;
}

export interface UiApi extends Module {
  /** True while a modal panel is open and gameplay input should be ignored. */
  readonly modalOpen: boolean;
  toast(key: string, params?: Record<string, string | number>): void;
}

export type SfxId =
  | 'uiTap'
  | 'uiBack'
  | 'uiBuy'
  | 'uiError'
  | 'uiTab'
  | 'uiOpen'
  | 'uiClose'
  | 'uiSelect'
  | 'uiTick'
  | 'uiLocked'
  | 'uiToast'
  | 'uiBest'
  | 'flowStep'
  | 'flowToken'
  | 'gradeStamp'
  | 'medalTap'
  | 'chestOpen'
  | 'rankUp'
  | 'stepGrass'
  | 'stepSnow'
  | 'stepRock'
  | 'stepIce'
  | 'stepWood'
  | 'stepWater'
  | 'jump'
  | 'land'
  | 'dodge'
  | 'axeSwing'
  | 'axeHit'
  | 'hurt'
  | 'death'
  | 'revive'
  | 'pickup'
  | 'relic'
  | 'flare'
  | 'tea'
  | 'lantern'
  | 'iceCrack'
  | 'rockfall'
  | 'avalanche'
  | 'bridgeSnap'
  | 'trap'
  | 'growl'
  | 'roar'
  | 'howl'
  | 'wraith'
  | 'stoneWake'
  | 'checkpoint'
  | 'summit'
  | 'partyJoin'
  | 'partyLeave'
  | 'partyReady'
  | 'partyCount'
  | 'partyPing'
  | 'partyDowned'
  | 'partyRevived';

export type MusicState = 'silent' | 'menu' | 'camp' | 'explore' | 'danger' | 'boss' | 'victory' | 'defeat';

export interface AudioApi extends Module {
  /** Must be called from a user gesture before any sound plays. */
  unlock(): void;
  play(id: SfxId, opts?: { volume?: number; position?: THREE.Vector3; pitch?: number }): void;
  setMusicState(state: MusicState): void;
  /** Re-reads volumes from settings. */
  applySettings(): void;
  /** Suspends or resumes all audio (app paused, ad showing). */
  setSuspended(suspended: boolean): void;
}

export type PurchaseOutcome = 'purchased' | 'cancelled' | 'pending' | 'unavailable' | 'error';

export interface MonetizationApi extends Module {
  /** True on a native Android build where ads and billing exist. False on the web demo. */
  readonly available: boolean;
  readonly adsRemoved: boolean;
  /** True when a revive can be offered: ads removed, or a rewarded ad is loaded. */
  readonly canOfferRevive: boolean;
  /**
   * Called by the flow when a run is finally over. May show one full-screen ad, per policy.
   * With `allowAd: false` the run is still counted but no ad may be shown for it (the app
   * was not in front, or the player backed out of the revive offer).
   */
  onRunEnded(result: RunResult, opts?: { allowAd?: boolean }): Promise<void>;
  /** Resolves true when the reward is earned (or ads are removed). */
  showRewardedRevive(): Promise<boolean>;
  purchaseRemoveAds(): Promise<PurchaseOutcome>;
  restorePurchases(): Promise<boolean>;
  /** Localised price from the store, or a fallback string. */
  getRemoveAdsPrice(): string;
  /** Opens the consent / privacy options form when one is required. */
  openPrivacyOptions(): Promise<void>;
}

export interface JournalPageDef {
  id: string;
  routeId: RouteId;
  titleKey: string;
  bodyKey: string;
}

export interface ContentApi extends Module {
  getJournalPages(): readonly JournalPageDef[];
  /** i18n keys of the lines a camp character can say. */
  getNpcLines(id: NpcId): readonly string[];
  /** i18n keys of loading and run-over tips. */
  getTips(): readonly string[];
}

export interface FlowApi {
  readonly state: GameState;
  /** Result of the run that just finished, while state is 'runOver'. */
  readonly lastResult: RunResult | null;
  readonly runOverPhase: 'none' | 'reviveOffer' | 'results';
  toMenu(): Promise<void>;
  toCamp(): Promise<void>;
  startRun(routeId: RouteId, opts?: { daily?: boolean; seed?: number }): Promise<void>;
  /** Starts the same route again from the results screen. */
  retry(): Promise<void>;
  pause(): void;
  resume(): void;
  abandonRun(): Promise<void>;
  /** From the revive offer: shows the rewarded ad (if needed) and revives on success. */
  acceptRevive(): Promise<boolean>;
  /**
   * From the revive offer: moves on to the results, after a short quiet hold. Say how the
   * offer ended: no ad follows a 'back' press.
   */
  declineRevive(reason?: 'button' | 'timeout' | 'back'): Promise<void>;
  /** The party's result of the run that just finished; null after a run alone. */
  readonly lastCoop?: CoopResult | null;
  /** Called by the co-op session when the party sets off (or this player comes back to it). */
  startCoopRun?(run: CoopRun): Promise<void>;
  /** Called by the co-op session: the run is over for the party. */
  endCoopRun?(result: CoopResult): void;
}

export interface GameClock {
  /** Seconds of unpaused game time. */
  now: number;
  frame: number;
}

export interface GameContext {
  readonly events: EventBus<GameEvents>;
  readonly input: InputState;
  readonly save: SaveStore;
  readonly i18n: I18n;
  readonly debug: DebugOptions;
  readonly clock: GameClock;
  /** Owned and written by gameplay; read by anyone. */
  readonly vitals: Vitals;
  /** Hit-stop and slow motion. Owned by the core loop. */
  readonly feel: FeelApi;
  /** Frame timing per module. Owned by the core loop. */
  readonly perf: PerfApi;
  flow: FlowApi;
  render: RenderApi;
  world: WorldApi;
  player: PlayerApi;
  gameplay: GameplayApi;
  creatures: CreaturesApi;
  ui: UiApi;
  audio: AudioApi;
  monetization: MonetizationApi;
  content: ContentApi;
  /** Flow, missions, rank and the rest of the layer between runs (src/meta). Missing in some tests. */
  progress?: Progress;
  /** The route map (src/map). Missing in some tests. */
  map?: MapApi;
  /** Playing together, menus included. Null until `openNet` has been called. */
  net: NetApi | null;
  /** The run the party is on. Null alone, in the lobby and at camp. */
  coop: CoopRun | null;
  /** Loads the network code on first use. Nothing else in the game does. */
  openNet(): Promise<NetApi>;
}
