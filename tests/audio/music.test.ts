/** The player's scheduling, against a context that only keeps time. */
import { describe, expect, it } from 'vitest';
import { MusicPlayer } from '../../src/audio/music';
import * as theory from '../../src/audio/theory';
import type { Bank } from '../../src/audio/synth';

function stub(): any {
  const store: Record<string | symbol, unknown> = {};
  return new Proxy(function () {}, {
    get: (_, key) => (key in store ? store[key] : (store[key] = stub())),
    set: (_, key, value) => ((store[key] = value), true),
    apply: () => stub(),
  });
}

describe('music player', () => {
  it('keeps the old state playing up to the bar line, then changes', () => {
    const ac = stub();
    ac.currentTime = 0;
    const player = new MusicPlayer(ac, { white: { duration: 1 }, pink: { duration: 1 } } as unknown as Bank, stub(), 1);
    /** The state actually being scored, as opposed to the one asked for. */
    const playing = () => (player as unknown as { section: { state: string } | null }).section?.state;
    const runTo = (end: number) => {
      for (; ac.currentTime < end; ac.currentTime += 0.1) player.advance(ac.currentTime + 0.5);
    };
    player.setState('explore');
    runTo(1);
    player.setState('camp');
    const bar = (60 / theory.STYLES.explore.bpm) * 4;
    runTo(bar - 0.7);
    expect(playing()).toBe('explore');
    runTo(bar);
    expect(playing()).toBe('camp');
    // Urgent changes do not wait for the bar.
    player.setState('danger');
    runTo(ac.currentTime + 1.1);
    expect(playing()).toBe('danger');
  });
});
