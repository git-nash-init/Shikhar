import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/core/events';
import { InputState } from '../../src/core/input';
import { I18n } from '../../src/core/i18n';
import { Flow } from '../../src/core/flow';
import { SaveStore, migrateSave } from '../../src/core/save';
import type { GameContext, GameEvents, RunOutcome, RunResult } from '../../src/core/types';

interface Harness {
  flow: Flow;
  ctx: GameContext;
  ads: { result: RunResult; allowAd: boolean | undefined }[];
  finalized: RunOutcome[];
  phases: string[];
  toasts: string[];
  fail: { buildRun: boolean; finalize: boolean };
  setHidden(hidden: boolean): void;
  /** Advances play time in 50 ms frames. */
  play(seconds: number): void;
}

function harness(opts: { canRevive?: boolean } = {}): Harness {
  const doc = { hidden: false, listeners: [] as (() => void)[] };
  vi.stubGlobal('document', {
    get hidden() {
      return doc.hidden;
    },
    addEventListener: (_: string, fn: () => void) => doc.listeners.push(fn),
    getElementById: () => ({}),
  });
  const events = new EventBus<GameEvents>();
  const ads: Harness['ads'] = [];
  const finalized: RunOutcome[] = [];
  const phases: string[] = [];
  const toasts: string[] = [];
  const fail = { buildRun: false, finalize: false };
  const vec = { x: 0, y: 0, z: 0 };
  const ctx = {
    events,
    input: new InputState(),
    i18n: new I18n(),
    debug: { seed: null },
    save: { data: { selectedCharacter: 'tara' }, flush: () => {}, commit: () => {} },
    gameplay: {
      createRunPlan: (routeId: string, o?: { daily?: boolean }) => ({ routeId, daily: o?.daily === true }),
      clearRun: () => {},
      startRun: () => {},
      canRevive: () => opts.canRevive === true,
      revive: () => {},
      finalizeRun: (outcome: RunOutcome) => {
        if (fail.finalize) throw new Error('finalize');
        finalized.push(outcome);
        return { outcome } as RunResult;
      },
    },
    creatures: { clear: () => {} },
    player: {
      position: vec,
      spawn: () => {},
      despawn: () => {},
      revive: () => {},
      setCameraMode: () => {},
      setControlEnabled: () => {},
    },
    world: {
      buildCamp: async () => {},
      buildRun: async () => {
        if (fail.buildRun) throw new Error('build');
      },
      pathCenterX: () => 0,
      heightAt: () => 0,
    },
    monetization: {
      canOfferRevive: true,
      onRunEnded: async (result: RunResult, o?: { allowAd?: boolean }) => {
        ads.push({ result, allowAd: o?.allowAd });
      },
      showRewardedRevive: async () => true,
    },
  } as unknown as GameContext;
  const flow = new Flow(ctx);
  ctx.flow = flow;
  events.on('runOver:phase', ({ phase }) => phases.push(phase));
  events.on('ui:toast', ({ key }) => toasts.push(key));
  return {
    flow,
    ctx,
    ads,
    finalized,
    phases,
    toasts,
    fail,
    setHidden(hidden) {
      doc.hidden = hidden;
      for (const fn of doc.listeners) fn();
    },
    play(seconds) {
      for (let t = 0; t < seconds; t += 0.05) flow.update(0.05);
    },
  };
}

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
};

describe('flow: the end of a run', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks for the ad once, after the death delay, and then shows results', async () => {
    const h = harness();
    await h.flow.startRun('route1');
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.play(1);
    expect(h.flow.state).toBe('run');
    h.play(1);
    await settle();
    expect(h.flow.state).toBe('runOver');
    expect(h.ads).toHaveLength(1);
    expect(h.ads[0].allowAd).toBe(true);
    expect(h.flow.runOverPhase).toBe('results');
  });

  it('holds the end of the run while paused, so nothing opens over the pause menu', async () => {
    const h = harness();
    await h.flow.startRun('route1');
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.flow.pause();
    h.play(10);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.flow.state).toBe('paused');
    expect(h.ads).toHaveLength(0);
    h.flow.resume();
    h.play(2);
    await settle();
    expect(h.ads).toHaveLength(1);
  });

  it('never asks for an ad while the app is in the background', async () => {
    const h = harness();
    await h.flow.startRun('route1');
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.setHidden(true);
    expect(h.flow.state).toBe('paused');
    h.play(10);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.ads).toHaveLength(0);
    expect(h.finalized).toHaveLength(0);
  });

  it('counts the run without an ad when the app left the front during the hold after a decline', async () => {
    const h = harness({ canRevive: true });
    await h.flow.startRun('route1');
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.play(2);
    expect(h.flow.runOverPhase).toBe('reviveOffer');
    const done = h.flow.declineRevive('timeout');
    h.setHidden(true);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(h.ads).toEqual([{ result: { outcome: 'died' }, allowAd: false }]);
  });

  it('closes the offer and waits a beat before the ad when revive is declined', async () => {
    const h = harness({ canRevive: true });
    await h.flow.startRun('route1');
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.play(2);
    const done = h.flow.declineRevive('button');
    expect(h.flow.runOverPhase).toBe('none');
    expect(h.phases).toEqual(['reviveOffer', 'none']);
    await vi.advanceTimersByTimeAsync(700);
    expect(h.ads).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(h.ads[0].allowAd).toBe(true);
    expect(h.phases).toEqual(['reviveOffer', 'none', 'results']);
  });

  it('allows no ad after the back button closes the revive offer', async () => {
    const h = harness({ canRevive: true });
    await h.flow.startRun('route1');
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.play(2);
    const done = h.flow.declineRevive('back');
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(h.ads[0].allowAd).toBe(false);
    expect(h.flow.runOverPhase).toBe('results');
  });

  it('never asks for an ad on an abandoned run, and keeps a summit reached just before leaving', async () => {
    const h = harness();
    await h.flow.startRun('route1');
    h.flow.pause();
    await h.flow.abandonRun();
    expect(h.finalized).toEqual(['abandoned']);
    await h.flow.startRun('route1');
    h.ctx.events.emit('run:summit', {});
    h.flow.pause();
    await h.flow.abandonRun();
    expect(h.finalized).toEqual(['abandoned', 'summit']);
    expect(h.ads).toHaveLength(0);
    expect(h.flow.state).toBe('camp');
  });

  it('returns to camp with a message when the trail cannot be built', async () => {
    const h = harness();
    h.fail.buildRun = true;
    await h.flow.startRun('route1');
    expect(h.flow.state).toBe('camp');
    expect(h.toasts).toEqual(['core.runFailed']);
    h.fail.buildRun = false;
    await h.flow.startRun('route1');
    expect(h.flow.state).toBe('run');
  });

  it('gives the map the very mountain of the run, with the cairn of the last fall', async () => {
    const h = harness();
    const said: unknown[] = [];
    const ctx = h.ctx as unknown as Record<string, unknown> & { gameplay: Record<string, unknown> };
    ctx.gameplay.createRunPlan = (routeId: string, o: { seed?: number }) => ({ routeId, seed: o.seed, daily: false });
    ctx.map = { prepare: async (plan: unknown) => said.push(plan), setLastFall: (z: number | null) => said.push(z) };
    ctx.progress = { lastFall: (id: string) => (id === 'route2' ? { z: 88 } : null) };
    await h.flow.startRun('route2', { seed: 4242 });
    expect(said).toEqual([{ routeId: 'route2', seed: 4242, daily: false }, 88]);
    await h.flow.startRun('route1', { seed: 7 });
    expect(said[3]).toBeNull();
  });

  it('returns to camp when the result cannot be banked', async () => {
    const h = harness();
    await h.flow.startRun('route1');
    h.fail.finalize = true;
    h.ctx.events.emit('player:died', { cause: 'fall' } as GameEvents['player:died']);
    h.play(2);
    await settle();
    expect(h.flow.state).toBe('camp');
    expect(h.ads).toHaveLength(0);
  });
});

describe('save: damaged settings', () => {
  it('replaces settings outside their allowed values', () => {
    const save = migrateSave({ settings: { language: 'fr', quality: 'ultra', fpsCap: 144, masterVolume: 'loud', haptics: 1 } });
    expect(save.settings.language).toBe('en');
    expect(save.settings.quality).toBe('auto');
    expect(save.settings.fpsCap).toBe(30);
    expect(save.settings.masterVolume).toBe(0.9);
    expect(save.settings.haptics).toBe(true);
  });

  it('keeps an unreadable save aside instead of overwriting it', () => {
    const store = new Map<string, string>([['shikhar.save.v1', '{not json']]);
    const save = new SaveStore({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) });
    save.flush();
    expect(store.get('shikhar.save.v1.unreadable')).toBe('{not json');
    expect(JSON.parse(store.get('shikhar.save.v1')!).stones).toBe(0);
  });

  it('shows English when the language has no table', () => {
    const i18n = new I18n();
    i18n.register('en', { a: 'A' });
    (i18n as { language: string }).language = 'fr';
    expect(i18n.t('a')).toBe('A');
  });
});

describe('flow: advertisements and a party', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function shared(end: 'summit' | 'allDown' | 'hostEnded' | 'hostLost') {
    const h = harness({ canRevive: true });
    const party = { state: { phase: 'run', isHost: false }, leave: vi.fn(), backToLobby: vi.fn() };
    (h.ctx as unknown as { coop: unknown }).coop = { host: false, self: 1, live: true, party, loaded: () => {} };
    (h.flow as unknown as { state: string }).state = 'run';
    expect(h.ads).toEqual([]);
    h.flow.endCoopRun({ end, elapsed: 200, distance: 400, stageReached: 2, members: [] } as never);
    h.play(6);
    await vi.advanceTimersByTimeAsync(6000);
    return h;
  }

  it('asks for one only when the whole party has finished', async () => {
    for (const end of ['summit', 'allDown'] as const) expect((await shared(end)).ads.map((a) => a.allowAd)).toEqual([true]);
  });

  it('asks for none when the host left or was lost', async () => {
    for (const end of ['hostEnded', 'hostLost'] as const) expect((await shared(end)).ads.map((a) => a.allowAd)).toEqual([false]);
  });

  it('never offers a revive for an advertisement to a party', async () => {
    expect((await shared('allDown')).phases).not.toContain('reviveOffer');
  });
});
