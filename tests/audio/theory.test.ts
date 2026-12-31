import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import type { MusicState } from '../../src/core/types';
import { composeBar, degreeToMidi, inScale, makePhrase, midiToHz, TONIC } from '../../src/audio/theory';

const STATES: MusicState[] = ['silent', 'menu', 'camp', 'explore', 'danger', 'boss', 'victory', 'defeat'];

describe('scale and phrases', () => {
  it('maps degrees across octaves', () => {
    expect(degreeToMidi(0)).toBe(TONIC);
    expect(degreeToMidi(5)).toBe(TONIC + 12);
    expect(degreeToMidi(-1)).toBe(TONIC - 3);
    expect(midiToHz(69)).toBeCloseTo(440);
  });

  it('keeps every note of every state in the scale', () => {
    for (const state of STATES) {
      for (let bar = 0; bar < 64; bar++) {
        for (const note of composeBar(state, bar, 99)) {
          expect(inScale(note.midi), `${state} bar ${bar} ${note.inst} ${note.midi}`).toBe(true);
          expect(note.velocity).toBeGreaterThan(0);
          expect(note.velocity).toBeLessThanOrEqual(1);
          expect(note.beat).toBeGreaterThanOrEqual(0);
          expect(note.beat).toBeLessThan(4);
        }
      }
    }
  });

  it('is deterministic for a seed and varies between seeds', () => {
    const score = (seed: number) => JSON.stringify(Array.from({ length: 32 }, (_, bar) => composeBar('explore', bar, seed)));
    expect(score(5)).toBe(score(5));
    expect(score(5)).not.toBe(score(6));
  });

  it('fills a phrase exactly and ends on a resting note', () => {
    for (let seed = 1; seed < 50; seed++) {
      const phrase = makePhrase(new Rng(seed), 4, 'flute', 0.5);
      expect(phrase.reduce((sum, n) => sum + n.length, 0)).toBeCloseTo(4);
      const last = phrase[phrase.length - 1];
      expect([0, 4, 7, 12]).toContain(last.midi - TONIC);
    }
  });
});
