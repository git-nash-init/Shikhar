import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { EventBus } from '../../src/core/events';
import { SaveStore } from '../../src/core/save';
import type { GameContext, GameEvents, GameState, RunResult } from '../../src/core/types';
import { consentFrom } from '../../src/monetization/admobPort';
import type { AdKind, AdPort, ConsentState } from '../../src/monetization/adPort';
import type { AdEvent } from '../../src/monetization/adSession';
import { isAdMobAppId, isAdUnitId, resolveAdUnitId, TEST_INTERSTITIAL_ID, TEST_REWARDED_ID } from '../../src/monetization/config';
import type { Ownership } from '../../src/monetization/entitlement';
import { createNativeMonetization } from '../../src/monetization/native';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const died = { outcome: 'died', elapsed: 90 } as RunResult;
const openConsent: ConsentState = { canRequestAds: true, formRequired: false, privacyOptionsRequired: false, nonPersonalized: false };

async function setup(options: { hang?: 'consentInfo' | 'initialize'; removed?: boolean; store?: Ownership; consent?: ConsentState; state?: GameState } = {}) {
  const save = new SaveStore(null);
  save.data.adsRemoved = options.removed ?? false;
  const events = new EventBus<GameEvents>();
  const audio = { setSuspended: vi.fn() };
  const flow = { state: options.state ?? ('menu' as GameState), pause: vi.fn() };
  const toast = vi.fn();
  const ctx = { save, events, audio, flow, ui: { toast }, gameplay: { run: {} } } as unknown as GameContext;

  let emit: (kind: AdKind, event: AdEvent) => void = () => {};
  const ads: AdPort & { consent: ConsentState; consentInfo: Mock<AdPort["consentInfo"]>; showConsentForm: Mock; showPrivacyOptions: Mock; initialize: Mock; load: Mock<AdPort["load"]>; show: Mock<AdPort["show"]> } = {
    consent: options.consent ?? openConsent,
    consentInfo: vi.fn(async (): Promise<ConsentState> => ads.consent),
    showConsentForm: vi.fn(async () => openConsent),
    showPrivacyOptions: vi.fn(async () => {}),
    initialize: vi.fn(async () => {}),
    load: vi.fn(async (_kind: AdKind, _npa: boolean) => {}),
    show: vi.fn(async (_kind: AdKind): Promise<void> => {}),
    onEvent: (listener: typeof emit) => void (emit = listener),
  };
  if (options.hang) ads[options.hang].mockImplementationOnce(() => new Promise<never>(() => {}));
  const store = {
    owned: options.store ?? (options.removed ? 'owned' : 'not-owned'),
    price: async () => '₹499.00',
    purchase: async () => 'purchased' as const,
    ownership: async () => store.owned as Ownership,
    restore: async () => {},
    onUpdate: () => {},
  };
  const listeners: Record<string, () => void> = {};
  const app = { addListener: (name: string, fn: () => void) => void (listeners[name] = fn), exitApp: vi.fn() };
  const target = new EventTarget();
  const money = createNativeMonetization(ctx, { ads, store, app, target });
  money.init!();
  money.update!(0.03);
  expect(ads.consentInfo).not.toHaveBeenCalled();
  money.update!(0.03);
  await vi.advanceTimersByTimeAsync(10);

  const finishRun = async (result = died) => {
    vi.advanceTimersByTime(200_000);
    let done = false;
    const promise = money.onRunEnded(result).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    if (!done) emit('interstitial', 'dismissed');
    await vi.advanceTimersByTimeAsync(0);
    await promise;
  };
  const shows = (kind: AdKind) => ads.show.mock.calls.filter(([k]) => k === kind).length;
  return { money, ctx, ads, store, app, target, listeners, audio, flow, toast, events, finishRun, shows, emit: (k: AdKind, e: AdEvent) => emit(k, e) };
}

describe('native monetization', () => {
  it('prepares both ads after the first frame and reports the store price', async () => {
    const t = await setup();
    expect(t.ads.initialize).toHaveBeenCalledTimes(1);
    expect(t.ads.load.mock.calls.map(([k]) => k).sort()).toEqual(['interstitial', 'rewarded']);
    expect(t.money.canOfferRevive).toBe(true);
    expect(t.money.getRemoveAdsPrice()).toBe('₹499.00');
  });

  it('shows on the third run, not on the fourth, again on the fifth', async () => {
    const t = await setup();
    const counts: number[] = [];
    for (let i = 0; i < 5; i++) {
      await t.finishRun();
      counts.push(t.shows('interstitial'));
    }
    expect(counts).toEqual([0, 0, 1, 1, 2]);
    expect(t.audio.setSuspended.mock.calls.map(([v]) => v)).toEqual([true, false, true, false]);
  });

  it('persists the counters in the save', async () => {
    const t = await setup();
    for (let i = 0; i < 3; i++) await t.finishRun();
    expect(t.ctx.save.data.modules.monetization).toEqual({ finishedRuns: 3, runsSinceAd: 0, lastAdAt: Date.now() });
  });

  it('does not record an ad that failed to show', async () => {
    const t = await setup();
    await t.finishRun();
    await t.finishRun();
    t.ads.show.mockRejectedValueOnce(new Error('expired'));
    await t.finishRun();
    expect(t.ctx.save.data.modules.monetization).toMatchObject({ runsSinceAd: 3, lastAdAt: null });
  });

  it('repairs a corrupted slot', async () => {
    const t = await setup();
    t.ctx.save.data.modules.monetization = [1, 2];
    await t.money.onRunEnded(died);
    expect(t.ctx.save.data.modules.monetization).toEqual({ finishedRuns: 1, runsSinceAd: 1, lastAdAt: null });
  });

  it('resolves at once with nothing loaded', async () => {
    const t = await setup({ consent: { ...openConsent, canRequestAds: false } });
    expect(t.ads.initialize).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) await t.money.onRunEnded(died);
    expect(t.ads.show).not.toHaveBeenCalled();
    expect(t.money.canOfferRevive).toBe(false);
    expect(await t.money.showRewardedRevive()).toBe(false);
  });

  it('grants a revive only when the reward is earned', async () => {
    const t = await setup();
    const watched = t.money.showRewardedRevive();
    await vi.advanceTimersByTimeAsync(0);
    t.emit('rewarded', 'dismissed');
    expect(await watched).toBe(true);
    await vi.advanceTimersByTimeAsync(10);

    t.ads.show.mockImplementationOnce(() => Promise.reject(Object.assign(new Error(), { code: 'REWARDED_AD_CANCELLED' })));
    const skipped = t.money.showRewardedRevive();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await skipped).toBe(false);
  });

  it('banks a reward that arrives after the deadline', async () => {
    const t = await setup();
    t.ads.show.mockImplementationOnce(() => new Promise<void>(() => {}));
    const first = t.money.showRewardedRevive();
    await vi.advanceTimersByTimeAsync(43_000);
    expect(await first).toBe(false);
    t.emit('rewarded', 'rewarded');
    t.emit('rewarded', 'dismissed');
    await vi.advanceTimersByTimeAsync(10);
    expect(await t.money.showRewardedRevive()).toBe(true);
    expect(t.shows('rewarded')).toBe(1);
  });

  it('with ads removed: no SDK, no interstitial, free revive', async () => {
    const t = await setup({ removed: true });
    expect(t.ads.consentInfo).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) await t.finishRun();
    expect(t.ads.show).not.toHaveBeenCalled();
    expect(t.money.canOfferRevive).toBe(true);
    expect(await t.money.showRewardedRevive()).toBe(true);
  });

  it('starts ads after a refund', async () => {
    const t = await setup({ removed: true, store: 'not-owned' });
    expect(t.money.adsRemoved).toBe(false);
    expect(t.ads.initialize).toHaveBeenCalled();
  });

  it('announces a purchase and stops showing ads', async () => {
    const t = await setup();
    const removed = vi.fn();
    t.events.on('ads:removed', removed);
    expect(await t.money.purchaseRemoveAds()).toBe('purchased');
    expect(removed).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) await t.finishRun();
    expect(t.ads.show).not.toHaveBeenCalled();
  });

  it('holds the consent form until the player is out of a run', async () => {
    const t = await setup({ consent: { ...openConsent, canRequestAds: false, formRequired: true }, state: 'run' });
    expect(t.ads.showConsentForm).not.toHaveBeenCalled();
    t.flow.state = 'menu';
    t.events.emit('state:changed', { from: 'run', to: 'menu' });
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.showConsentForm).toHaveBeenCalledTimes(1);
    expect(t.ads.initialize).toHaveBeenCalled();
  });

  it('asks for non-personalised ads when consent says so', async () => {
    const t = await setup({ consent: { ...openConsent, nonPersonalized: true } });
    expect(t.ads.load.mock.calls.every(([, npa]) => npa)).toBe(true);
  });

  it('opens privacy options only when required', async () => {
    const t = await setup();
    await t.money.openPrivacyOptions();
    expect(t.ads.showPrivacyOptions).not.toHaveBeenCalled();
    expect(t.toast).toHaveBeenCalledWith('ui.privacy.notRequired');
    const u = await setup({ consent: { ...openConsent, privacyOptionsRequired: true } });
    await u.money.openPrivacyOptions();
    expect(u.ads.showPrivacyOptions).toHaveBeenCalled();
  });

  it('retries a failed load with backoff and at once when back online', async () => {
    const t = await setup({ consent: { ...openConsent, canRequestAds: false } });
    t.ads.consent = openConsent;
    t.ads.load.mockRejectedValue(new Error('no fill'));
    t.target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.ads.load).toHaveBeenCalledTimes(4);
    t.ads.load.mockResolvedValue();
    t.target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(t.money.canOfferRevive).toBe(true);
  });

  it('handles the back button, pause and resume', async () => {
    const t = await setup({ state: 'run' });
    t.listeners.backButton();
    expect(t.app.exitApp).toHaveBeenCalledTimes(1);
    t.target.addEventListener('shikhar:back', (e) => e.preventDefault());
    t.listeners.backButton();
    expect(t.app.exitApp).toHaveBeenCalledTimes(1);
    const flush = vi.spyOn(t.ctx.save, 'flush');
    t.listeners.pause();
    expect(t.flow.pause).toHaveBeenCalled();
    expect(flush).toHaveBeenCalled();
    t.listeners.resume();
    expect(t.audio.setSuspended.mock.calls.map(([v]) => v)).toEqual([true, false]);
  });
});

describe('only in front of the player', () => {
  const shown = { finishedRuns: 3, runsSinceAd: 3, lastAdAt: null };

  /** Two finished runs, so the next one may be followed by an ad. */
  async function due() {
    const t = await setup();
    await t.finishRun();
    await t.finishRun();
    return t;
  }

  it('counts the run but shows nothing when the flow allows no ad', async () => {
    const t = await due();
    await t.money.onRunEnded(died, { allowAd: false });
    expect(t.ads.show).not.toHaveBeenCalled();
    expect(t.ctx.save.data.modules.monetization).toEqual(shown);
    await t.finishRun();
    expect(t.shows('interstitial')).toBe(1);
  });

  it('counts runs without an ad towards the grace period', async () => {
    const t = await setup();
    await t.money.onRunEnded(died, { allowAd: false });
    await t.money.onRunEnded(died, { allowAd: false });
    await t.finishRun();
    expect(t.shows('interstitial')).toBe(1);
  });

  it('shows nothing while the app is paused', async () => {
    const t = await due();
    t.listeners.pause();
    await t.money.onRunEnded(died);
    expect(t.ads.show).not.toHaveBeenCalled();
    expect(t.ctx.save.data.modules.monetization).toEqual(shown);
    t.listeners.resume();
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.show).not.toHaveBeenCalled();
    t.events.emit('player:died', { cause: 'cold' });
    await t.finishRun();
    expect(t.shows('interstitial')).toBe(1);
  });

  it('shows nothing while the document is hidden', async () => {
    const page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('document', page);
    try {
      const t = await due();
      page.hidden = true;
      await t.money.onRunEnded(died);
      expect(t.ads.show).not.toHaveBeenCalled();
      page.hidden = false;
      // Hidden and back between the death and its delivery, without a pause event.
      t.events.emit('player:died', { cause: 'cold' });
      page.hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
      page.hidden = false;
      page.dispatchEvent(new Event('visibilitychange'));
      await t.money.onRunEnded(died);
      expect(t.ads.show).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['player:died', 'run:summit'] as const)('shows nothing on return when the app was left after %s', async (type) => {
    const t = await due();
    t.events.emit(type, { cause: 'cold' });
    t.listeners.pause();
    t.listeners.resume();
    await t.money.onRunEnded(died);
    expect(t.ads.show).not.toHaveBeenCalled();
    expect(t.ctx.save.data.modules.monetization).toEqual(shown);
  });

  it('shows nothing on return for a run that ended in the background', async () => {
    const t = await due();
    t.listeners.pause();
    t.events.emit('player:died', { cause: 'cold' });
    t.listeners.resume();
    await t.money.onRunEnded(died);
    expect(t.ads.show).not.toHaveBeenCalled();
  });

  it('still shows for a run that was paused and resumed before its end', async () => {
    const t = await due();
    t.listeners.pause();
    t.listeners.resume();
    t.events.emit('player:died', { cause: 'cold' });
    await t.finishRun();
    expect(t.shows('interstitial')).toBe(1);
  });
});

describe('consent form and the run', () => {
  const formNeeded = { ...openConsent, canRequestAds: false, formRequired: true };

  it('does not open while the game is loading between screens', async () => {
    const t = await setup({ consent: formNeeded, state: 'boot' });
    expect(t.ads.showConsentForm).not.toHaveBeenCalled();
    t.flow.state = 'camp';
    t.events.emit('state:changed', { from: 'boot', to: 'camp' });
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.showConsentForm).toHaveBeenCalledTimes(1);
  });

  it('waits again when a run starts loading just before the form would open', async () => {
    const t = await setup({ consent: formNeeded, state: 'boot' });
    t.flow.state = 'menu';
    t.events.emit('state:changed', { from: 'boot', to: 'menu' });
    t.flow.state = 'boot';
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.showConsentForm).not.toHaveBeenCalled();
    t.flow.state = 'menu';
    t.events.emit('state:changed', { from: 'boot', to: 'menu' });
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.showConsentForm).toHaveBeenCalledTimes(1);
  });

  /** A form that was asked for in the menu and is still loading or open. */
  async function formUp(kind: 'consent' | 'privacy') {
    let close!: () => void;
    const t = await setup({ consent: { ...(kind === 'consent' ? formNeeded : openConsent), privacyOptionsRequired: true }, state: 'boot' });
    t.ads.showConsentForm.mockImplementation(() => new Promise((resolve) => (close = () => resolve(openConsent))));
    t.ads.showPrivacyOptions.mockImplementation(() => new Promise<void>((resolve) => (close = resolve)));
    t.flow.state = 'menu';
    t.events.emit('state:changed', { from: 'boot', to: 'menu' });
    if (kind === 'privacy') void t.money.openPrivacyOptions();
    await vi.advanceTimersByTimeAsync(10);
    const enter = async (from: GameState, to: GameState) => {
      t.flow.state = to;
      t.events.emit('state:changed', { from, to });
      await vi.advanceTimersByTimeAsync(10);
    };
    return { ...t, enter, close: () => close() };
  }

  it.each(['consent', 'privacy'] as const)('pauses a run that starts under the %s form', async (kind) => {
    const t = await formUp(kind);
    await t.enter('menu', 'boot');
    expect(t.flow.pause).not.toHaveBeenCalled();
    await t.enter('boot', 'run');
    expect(t.flow.pause).toHaveBeenCalledTimes(1);
    t.close();
    await vi.advanceTimersByTimeAsync(10);
    await t.enter('paused', 'run');
    await t.enter('boot', 'run');
    t.target.dispatchEvent(new Event('blur'));
    expect(t.flow.pause).toHaveBeenCalledTimes(1);
  });

  it('lets the player resume while a slow form loads, and pauses when it takes the focus', async () => {
    const t = await formUp('consent');
    await t.enter('boot', 'run');
    await t.enter('run', 'paused');
    await t.enter('paused', 'run');
    expect(t.flow.pause).toHaveBeenCalledTimes(1);
    t.target.dispatchEvent(new Event('blur'));
    expect(t.flow.pause).toHaveBeenCalledTimes(2);
  });

  it('requests no ads until the form is answered', async () => {
    const t = await formUp('consent');
    expect(t.ads.initialize).not.toHaveBeenCalled();
    expect(t.ads.load).not.toHaveBeenCalled();
    t.close();
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads.load).toHaveBeenCalledTimes(2);
  });
});

describe('restore', () => {
  it('rejects through the public API when the store cannot be reached', async () => {
    const t = await setup();
    t.store.ownership = async () => {
      throw new Error('offline');
    };
    await expect(t.money.restorePurchases()).rejects.toThrow('offline');
    expect(t.money.adsRemoved).toBe(false);
  });
});

describe('rewarded ads and the spacing between full-screen ads', () => {
  const slot = (t: Awaited<ReturnType<typeof setup>>) => t.ctx.save.data.modules.monetization;

  async function watchedAfterTwoRuns(earned: boolean) {
    const t = await setup();
    await t.finishRun();
    await t.finishRun();
    if (!earned) t.ads.show.mockImplementationOnce(() => new Promise<void>(() => {}));
    const revive = t.money.showRewardedRevive();
    await vi.advanceTimersByTimeAsync(0);
    t.emit('rewarded', 'dismissed');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await revive).toBe(earned);
    return t;
  }

  it.each([true, false])('keeps 180 s after a rewarded ad (earned: %s) without resetting the run count', async (earned) => {
    const t = await watchedAfterTwoRuns(earned);
    expect(slot(t)).toEqual({ finishedRuns: 2, runsSinceAd: 2, lastAdAt: expect.any(Number) });
    await vi.advanceTimersByTimeAsync(170_000);
    await t.money.onRunEnded(died);
    expect(t.shows('interstitial')).toBe(0);
    await t.finishRun();
    expect(t.shows('interstitial')).toBe(1);
  });

  it('is not fooled by the wall clock jumping forward', async () => {
    const t = await watchedAfterTwoRuns(true);
    vi.setSystemTime(Date.now() + 3_600_000);
    await t.money.onRunEnded(died);
    expect(t.shows('interstitial')).toBe(0);
  });

  it('records the ad while it is up, in case the app is closed', async () => {
    const t = await setup();
    void t.money.showRewardedRevive();
    expect(slot(t)).toMatchObject({ lastAdAt: Date.now() });
  });

  it('does not record a rewarded ad that never appeared', async () => {
    const t = await setup();
    await t.finishRun();
    const before = slot(t);
    t.ads.show.mockRejectedValueOnce(new Error('expired'));
    expect(await t.money.showRewardedRevive()).toBe(false);
    expect(slot(t)).toEqual(before);
  });

  it('measures from the end of an ad that outlasts the wait for it', async () => {
    const t = await setup();
    await t.finishRun();
    await t.finishRun();
    t.ads.show.mockImplementationOnce(() => new Promise<void>(() => {}));
    const revive = t.money.showRewardedRevive();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(await revive).toBe(false);
    t.emit('rewarded', 'dismissed');
    await vi.advanceTimersByTimeAsync(170_000);
    await t.money.onRunEnded(died);
    expect(t.shows('interstitial')).toBe(0);
  });
});

describe('changing consent through the privacy options', () => {
  const choice = (canRequestAds: boolean): ConsentState => ({ ...openConsent, canRequestAds, privacyOptionsRequired: true });

  async function choose(t: Awaited<ReturnType<typeof setup>>, allowed: boolean) {
    t.ads.showPrivacyOptions.mockImplementationOnce(async () => void (t.ads.consent = choice(allowed)));
    await t.money.openPrivacyOptions();
    await vi.advanceTimersByTimeAsync(10);
  }

  it('stops ads when consent is withdrawn and starts them when it is given again', async () => {
    const t = await setup({ consent: choice(true) });
    await choose(t, false);
    expect(t.money.canOfferRevive).toBe(false);
    await choose(t, true);
    expect(t.money.canOfferRevive).toBe(true);
    expect(t.ads.initialize).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i++) await t.finishRun();
    expect(t.shows('interstitial')).toBe(1);
  });

  it('loads nothing for a player who removed ads', async () => {
    const t = await setup({ consent: choice(true) });
    await t.money.purchaseRemoveAds();
    t.ads.load.mockClear();
    await choose(t, false);
    await choose(t, true);
    expect(t.ads.load).not.toHaveBeenCalled();
  });

  it('never shows ads from the old choice when the new one cannot be read, and recovers', async () => {
    const t = await setup({ consent: choice(true) });
    t.ads.consentInfo.mockRejectedValueOnce(new Error('offline'));
    await choose(t, true);
    expect(t.money.canOfferRevive).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.money.canOfferRevive).toBe(true);
  });
});

describe('a hung SDK call', () => {
  it.each(['consentInfo', 'initialize'] as const)('%s times out and a fresh attempt follows', async (hang) => {
    const t = await setup({ hang });
    expect(t.ads[hang]).toHaveBeenCalledTimes(1);
    expect(t.money.canOfferRevive).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.money.canOfferRevive).toBe(false);
    // The network or the app coming back does not have to sit out the backoff.
    t.target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(t.ads[hang]).toHaveBeenCalledTimes(2);
    expect(t.money.canOfferRevive).toBe(true);
  });

  it('retries by itself after the timeout', async () => {
    const t = await setup({ hang: 'initialize' });
    await vi.advanceTimersByTimeAsync(30_010);
    expect(t.money.canOfferRevive).toBe(true);
  });

  it('gives the player as long as they need for the form', async () => {
    const t = await setup({ consent: { ...openConsent, canRequestAds: false, formRequired: true }, state: 'run' });
    let answer!: () => void;
    t.ads.showConsentForm.mockImplementation(() => new Promise((resolve) => (answer = () => resolve(openConsent))));
    t.flow.state = 'menu';
    t.events.emit('state:changed', { from: 'run', to: 'menu' });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(t.ads.showConsentForm).toHaveBeenCalledTimes(1);
    answer();
    await vi.advanceTimersByTimeAsync(10);
    expect(t.money.canOfferRevive).toBe(true);
  });

  it('tells the player when the privacy options hang', async () => {
    const t = await setup({ consent: { ...openConsent, canRequestAds: false }, hang: 'consentInfo' });
    t.ads.consentInfo.mockImplementation(() => new Promise<never>(() => {}));
    void t.money.openPrivacyOptions();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.toast).toHaveBeenCalledWith('ui.privacy.failed');
  });
});

describe('configuration', () => {
  it('falls back to the test unit for a missing or wrong id', () => {
    expect(resolveAdUnitId(undefined, TEST_INTERSTITIAL_ID, 'X')).toBe(TEST_INTERSTITIAL_ID);
    expect(resolveAdUnitId('ca-app-pub-1234567890123456~1234567890', TEST_INTERSTITIAL_ID, 'X')).toBe(TEST_INTERSTITIAL_ID);
    expect(resolveAdUnitId(' ca-app-pub-1234567890123456/1234567890 ', TEST_INTERSTITIAL_ID, 'X')).toBe(
      'ca-app-pub-1234567890123456/1234567890',
    );
  });

  it('tells ad unit ids and app ids apart', () => {
    const unit = 'ca-app-pub-1234567890123456/1234567890';
    const app = 'ca-app-pub-1234567890123456~1234567890';
    expect([unit, TEST_INTERSTITIAL_ID, TEST_REWARDED_ID].every(isAdUnitId)).toBe(true);
    expect(isAdUnitId(app)).toBe(false);
    expect(isAdMobAppId(app)).toBe(true);
    expect(isAdMobAppId(unit)).toBe(false);
    for (const bad of ['', ` ${unit}`, `${unit}\n`, `${unit}1`, unit.slice(0, -1), unit.replace('pub-1', 'pub-'), 'pub-1234567890123456']) {
      expect(isAdUnitId(bad)).toBe(false);
      expect(isAdMobAppId(bad.replace('/', '~'))).toBe(false);
    }
  });

  it('says so when an app id was given as an ad unit id', () => {
    resolveAdUnitId('ca-app-pub-1234567890123456~1234567890', TEST_INTERSTITIAL_ID, 'X');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('X is an AdMob app id'));
  });

  it('reads consent', () => {
    const info = (status: string, canRequestAds: boolean) =>
      consentFrom({ status, canRequestAds, isConsentFormAvailable: true, privacyOptionsRequirementStatus: 'REQUIRED' } as never);
    expect(info('REQUIRED', false)).toMatchObject({ formRequired: true, nonPersonalized: true });
    expect(info('OBTAINED', true)).toMatchObject({ formRequired: false, nonPersonalized: false, privacyOptionsRequired: true });
    expect(info('NOT_REQUIRED', true).nonPersonalized).toBe(false);
  });
});
