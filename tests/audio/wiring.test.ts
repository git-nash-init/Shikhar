/** The whole module driven by real events, with a stand-in AudioContext. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/core/events';
import type { AudioApi, GameContext, GameEvents, GameState } from '../../src/core/types';
import { createAudio } from '../../src/audio';
import { Mixer } from '../../src/audio/mixer';
import { MusicPlayer } from '../../src/audio/music';

/** Any method or AudioParam exists and does nothing. */
function stub(overrides: Record<string, unknown> = {}): any {
  const store: Record<string | symbol, unknown> = { ...overrides };
  return new Proxy(function () {}, {
    get: (_, key) => {
      if (!(key in store)) store[key] = key === 'then' ? undefined : stub();
      return store[key];
    },
    set: (_, key, value) => ((store[key] = value), true),
    apply: () => stub(),
  });
}

let contexts: FakeContext[] = [];

class FakeContext {
  state = 'suspended';
  currentTime = 0;
  sampleRate = 8000;
  destination = stub();
  resume = vi.fn(async () => void (this.state = 'running'));
  suspend = vi.fn(async () => void (this.state = 'suspended'));
  close = vi.fn(async () => void (this.state = 'closed'));
  createBuffer = (_c: number, length: number) => {
    const data = new Float32Array(length);
    return { duration: length / 8000, getChannelData: () => data };
  };
  constructor() {
    contexts.push(this);
    for (const name of ['Gain', 'Oscillator', 'BiquadFilter', 'BufferSource', 'StereoPanner', 'Delay', 'DynamicsCompressor', 'WaveShaper', 'PeriodicWave']) {
      (this as any)[`create${name}`] = () => stub();
    }
  }
}

const doc = { hidden: false, listeners: new Map<string, () => void>(), addEventListener(t: string, f: () => void) { this.listeners.set(t, f); }, removeEventListener() {} };

function harness(mute = false) {
  const events = new EventBus<GameEvents>();
  const flow = { state: 'run' as GameState };
  const creatures: { kind?: string; alerted: boolean; boss: boolean; health: number; maxHealth?: number; position: { x: number; y: number; z: number } }[] = [];
  const feel = { timeScale: 1 };
  const vitals = { health: 100, maxHealth: 100, warmth: 100, maxWarmth: 100, stamina: 100, maxStamina: 100 };
  const ctx = {
    events,
    flow,
    debug: { mute, enabled: false },
    save: { data: { settings: { masterVolume: 1, musicVolume: 1, sfxVolume: 1 } } },
    creatures: { list: () => creatures },
    player: { position: { x: 0, y: 0, z: 0 } },
    feel,
    vitals,
  } as unknown as GameContext;
  const audio: AudioApi = createAudio(ctx);
  audio.init?.();
  return { ctx, events, flow, creatures, audio, feel, vitals };
}

describe('audio module', () => {
  let played: string[];
  let music: string[];
  let clock = 1000;

  beforeEach(() => {
    contexts = [];
    played = [];
    music = [];
    doc.hidden = false;
    vi.stubGlobal('window', { AudioContext: FakeContext, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('document', doc);
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100));
    vi.spyOn(Mixer.prototype, 'play').mockImplementation((id) => (played.push(id), true));
    vi.spyOn(MusicPlayer.prototype, 'setState').mockImplementation((s) => void music.push(s));
    vi.spyOn(MusicPlayer.prototype, 'update').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('ignores everything before unlock and when muted', () => {
    const a = harness();
    a.audio.play('jump');
    a.audio.update?.(1);
    a.audio.setSuspended(true);
    a.audio.setSuspended(false);
    a.audio.applySettings();
    a.events.emit('player:jump', {});
    expect(contexts.length).toBe(0);
    const b = harness(true);
    b.audio.unlock();
    b.audio.play('jump');
    expect(contexts.length).toBe(0);
    expect(played).toEqual([]);
  });

  it('renders nothing at all when muted', () => {
    const made = vi.fn();
    vi.stubGlobal('window', { AudioContext: FakeContext, OfflineAudioContext: made, addEventListener() {}, removeEventListener() {} });
    const a = harness(true);
    a.audio.unlock();
    a.audio.play('jump');
    expect(made).not.toHaveBeenCalled();
    expect(contexts.length).toBe(0);
  });

  it('creates one context however often it is unlocked, and survives a missing one', () => {
    const a = harness();
    a.audio.unlock();
    a.audio.unlock();
    expect(contexts.length).toBe(1);
    vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
    const b = harness();
    expect(() => {
      b.audio.unlock();
      b.audio.play('jump');
      b.audio.update?.(1);
    }).not.toThrow();
  });

  it('turns game events into sounds', () => {
    const { events, audio } = harness();
    audio.unlock();
    const p = undefined as never;
    const expectPlay = (id: string, fire: () => void) => {
      played.length = 0;
      fire();
      expect(played).toEqual([id]);
    };
    expectPlay('stepSnow', () => events.emit('player:step', { surface: 'snow', sprint: true }));
    expectPlay('jump', () => events.emit('player:jump', {}));
    expectPlay('land', () => events.emit('player:land', { impact: 6 }));
    expectPlay('dodge', () => events.emit('player:dodge', {}));
    expectPlay('axeSwing', () => events.emit('player:attack', { origin: p, direction: p, range: 2, arc: 1, damage: 5 }));
    expectPlay('axeHit', () => events.emit('creature:hit', { kind: 'wolf', position: p, damage: 5 }));
    expectPlay('hurt', () => events.emit('player:damaged', { amount: 5, source: 'wolf', healthAfter: 50 }));
    expectPlay('death', () => events.emit('player:died', { cause: 'wolf' }));
    expectPlay('revive', () => events.emit('run:revived', {}));
    expectPlay('relic', () => events.emit('item:collected', { kind: 'relic', amount: 1, position: p }));
    expectPlay('pickup', () => events.emit('item:collected', { kind: 'stone', amount: 1, position: p }));
    expectPlay('tea', () => events.emit('item:used', { kind: 'tea' }));
    expectPlay('trap', () => events.emit('hazard:triggered', { kind: 'spikeTrap', position: p }));
    expectPlay('howl', () => events.emit('creature:alert', { kind: 'wolf', position: p }));
    expectPlay('knock', () => events.emit('creature:attack', { kind: 'guardian', position: p }));
    expectPlay('roar', () => events.emit('creature:alert', { kind: 'yeti', position: p }));
    expectPlay('checkpoint', () => events.emit('checkpoint:reached', { index: 1 }));
    expectPlay('summit', () => events.emit('run:summit', {}));
  });

  it('plays a moment once when an event and a direct call coincide', () => {
    const { events, audio } = harness();
    audio.unlock();
    vi.mocked(performance.now).mockReturnValue(5_000_000);
    events.emit('player:jump', {});
    audio.play('jump');
    expect(played).toEqual(['jump']);
  });

  it('does not grunt on every tick of cold damage', () => {
    const { events, audio } = harness();
    audio.unlock();
    for (let i = 0; i < 20; i++) events.emit('player:damaged', { amount: 1, source: 'cold', healthAfter: 50 });
    expect(played).toEqual(['hurt']);
  });

  it('suspends for ads and the background, and resumes only when both allow', () => {
    vi.useFakeTimers();
    const { audio } = harness();
    audio.unlock();
    const context = contexts[0];
    audio.setSuspended(true);
    vi.runAllTimers();
    expect(context.state).toBe('suspended');
    audio.unlock();
    expect(context.state).toBe('suspended');
    audio.play('jump');
    expect(played).toEqual([]);
    doc.hidden = true;
    doc.listeners.get('visibilitychange')!();
    audio.setSuspended(false);
    expect(context.state).toBe('suspended');
    doc.hidden = false;
    doc.listeners.get('visibilitychange')!();
    expect(context.state).toBe('running');
    vi.useRealTimers();
  });

  it('drives the music from the game by itself', () => {
    const { events, flow, creatures, audio } = harness();
    audio.unlock();
    const tick = () => {
      audio.update?.(0.3);
      return music[music.length - 1];
    };
    const to = (state: GameState) => {
      const from = flow.state;
      flow.state = state;
      events.emit('state:changed', { from, to: state });
      return music[music.length - 1];
    };
    expect(to('menu')).toBe('menu');
    expect(to('camp')).toBe('camp');
    expect(to('run')).toBe('explore');
    creatures.push({ alerted: true, boss: false, health: 5, position: { x: 10, y: 0, z: 0 } });
    expect(tick()).toBe('danger');
    creatures[0].boss = true;
    expect(tick()).toBe('boss');
    creatures.length = 0;
    for (let i = 0; i < 60; i++) tick();
    expect(tick()).toBe('explore');
    audio.setMusicState('silent');
    expect(tick()).toBe('silent');
    expect(to('paused')).toBe('explore');
    to('run');
    events.emit('run:summit', {});
    expect(to('runOver')).toBe('victory');
    to('camp');
    to('run');
    events.emit('player:died', { cause: 'fall' });
    expect(to('runOver')).toBe('defeat');
  });
  it('gives the blow that downs the hero one sound, not a grunt on top of it', () => {
    const { events, audio } = harness();
    audio.unlock();
    events.emit('player:damaged', { amount: 10, source: 'wolf', healthAfter: 0 });
    events.emit('player:died', { cause: 'wolf' });
    expect(played).toEqual(['death']);
  });


  /** Runs the module's clock for `seconds` of real time. */
  const run = (audio: AudioApi, seconds: number) => {
    for (let t = 0; t < seconds - 1e-9; t += 0.05) audio.update?.(0.05);
  };
  const count = (id: string) => played.filter((p) => p === id).length;

  it('follows the time scale: one hit-stop accent, one drop and one snap back', () => {
    const { audio, feel } = harness();
    audio.unlock();
    feel.timeScale = 0;
    run(audio, 0.15);
    feel.timeScale = 1;
    run(audio, 0.1);
    expect(count('hitStop')).toBe(1);
    expect(count('slowIn')).toBe(0);
    feel.timeScale = 0.35;
    run(audio, 0.5);
    feel.timeScale = 0;
    run(audio, 0.1);
    feel.timeScale = 0.35;
    run(audio, 0.3);
    feel.timeScale = 1;
    run(audio, 0.3);
    expect(count('slowIn')).toBe(1);
    expect(count('slowOut')).toBe(1);
  });

  it('scores a near miss once however often it is reported', () => {
    const { events, audio } = harness();
    audio.unlock();
    events.emit('thrill:nearMiss', { source: 'rockfall' });
    events.emit('thrill:nearMiss', { source: 'rockfall' });
    expect(count('nearMiss')).toBe(1);
  });

  it('gives a set piece a start, a bed and an ending, and does not double the hazard', () => {
    const { events, audio } = harness();
    audio.unlock();
    const p = undefined as never;
    events.emit('setPiece:started', { kind: 'avalancheChase' });
    events.emit('setPiece:started', { kind: 'avalancheChase' });
    events.emit('hazard:triggered', { kind: 'avalanche', position: p });
    run(audio, 6);
    expect(count('stingAvalanche')).toBe(1);
    expect(count('avalanche')).toBe(0);
    expect(count('debrisThud')).toBeGreaterThan(2);
    expect(music[music.length - 1]).toBe('setpiece');
    events.emit('setPiece:ended', { kind: 'avalancheChase', survived: true });
    events.emit('setPiece:ended', { kind: 'avalancheChase', survived: true });
    expect(count('release')).toBe(1);
    const thuds = count('debrisThud');
    run(audio, 2);
    expect(count('debrisThud')).toBe(thuds);
    expect(music[music.length - 1]).toBe('explore');
  });

  it('ends a set piece with an impact when the hero falls to it, once', () => {
    const { events, audio } = harness();
    audio.unlock();
    events.emit('setPiece:started', { kind: 'rockslide' });
    events.emit('player:died', { cause: 'rockfall' });
    events.emit('setPiece:ended', { kind: 'rockslide', survived: false });
    expect(count('caughtImpact')).toBe(1);
  });

  it('holds the boss roar through the hush, then lets the creature use its own voice', () => {
    const { events, audio, creatures } = harness();
    audio.unlock();
    creatures.push({ kind: 'yeti', alerted: true, boss: true, health: 300, maxHealth: 300, position: { x: 8, y: 0, z: 0 } });
    const p = undefined as never;
    events.emit('thrill:cinematic', { kind: 'bossIntro', seconds: 3 });
    events.emit('creature:alert', { kind: 'yeti', position: p });
    expect(count('roar')).toBe(0);
    expect(count('bossDrone')).toBe(1);
    run(audio, 1);
    expect(music[music.length - 1]).toBe('silent');
    run(audio, 1.5);
    expect(count('roar')).toBe(1);
    expect(count('bossRoar')).toBe(0);
    expect(music[music.length - 1]).toBe('boss');
  });

  it('uses its own roar when the boss has no voice, and scores the other cinematics', () => {
    const { events, audio } = harness();
    audio.unlock();
    events.emit('thrill:cinematic', { kind: 'bossIntro', seconds: 2.5 });
    run(audio, 3);
    expect(count('bossRoar')).toBe(1);
    events.emit('thrill:cinematic', { kind: 'bossDown', seconds: 2.5 });
    expect(count('bossFinal')).toBe(1);
    expect(count('bossTail')).toBe(1);
    events.emit('thrill:cinematic', { kind: 'summit', seconds: 4 });
    expect(count('summitScore')).toBe(1);
  });

  it('beats and breathes when the hero is failing, and stops when they are well', () => {
    const { audio, vitals } = harness();
    audio.unlock();
    run(audio, 2);
    expect(count('heartbeat')).toBe(0);
    vitals.health = 10;
    vitals.stamina = 5;
    run(audio, 4);
    expect(count('heartbeat')).toBeGreaterThanOrEqual(7);
    expect(count('breathHard')).toBeGreaterThanOrEqual(3);
    expect(count('breathShiver')).toBe(0);
    vitals.health = 100;
    vitals.stamina = 100;
    vitals.warmth = 5;
    const beats = count('heartbeat');
    run(audio, 4);
    expect(count('heartbeat')).toBe(beats);
    expect(count('breathShiver')).toBeGreaterThanOrEqual(2);
  });

  it('keeps quiet while paused', () => {
    const { audio, flow, vitals } = harness();
    audio.unlock();
    vitals.health = 10;
    flow.state = 'paused';
    run(audio, 3);
    expect(played).toEqual([]);
  });

  it('reveals the results, and marks a new best a moment later', () => {
    const { events, flow, audio } = harness();
    audio.unlock();
    flow.state = 'runOver';
    events.emit('runOver:phase', { phase: 'results', result: { isBest: true } as never });
    expect(count('uiReveal')).toBe(1);
    expect(count('uiBest')).toBe(0);
    run(audio, 1.2);
    expect(count('uiBest')).toBe(1);
    events.emit('ui:toast', { key: 'x' });
    expect(count('uiToast')).toBe(1);
  });
});
