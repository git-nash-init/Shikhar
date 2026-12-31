/**
 * The buffers, and the queue that fills them in the background. Effects and loops
 * are kept for good; music is kept within a budget, the least recently wanted
 * piece making way. Anything asked for before it is ready is simply not there
 * yet (and moves to the front of the queue): nothing is ever made on the spot.
 */
import { bakeMusic, renderSfx, type MusicKey, type RenderEnv } from './bake';
import { GROUPS, runGroup, sfxRate, takesOf } from './catalog';
import { bakeLayer, LOOP_DEFS, type LoopId } from './loopBake';
import { RenderQueue, type Scheduler } from './queue';
import { SFX, type AnySfxId } from './sfx';
import { buildNoise, type NoiseSet } from './synth';

/** Bytes of music kept at once (32-bit samples). */
export const MUSIC_BUDGET = 3.8 * 1024 * 1024;

/** Lower is made sooner: what was just asked for, the interface and feet, the music now due, then the rest. */
const RANK = { wanted: 0, boot: 1, playing: 2, run: 3, hero: 4, campLoops: 5, music: 6, loops: 7, rest: 8 } as const;

const bytesOf = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;

export function browserEnv(): RenderEnv | null {
  const Ctor = typeof window === 'undefined' ? undefined : ((window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext ?? undefined);
  if (!Ctor) return null;
  const noise = new Map<number, NoiseSet>();
  let maker: OfflineAudioContext | null = null;
  const offline = (length: number, rate: number) => new Ctor(1, Math.max(1, length), rate);
  return {
    offline,
    buffer(data, rate) {
      maker ??= offline(1, rate);
      const buffer = maker.createBuffer(1, data.length, rate);
      buffer.getChannelData(0).set(data);
      return buffer;
    },
    noise(rate) {
      let set = noise.get(rate);
      if (!set) noise.set(rate, (set = buildNoise(offline(1, rate))));
      return set;
    },
    release: () => noise.clear(),
  };
}

export function browserScheduler(): Scheduler {
  return {
    now: () => performance.now(),
    later: (fn, delay) => void setTimeout(fn, delay),
  };
}

interface Music {
  buffer: AudioBuffer;
  used: number;
}

export class SoundStore {
  readonly queue: RenderQueue;
  private readonly effects = new Map<AnySfxId, AudioBuffer[]>();
  private readonly loops = new Map<LoopId, AudioBuffer>();
  private readonly music = new Map<MusicKey, Music>();
  private readonly asked = new Set<string>();
  /** Pieces that may not be thrown out: playing, or about to be. */
  private keep: ReadonlySet<MusicKey> = new Set();
  private clock = 0;
  private readonly born: number;
  /** Milliseconds after creation at which each group was complete. */
  readonly ready: Record<string, number> = {};
  private readonly waiting = new Map<string, number>();

  constructor(
    /** Null where nothing can be rendered: the store then stays empty. */
    private env: RenderEnv | null,
    scheduler: Scheduler,
    private seed = 1,
    private musicBudget = MUSIC_BUDGET,
  ) {
    this.queue = new RenderQueue(scheduler);
    this.born = scheduler.now();
    this.scheduler = scheduler;
    this.queue.onIdle = () => this.env?.release();
  }

  private readonly scheduler: Scheduler;

  private done(group: string | undefined): void {
    if (!group) return;
    const left = (this.waiting.get(group) ?? 1) - 1;
    this.waiting.set(group, left);
    if (left === 0) this.ready[group] = Math.round(this.scheduler.now() - this.born);
  }

  private count(group: string | undefined, jobs: number): void {
    if (group) this.waiting.set(group, (this.waiting.get(group) ?? 0) + jobs);
  }

  private askSfx(id: AnySfxId, rank: number, group?: string): void {
    if (!this.env || this.asked.has(`sfx:${id}:`)) return;
    const env = this.env;
    this.asked.add(`sfx:${id}:`);
    const takes = takesOf(id);
    this.count(group, takes);
    for (let take = 0; take < takes; take++) {
      this.queue.add({
        key: `sfx:${id}:${take}`,
        rank,
        run: async () => {
          try {
            const buffer = await renderSfx(env, id, take, sfxRate(id));
            const list = this.effects.get(id);
            if (list) list.push(buffer);
            else this.effects.set(id, [buffer]);
          } finally {
            this.done(group);
          }
        },
      });
    }
  }

  private askLoop(id: LoopId, rank: number, group?: string): void {
    if (!this.env || this.asked.has(`loop:${id}`)) return;
    const env = this.env;
    this.asked.add(`loop:${id}`);
    const def = LOOP_DEFS[id];
    const data = new Float32Array(Math.round(def.seconds * def.rate));
    this.count(group, def.layers.length);
    def.layers.forEach((layer, i) => {
      this.queue.add({
        key: `loop:${id}`,
        rank,
        run: () => {
          bakeLayer(data, def.rate, layer, 101 + i * 977);
          if (i === def.layers.length - 1) this.loops.set(id, env.buffer(data, def.rate));
          this.done(group);
        },
      });
    });
  }

  private askMusic(key: MusicKey, rank: number): void {
    if (!this.env || this.music.has(key)) return;
    if (this.asked.has(`music:${key}`)) {
      this.queue.promote(`music:${key}`, rank);
      return;
    }
    this.asked.add(`music:${key}`);
    const bake = bakeMusic(this.env, key, this.seed);
    bake.steps.forEach((step, i) => {
      this.queue.add({
        key: `music:${key}`,
        rank,
        run: () => {
          const finish = () => {
            if (i === bake.steps.length - 1) this.keepMusic(key, bake.result());
          };
          const result = step();
          return result ? result.then(finish) : finish();
        },
      });
    });
  }

  private keepMusic(key: MusicKey, buffer: AudioBuffer): void {
    this.music.set(key, { buffer, used: ++this.clock });
    let total = this.musicBytes;
    while (total > this.musicBudget) {
      let oldest: MusicKey | null = null;
      for (const [other, entry] of this.music) {
        if (other === key || this.keep.has(other)) continue;
        if (oldest === null || entry.used < (this.music.get(oldest) as Music).used) oldest = other;
      }
      if (oldest === null) break;
      total -= bytesOf((this.music.get(oldest) as Music).buffer);
      this.music.delete(oldest);
      this.asked.delete(`music:${oldest}`);
    }
  }

  // ------------------------------------------------------------ groups

  /** At start-up: the interface and the feet first, the rest behind them. */
  start(): void {
    for (const id of GROUPS.boot) this.askSfx(id, RANK.boot, 'boot');
    for (const id of GROUPS.hero) this.askSfx(id, RANK.hero, 'hero');
    for (const id of ['wind', 'fire', 'rustle'] as const) this.askLoop(id, RANK.campLoops, 'campLoops');
    for (const id of runGroup()) this.askSfx(id, RANK.rest, 'run');
    for (const id of Object.keys(LOOP_DEFS) as LoopId[]) this.askLoop(id, id.includes(':') ? RANK.rest : RANK.loops, id.includes(':') ? 'beds' : 'loops');
  }

  /** A run is loading: its creatures, hazards, beds and ambience come first. */
  loadRun(): void {
    for (const id of runGroup()) this.queue.promote(`sfx:${id}:`, RANK.run);
    this.queue.promote('loop:', RANK.run);
    this.queue.promote('sfx:', RANK.hero);
  }

  // ------------------------------------------------------------ fetching

  /** A take of an effect, or undefined while none is ready. */
  take(id: AnySfxId, pick: number): AudioBuffer | undefined {
    const list = this.effects.get(id);
    if (!list || list.length === 0) {
      if (SFX[id]) {
        this.askSfx(id, RANK.wanted);
        this.queue.promote(`sfx:${id}:`, RANK.wanted);
      }
      return undefined;
    }
    return list[Math.floor(pick * list.length) % list.length];
  }

  loop(id: LoopId): AudioBuffer | undefined {
    const buffer = this.loops.get(id);
    if (!buffer) {
      this.askLoop(id, RANK.wanted);
      this.queue.promote(`loop:${id}`, RANK.wanted);
    }
    return buffer;
  }

  /** The piece asked for now, or undefined while it is being made. */
  piece(key: MusicKey): AudioBuffer | undefined {
    const entry = this.music.get(key);
    if (entry) {
      entry.used = ++this.clock;
      return entry.buffer;
    }
    this.askMusic(key, RANK.playing);
    return undefined;
  }

  /**
   * What the music needs: `current` first, then what is likely to follow, within
   * the budget. The first of the list are also protected from being thrown out.
   */
  wantMusic(current: readonly MusicKey[], next: readonly MusicKey[] = []): void {
    this.keep = new Set(current);
    for (const key of current) this.askMusic(key, RANK.playing);
    for (const key of next) this.askMusic(key, RANK.music);
  }

  hasMusic(key: MusicKey): boolean {
    return this.music.has(key);
  }

  get musicKeys(): MusicKey[] {
    return [...this.music.keys()];
  }

  private get musicBytes(): number {
    let total = 0;
    for (const entry of this.music.values()) total += bytesOf(entry.buffer);
    return total;
  }

  /** Every buffer held, by name, for measurement. */
  *entries(): Generator<[string, AudioBuffer]> {
    for (const [id, list] of this.effects) for (let i = 0; i < list.length; i++) yield [`${id}#${i}`, list[i]];
    for (const [id, buffer] of this.loops) yield [`loop:${id}`, buffer];
    for (const [key, entry] of this.music) yield [`music:${key}`, entry.buffer];
  }

  memory(): { effects: number; loops: number; music: number; total: number } {
    let effects = 0;
    for (const list of this.effects.values()) for (const b of list) effects += bytesOf(b);
    let loops = 0;
    for (const b of this.loops.values()) loops += bytesOf(b);
    const music = this.musicBytes;
    return { effects, loops, music, total: effects + loops + music };
  }

  dispose(): void {
    this.queue.clear();
    this.effects.clear();
    this.loops.clear();
    this.music.clear();
    this.env?.release();
  }
}

