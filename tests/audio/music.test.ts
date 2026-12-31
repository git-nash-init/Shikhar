/** The player's changes of loop, against a context that only keeps time. */
import { describe, expect, it } from 'vitest';
import { barSeconds, MUSIC, type MusicKey } from '../../src/audio/bake';
import { musicKey, MusicPlayer } from '../../src/audio/music';
import type { SoundStore } from '../../src/audio/store';

interface Source {
  buffer?: { duration: number };
  loop?: boolean;
  loopStart?: number;
  started?: [number, number];
  stopped?: number;
}

function harness() {
  const sources: Source[] = [];
  const param = { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  const ac = {
    currentTime: 0,
    createGain: () => ({ gain: { ...param }, connect() {}, disconnect() {} }),
    createBufferSource: () => {
      const s: Source & Record<string, unknown> = {
        connect() {},
        disconnect() {},
        start(at: number, offset: number) {
          s.started = [at, offset];
        },
        stop(at: number) {
          s.stopped = at;
        },
      };
      sources.push(s);
      return s;
    },
  };
  const missing = new Set<MusicKey>();
  const store = {
    piece: (key: MusicKey) => (missing.has(key) ? undefined : { duration: barSeconds(MUSIC[key].state) * MUSIC[key].bars }),
  } as unknown as SoundStore;
  const player = new MusicPlayer(ac as unknown as BaseAudioContext, store, {} as AudioNode);
  const runTo = (end: number) => {
    for (; ac.currentTime < end; ac.currentTime += 0.1) player.update();
  };
  return { ac, player, sources, missing, runTo };
}

describe('music player', () => {
  it('keeps the old loop playing up to the bar line, then changes', () => {
    const { ac, player, sources, runTo } = harness();
    player.setState('explore');
    runTo(1);
    player.setState('camp');
    const bar = barSeconds('explore');
    runTo(bar - 0.6);
    expect(player.playing).toBe('explore');
    runTo(bar);
    expect(player.playing).toBe('camp');
    expect(sources[1].started![0]).toBeCloseTo(0.05 + bar, 5);
    expect(sources[0].stopped).toBeGreaterThan(sources[1].started![0]);
    // Urgent changes do not wait for the bar.
    player.setState('danger');
    runTo(ac.currentTime + 1.2);
    expect(player.playing).toBe('danger');
    expect(sources[2].loop).toBe(true);
  });

  it('plays on until the next loop has been rendered', () => {
    const { player, missing, runTo, sources } = harness();
    player.setState('explore');
    runTo(1);
    missing.add('danger');
    player.setState('danger');
    runTo(8);
    expect(player.playing).toBe('explore');
    expect(sources.length).toBe(1);
    missing.delete('danger');
    runTo(9.5);
    expect(player.playing).toBe('danger');
  });

  it('keeps its place in the bar when the boss fight turns', () => {
    const { player, sources, runTo } = harness();
    player.setState('boss');
    runTo(1);
    player.setIntensity(1);
    runTo(5);
    expect(player.playing).toBe('boss1');
    const [at, offset] = sources[1].started!;
    expect(at - 0.05).toBeCloseTo(barSeconds('boss'), 5);
    expect(offset).toBeCloseTo(at - 0.05, 5);
  });

  it('loops victory after its fanfare and plays defeat once', () => {
    const { player, sources, runTo } = harness();
    player.setState('victory');
    runTo(0.2);
    expect(sources[0].loopStart).toBeCloseTo(4 * barSeconds('victory'), 3);
    player.setState('defeat');
    runTo(3);
    expect(sources[1].loop).toBeFalsy();
  });

  it('names a loop for every state and boss phase', () => {
    expect(musicKey('silent', 0)).toBeNull();
    expect(musicKey('boss', 2)).toBe('boss2');
    expect(musicKey('boss', 7)).toBe('boss2');
    for (const state of ['menu', 'camp', 'explore', 'danger', 'setpiece', 'victory', 'defeat'] as const) expect(MUSIC[musicKey(state, 0)!].state).toBe(state);
  });
});
