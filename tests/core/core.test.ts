import { describe, expect, it } from 'vitest';
import { Rng, hash32 } from '../../src/core/rng';
import { Noise2D } from '../../src/core/noise';
import { SAVE_VERSION, SaveStore, defaultSave, migrateSave } from '../../src/core/save';
import { parseDebugOptions } from '../../src/core/debug';
import { EventBus } from '../../src/core/events';
import { I18n } from '../../src/core/i18n';
import { InputState } from '../../src/core/input';

describe('Rng', () => {
  it('gives the same sequence for the same seed', () => {
    const a = new Rng(1234);
    const b = new Rng(1234);
    for (let i = 0; i < 50; i++) expect(a.next()).toBe(b.next());
  });

  it('gives different sequences for different seeds and forks', () => {
    expect(new Rng(1).next()).not.toBe(new Rng(2).next());
    const base = new Rng(9);
    expect(base.fork('a').next()).not.toBe(base.fork('b').next());
  });

  it('stays inside its ranges', () => {
    const rng = new Rng(hash32(5, 6));
    for (let i = 0; i < 500; i++) {
      const value = rng.int(2, 5);
      expect(value).toBeGreaterThanOrEqual(2);
      expect(value).toBeLessThanOrEqual(5);
      const float = rng.next();
      expect(float).toBeGreaterThanOrEqual(0);
      expect(float).toBeLessThan(1);
    }
  });
});

describe('Noise2D', () => {
  it('is deterministic and bounded', () => {
    const a = new Noise2D(42);
    const b = new Noise2D(42);
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37;
      const y = i * -0.21;
      const value = a.fbm(x, y, 4);
      expect(value).toBe(b.fbm(x, y, 4));
      expect(Math.abs(value)).toBeLessThanOrEqual(1.05);
      const ridge = a.ridged(x, y, 4);
      expect(ridge).toBeGreaterThanOrEqual(0);
      expect(ridge).toBeLessThanOrEqual(1.05);
    }
  });
});

describe('save', () => {
  it('repairs a damaged save instead of failing', () => {
    const repaired = migrateSave({ stones: -5, unlockedCharacters: ['dorje'], selectedCharacter: 'meher', settings: { fpsCap: 60 } });
    expect(repaired.version).toBe(SAVE_VERSION);
    expect(repaired.stones).toBe(0);
    expect(repaired.unlockedCharacters).toContain('tara');
    expect(repaired.selectedCharacter).toBe('tara');
    expect(repaired.settings.fpsCap).toBe(60);
    expect(repaired.settings.language).toBe('en');
    expect(migrateSave('nonsense')).toEqual(defaultSave());
  });

  it('round-trips through storage', () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
    const first = new SaveStore(storage);
    first.data.stones = 321;
    first.data.adsRemoved = true;
    first.flush();
    const second = new SaveStore(storage);
    expect(second.data.stones).toBe(321);
    expect(second.data.adsRemoved).toBe(true);
  });
});

describe('debug options', () => {
  it('parses layers and autostart', () => {
    const options = parseDebugOptions('?autostart=route2&seed=7&layers=hdriSky,softShadows,bogus&quality=low');
    expect(options.autostart).toBe('route2');
    expect(options.seed).toBe(7);
    expect(options.layers).toEqual(['hdriSky', 'softShadows']);
    expect(options.quality).toBe('low');
    expect(parseDebugOptions('?layers=none').layers).toEqual([]);
    expect(parseDebugOptions('').enabled).toBe(false);
  });
});

describe('events, i18n, input', () => {
  it('delivers events and survives a throwing handler', () => {
    const bus = new EventBus<{ ping: { n: number } }>();
    let total = 0;
    const off = bus.on('ping', () => {
      throw new Error('boom');
    });
    bus.on('ping', ({ n }) => (total += n));
    const original = console.error;
    console.error = () => {};
    bus.emit('ping', { n: 2 });
    console.error = original;
    off();
    bus.emit('ping', { n: 3 });
    expect(total).toBe(5);
  });

  it('falls back from Hindi to English to the key', () => {
    const i18n = new I18n();
    i18n.register('en', { hello: 'Hello {name}' });
    i18n.language = 'hi';
    expect(i18n.t('hello', { name: 'Tara' })).toBe('Hello Tara');
    expect(i18n.t('missing.key')).toBe('missing.key');
  });

  it('consumes each press once and ignores actions while disabled', () => {
    const input = new InputState();
    input.press('jump');
    expect(input.consume('jump')).toBe(true);
    expect(input.consume('jump')).toBe(false);
    input.enabled = false;
    input.press('attack');
    expect(input.consume('attack')).toBe(false);
    input.press('pause');
    expect(input.consume('pause')).toBe(true);
  });
});
