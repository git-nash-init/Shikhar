/** The background renderer: its slicing, the store, and loops with no seam. */
import { describe, expect, it } from 'vitest';
import type { RenderEnv } from '../../src/audio/bake';
import { TAKES } from '../../src/audio/catalog';
import { filterLoop, foldInto } from '../../src/audio/dsp';
import { bakeLoop, LOOP_DEFS, type LoopId } from '../../src/audio/loopBake';
import { IN_FLIGHT, RenderQueue, type Scheduler } from '../../src/audio/queue';
import { SET_PIECE_KINDS } from '../../src/audio/setpieces';
import { Mixer } from '../../src/audio/mixer';
import { SFX } from '../../src/audio/sfx';
import { SoundStore } from '../../src/audio/store';
import { MAX_VOICES } from '../../src/audio/voices';

/** Time only moves when a job says it has worked, and slices wait to be asked for. */
function clock() {
  let now = 0;
  const due: (() => void)[] = [];
  const scheduler: Scheduler = { now: () => now, later: (fn) => due.push(fn) };
  return {
    scheduler,
    work: (ms: number) => (now += ms),
    /** Runs one slice; false when there is none. */
    step: () => {
      const fn = due.shift();
      fn?.();
      return !!fn;
    },
    get waiting() {
      return due.length;
    },
  };
}

describe('render queue', () => {
  it('stops starting jobs once a slice has spent its budget', () => {
    const c = clock();
    const queue = new RenderQueue(c.scheduler);
    queue.setPace({ budget: 4, gap: 10 });
    const done: number[] = [];
    for (let i = 0; i < 10; i++) queue.add({ key: `${i}`, rank: 1, run: () => (c.work(3), void done.push(i)) });
    expect(done).toEqual([]);
    expect(c.waiting).toBe(1);
    c.step();
    expect(done).toEqual([0, 1]);
    c.step();
    expect(done).toEqual([0, 1, 2, 3]);
    while (c.step());
    expect(done.length).toBe(10);
    expect(queue.pending).toBe(0);
  });

  it('keeps only a few renders under way, and takes urgent ones first', async () => {
    const c = clock();
    const queue = new RenderQueue(c.scheduler);
    const order: string[] = [];
    const finish: (() => void)[] = [];
    const render = (key: string) => ({ key, rank: 5, run: () => new Promise<void>((resolve) => (finish.push(resolve), order.push(key))) });
    for (let i = 0; i < IN_FLIGHT + 2; i++) queue.add(render(`r${i}`));
    queue.setPace({ budget: 100, gap: 0 });
    c.step();
    expect(order.length).toBe(IN_FLIGHT);
    expect(c.waiting).toBe(0);
    queue.add(render('urgent'));
    queue.promote('urgent', 0);
    finish[0]();
    await Promise.resolve();
    c.step();
    expect(order[IN_FLIGHT]).toBe('urgent');
    expect(order.length).toBe(IN_FLIGHT + 1);
    expect(queue.pending).toBe(IN_FLIGHT + 2);
  });

  it('rests while halted and survives a job that fails', () => {
    const c = clock();
    const queue = new RenderQueue(c.scheduler);
    const done: string[] = [];
    queue.setHalted(true);
    queue.add({
      key: 'bad',
      rank: 1,
      run: () => {
        throw new Error('no');
      },
    });
    queue.add({ key: 'good', rank: 1, run: () => void done.push('good') });
    expect(c.waiting).toBe(0);
    const warn = console.warn;
    console.warn = () => {};
    queue.setHalted(false);
    while (c.step());
    console.warn = warn;
    expect(done).toEqual(['good']);
  });
});

function fakeEnv(): RenderEnv {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, setPeriodicWave() {}, gain: param(), frequency: param(), Q: param(), detune: param() });
  const buffer = (length: number, rate: number) => {
    const data = new Float32Array(length);
    return { length, numberOfChannels: 1, sampleRate: rate, duration: length / rate, getChannelData: () => data } as unknown as AudioBuffer;
  };
  return {
    offline: (length, rate) =>
      ({
        sampleRate: rate,
        destination: node(),
        createGain: node,
        createOscillator: node,
        createBufferSource: node,
        createBiquadFilter: node,
        createDelay: () => ({ ...node(), delayTime: param() }),
        createPeriodicWave: () => ({}),
        startRendering: async () => buffer(length, rate),
      }) as unknown as OfflineAudioContext,
    buffer: (data, rate) => buffer(data.length, rate),
    noise: () => ({ white: { duration: 2 }, pink: { duration: 3 }, brown: { duration: 3 }, crackle: { duration: 4 } }) as never,
    release: () => {},
  };
}

async function drain(store: SoundStore, c: ReturnType<typeof clock>): Promise<void> {
  while (store.queue.pending > 0) {
    c.step();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('sound store', () => {
  it('has nothing until it has been rendered, and renders what is asked for first', async () => {
    const c = clock();
    const store = new SoundStore(fakeEnv(), c.scheduler);
    store.start();
    expect(store.take('roar', 0)).toBeUndefined();
    for (let i = 0; i < 4; i++) {
      c.step();
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(store.take('roar', 0)).toBeDefined();
    expect(store.ready.boot).toBeUndefined();
    await drain(store, c);
    expect(store.ready.boot).toBeDefined();
    expect([...store.entries()].filter(([name]) => name.startsWith('stepSnow#')).length).toBe(TAKES.stepSnow);
  });

  it('keeps music within its budget, never dropping what is playing', async () => {
    const c = clock();
    const store = new SoundStore(fakeEnv(), c.scheduler, 1, 2.2 * 1024 * 1024);
    store.wantMusic(['explore'], ['danger', 'setpiece', 'boss0', 'defeat']);
    await drain(store, c);
    expect(store.memory().music).toBeLessThanOrEqual(2.2 * 1024 * 1024);
    expect(store.hasMusic('explore')).toBe(true);
    expect(store.musicKeys.length).toBeLessThan(5);
    // One that was dropped can be made again.
    const dropped = (['danger', 'setpiece', 'boss0'] as const).find((key) => !store.hasMusic(key))!;
    expect(store.piece(dropped)).toBeUndefined();
    await drain(store, c);
    expect(store.hasMusic(dropped)).toBe(true);
  });

  it('does nothing where nothing can be rendered', () => {
    const c = clock();
    const store = new SoundStore(null, c.scheduler);
    store.start();
    expect(store.take('uiTap', 0)).toBeUndefined();
    expect(store.loop('wind')).toBeUndefined();
    expect(store.queue.pending).toBe(0);
  });
});

describe('loops', () => {
  /** The largest step between neighbouring samples, and the step over the join. */
  const joins = (d: Float32Array) => {
    let step = 0;
    for (let i = 1; i < d.length; i++) step = Math.max(step, Math.abs(d[i] - d[i - 1]));
    return { step, wrap: Math.abs(d[0] - d[d.length - 1]) };
  };

  it('every loop joins its own start without a jump', () => {
    for (const id of Object.keys(LOOP_DEFS) as LoopId[]) {
      const data = bakeLoop(id);
      const { step, wrap } = joins(data);
      expect(data.every(Number.isFinite), id).toBe(true);
      expect(Math.max(...data.map(Math.abs)), id).toBeGreaterThan(0.01);
      expect(wrap, id).toBeLessThanOrEqual(step);
    }
    for (const kind of SET_PIECE_KINDS) expect(LOOP_DEFS[`${kind}:high`].layers.length, kind).toBeGreaterThan(0);
  });

  it('a filter run round a loop repeats exactly', () => {
    const noise = new Float32Array(2000).map((_, i) => Math.sin(i * 12.9898) % 1);
    const once = filterLoop(noise, 16000, 'bandpass', 800, 4);
    const two = new Float32Array(4000);
    two.set(noise);
    two.set(noise, 2000);
    const twice = filterLoop(two, 16000, 'bandpass', 800, 4);
    for (let i = 0; i < 2000; i += 97) expect(twice[2000 + i]).toBeCloseTo(once[i], 6);
  });

  it('brings a tail that runs past the end round to the loop point', () => {
    const data = new Float32Array(8);
    foldInto(data, Float32Array.from([1, 2, 3, 4]), 6, 2, 8);
    expect([...data]).toEqual([0, 0, 3, 4, 0, 0, 1, 2]);
  });
});

describe('playing a sound', () => {
  /** Counts every node made on the live graph. */
  function live() {
    let made = 0;
    const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
    const node = () => (made++, { connect() {}, disconnect() {}, start() {}, stop() {}, gain: param(), frequency: param(), Q: param(), pan: param(), delayTime: param(), playbackRate: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
    const ac = {
      currentTime: 0,
      destination: {},
      createGain: node,
      createBiquadFilter: node,
      createStereoPanner: node,
      createDelay: node,
      createDynamicsCompressor: node,
      createWaveShaper: node,
      createBufferSource: node,
    };
    return { ac, count: () => made };
  }

  it('makes exactly one node, on a graph of fixed size, and never holds more than twelve voices', () => {
    const { ac, count } = live();
    const store = { take: () => ({ duration: 10 }) } as unknown as SoundStore;
    const mixer = new Mixer(ac as unknown as BaseAudioContext, store);
    const fixed = count();
    expect(fixed).toBeLessThanOrEqual(40);
    const ids = Object.keys(SFX) as (keyof typeof SFX)[];
    let played = 0;
    for (let i = 0; i < 500; i++) {
      ac.currentTime = i * 0.02;
      if (mixer.play(ids[i % ids.length], 1, 1, (i % 3) - 1, undefined, Math.random, i % 5 ? 0 : 900)) played++;
    }
    expect(count() - fixed).toBe(played);
    expect(mixer.pool.voices.length).toBeLessThanOrEqual(MAX_VOICES);
  });

  it('plays nothing, and makes nothing, while a sound is not ready', () => {
    const { ac, count } = live();
    const mixer = new Mixer(ac as unknown as BaseAudioContext, { take: () => undefined } as unknown as SoundStore);
    const fixed = count();
    expect(mixer.play('uiTap')).toBe(false);
    expect(count()).toBe(fixed);
  });
});
