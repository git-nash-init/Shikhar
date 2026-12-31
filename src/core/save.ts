import type { CharacterId, CreatureKind, Language, QualityTier, RouteId } from './types';

export const SAVE_VERSION = 1;
const STORAGE_KEY = 'shikhar.save.v1';

export interface Settings {
  quality: 'auto' | QualityTier;
  /** 30 or 60. */
  fpsCap: number;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  haptics: boolean;
  language: Language;
  invertY: boolean;
  /** Camera look sensitivity multiplier, 0.4 .. 2. */
  sensitivity: number;
  leftHanded: boolean;
  /** Turns off slow motion, hit-stop, screen shake and large interface motion. */
  reduceMotion: boolean;
  /**
   * Live blur behind the glass panels. 'auto' is off on phones and tablets, where blurring
   * over the game picture is costly, and on elsewhere. Off still looks like frosted glass.
   */
  glassBlur: 'auto' | 'on' | 'off';
  /** Shows the frame-rate and timing readout. */
  showPerf: boolean;
}

export interface SaveData {
  version: number;
  /** Currency, earned only by playing. */
  stones: number;
  relics: number;
  unlockedCharacters: CharacterId[];
  selectedCharacter: CharacterId;
  /** Routes summited at least once. Unlocks follow from ROUTES[].requires. */
  summitedRoutes: RouteId[];
  upgrades: Record<string, number>;
  journal: string[];
  bestiary: CreatureKind[];
  stats: {
    runs: number;
    summits: number;
    deaths: number;
    kills: number;
    totalDistance: number;
    playSeconds: number;
    bestScore: Partial<Record<RouteId, number>>;
    summitsByRoute: Partial<Record<RouteId, number>>;
  };
  daily: { dayKey: string; bestScore: number };
  settings: Settings;
  tutorialDone: boolean;
  /** Cached entitlement; the store is asked again on every launch. */
  adsRemoved: boolean;
  /** Private persisted data per module, keyed by module name. */
  modules: Record<string, unknown>;
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    stones: 0,
    relics: 0,
    unlockedCharacters: ['tara'],
    selectedCharacter: 'tara',
    summitedRoutes: [],
    upgrades: {},
    journal: [],
    bestiary: [],
    stats: {
      runs: 0,
      summits: 0,
      deaths: 0,
      kills: 0,
      totalDistance: 0,
      playSeconds: 0,
      bestScore: {},
      summitsByRoute: {},
    },
    daily: { dayKey: '', bestScore: 0 },
    settings: {
      quality: 'auto',
      fpsCap: 30,
      masterVolume: 0.9,
      musicVolume: 0.6,
      sfxVolume: 0.9,
      haptics: true,
      language: 'en',
      invertY: false,
      sensitivity: 1,
      leftHanded: false,
      reduceMotion: false,
      glassBlur: 'auto',
      showPerf: false,
    },
    tutorialDone: false,
    adsRemoved: false,
    modules: {},
  };
}

/**
 * Brings any older or damaged save up to the current shape. Unknown fields are
 * dropped, missing ones take their defaults, so a bad save never blocks play.
 */
export function migrateSave(raw: unknown): SaveData {
  const base = defaultSave();
  if (!raw || typeof raw !== 'object') return base;
  const data = raw as Partial<SaveData>;
  const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  const list = <T>(value: unknown, fallback: T[]) => (Array.isArray(value) ? (value as T[]) : fallback);
  const out: SaveData = {
    ...base,
    stones: Math.max(0, Math.floor(num(data.stones, 0))),
    relics: Math.max(0, Math.floor(num(data.relics, 0))),
    unlockedCharacters: list(data.unlockedCharacters, base.unlockedCharacters),
    selectedCharacter: (data.selectedCharacter as CharacterId) ?? base.selectedCharacter,
    summitedRoutes: list(data.summitedRoutes, []),
    upgrades: data.upgrades && typeof data.upgrades === 'object' ? { ...data.upgrades } : {},
    journal: list(data.journal, []),
    bestiary: list(data.bestiary, []),
    stats: { ...base.stats, ...(data.stats ?? {}) },
    daily: { ...base.daily, ...(data.daily ?? {}) },
    settings: { ...base.settings, ...(data.settings ?? {}) },
    tutorialDone: data.tutorialDone === true,
    adsRemoved: data.adsRemoved === true,
    modules: data.modules && typeof data.modules === 'object' ? { ...data.modules } : {},
  };
  // A setting outside its allowed values (hand-edited or damaged save) takes the default.
  const settings = out.settings;
  const defaults = base.settings;
  if (settings.language !== 'en' && settings.language !== 'hi') settings.language = defaults.language;
  if (!['auto', 'low', 'medium', 'high'].includes(settings.quality)) settings.quality = defaults.quality;
  settings.fpsCap = settings.fpsCap === 60 ? 60 : 30;
  for (const key of ['masterVolume', 'musicVolume', 'sfxVolume'] as const) {
    settings[key] = Math.min(1, Math.max(0, num(settings[key], defaults[key])));
  }
  settings.sensitivity = Math.min(3, Math.max(0.2, num(settings.sensitivity, defaults.sensitivity)));
  if (!['auto', 'on', 'off'].includes(settings.glassBlur)) settings.glassBlur = defaults.glassBlur;
  for (const key of ['haptics', 'invertY', 'leftHanded', 'reduceMotion', 'showPerf'] as const) {
    if (typeof settings[key] !== 'boolean') settings[key] = defaults[key];
  }
  if (!out.unlockedCharacters.includes('tara')) out.unlockedCharacters.unshift('tara');
  if (!out.unlockedCharacters.includes(out.selectedCharacter)) out.selectedCharacter = 'tara';
  out.stats.bestScore = { ...(out.stats.bestScore ?? {}) };
  out.stats.summitsByRoute = { ...(out.stats.summitsByRoute ?? {}) };
  out.version = SAVE_VERSION;
  return out;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Holds the save in memory and writes it to storage, debounced. */
export class SaveStore {
  data: SaveData;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private storage: StorageLike | null) {
    this.data = this.read();
  }

  private read(): SaveData {
    let text: string | null | undefined = null;
    try {
      text = this.storage?.getItem(STORAGE_KEY);
      return migrateSave(text ? JSON.parse(text) : null);
    } catch {
      // Keep the unreadable text aside before the next write replaces it.
      try {
        if (text) this.storage?.setItem(`${STORAGE_KEY}.unreadable`, text);
      } catch {
        // Storage is full or unavailable: nothing more can be done here.
      }
      return defaultSave();
    }
  }

  /** Schedules a write shortly; safe to call often. */
  commit(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => this.flush(), 400);
  }

  /** Writes immediately (app going to the background, run finished). */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (error) {
      console.warn('[save] could not write', error);
    }
  }

  /** Reads and writes a module's private slot. */
  module<T>(name: string, fallback: T): T {
    const existing = this.data.modules[name];
    if (existing && typeof existing === 'object') return existing as T;
    this.data.modules[name] = fallback;
    return fallback;
  }

  reset(): void {
    this.data = defaultSave();
    this.flush();
  }
}
