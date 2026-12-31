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
    for (const name of ['Gain', 'Oscillator', 'BiquadFilter', 'BufferSource', 'StereoPanner', 'Convolver', 'DynamicsCompressor', 'WaveShaper', 'PeriodicWave']) {
      (this as any)[`create${name}`] = () => stub();
    }
  }
}

const doc = { hidden: false, listeners: new Map<string, () => void>(), addEventListener(t: string, f: () => void) { this.listeners.set(t, f); }, removeEventListener() {} };

function harness(mute = false) {
  const events = new EventBus<GameEvents>();
  const flow = { state: 'run' as GameState };
  const creatures: { alerted: boolean; boss: boolean; health: number; position: { x: number; y: number; z: number } }[] = [];
  const ctx = {
    events,
    flow,
    debug: { mute, enabled: false },
    save: { data: { settings: { masterVolume: 1, musicVolume: 1, sfxVolume: 1 } } },
    creatures: { list: () => creatures },
    player: { position: { x: 0, y: 0, z: 0 } },
  } as unknown as GameContext;
  const audio: AudioApi = createAudio(ctx);
  audio.init?.();
  return { ctx, events, flow, creatures, audio };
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
    vi.spyOn(MusicPlayer.prototype, 'advance').mockImplementation(() => {});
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

});
