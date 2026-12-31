/** MonetizationApi for the Android app: AdMob, Play Billing and app lifecycle. */
import { REMOVE_ADS_FALLBACK_PRICE } from '../core/constants';
import type { GameContext, GameState, MonetizationApi } from '../core/types';
import { AdController } from './adController';
import type { AdPort } from './adPort';
import { decideInterstitial, markAdShown, sanitizeAdState, type AdPolicyState } from './adPolicy';
import { createAudioGate } from './audioGate';
import { Entitlement, type StoreGateway } from './entitlement';
import { attachAppLifecycle, type AppPort } from './lifecycle';

export interface NativeDeps {
  ads: AdPort;
  store: StoreGateway;
  app: AppPort;
  /** window */
  target: EventTarget;
}

const SLOT = 'monetization';
/** Longest a launch waits for the store before preparing ads anyway. */
const STORE_WAIT_MS = 5_000;

/** 'boot' is not idle: it is also the loading state right before a run. */
const isIdle = (state: GameState) => state === 'menu' || state === 'camp';

export function createNativeMonetization(ctx: GameContext, deps: NativeDeps): MonetizationApi & { start(): Promise<void> } {
  const gate = createAudioGate((on) => ctx.audio.setSuspended(on));
  let price: string | null = null;
  let bankedRevive = false;
  let started = false;
  let frames = 0;
  let lastAdMonotonic: number | null = null;
  /** An ad outlasted the wait for it: the spacing starts when it closes. */
  let stampOnClose = false;
  let foreground = true;
  /** The run has reached its death or summit but has not been delivered to onRunEnded yet. */
  let ending = false;
  /** The app was away when, or after, the run reached its end: an ad now would greet the returning player. */
  let leftAtEnd = false;
  /** A consent or privacy form was asked for and has not been answered: it may be loading or open. */
  let formPending = false;

  const inFront = () => foreground && !(typeof document !== 'undefined' && document.hidden);
  const onLeft = () => {
    if (ending) leftAtEnd = true;
  };
  const onEnding = () => {
    ending = true;
    leftAtEnd = !inFront();
  };

  const controller = new AdController(deps.ads, {
    setAdOnScreen: (on) => {
      gate('ad', on);
      if (on || !stampOnClose) return;
      stampOnClose = false;
      stampAd();
    },
    onLateReward: () => {
      bankedRevive = true;
    },
    setFormPending: (on) => {
      formPending = on;
    },
    isIdle: () => isIdle(ctx.flow.state),
    whenIdle: () =>
      new Promise((resolve) => {
        if (isIdle(ctx.flow.state)) return resolve();
        const off = ctx.events.on('state:changed', ({ to }) => {
          if (!isIdle(to)) return;
          off();
          resolve();
        });
      }),
  });

  const entitlement = new Entitlement(deps.store, {
    get: () => ctx.save.data.adsRemoved,
    set: (removed) => {
      ctx.save.data.adsRemoved = removed;
      ctx.save.commit();
      if (removed) {
        controller.stop();
        ctx.events.emit('ads:removed', {});
      } else if (started) {
        void controller.start();
      }
    },
  });

  const fetchPrice = async () => {
    try {
      price = (await deps.store.price()) ?? price;
    } catch (error) {
      console.warn('[billing] no price yet', error);
    }
  };

  function readPolicy(): AdPolicyState {
    return sanitizeAdState(ctx.save.data.modules[SLOT]);
  }

  function writePolicy(state: AdPolicyState): void {
    ctx.save.data.modules[SLOT] = { ...state };
    ctx.save.flush();
  }

  /** A full-screen ad was on screen until now. Leaves the run counters alone. */
  function stampAd(): void {
    lastAdMonotonic = performance.now();
    writePolicy({ ...readPolicy(), lastAdAt: Date.now() });
  }

  /** Everything slow: runs once, after the first frame, and is never awaited by boot. */
  async function start(): Promise<void> {
    // A paying player on a fresh install should be recognised before any ad work.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      entitlement.refresh(),
      new Promise<void>((resolve) => (timer = setTimeout(resolve, STORE_WAIT_MS))),
    ]);
    clearTimeout(timer);
    started = true;
    void fetchPrice();
    if (!entitlement.removed) await controller.start();
  }

  return {
    available: true,

    get adsRemoved() {
      return entitlement.removed;
    },

    get canOfferRevive() {
      return entitlement.removed || bankedRevive || controller.ready('rewarded');
    },

    start,

    init() {
      attachAppLifecycle(deps.app, {
        target: deps.target,
        flushSave: () => ctx.save.flush(),
        pauseRun: () => {
          if (ctx.gameplay.run && ctx.flow.state === 'run') ctx.flow.pause();
        },
        onPause: () => {
          foreground = false;
          onLeft();
          gate('background', true);
        },
        onResume: () => {
          foreground = true;
          gate('background', false);
          controller.appReturned();
          if (!started) return;
          void entitlement.refresh();
          if (!price) void fetchPrice();
          controller.retry();
        },
      });
      deps.target.addEventListener('online', () => {
        if (!started) return;
        void entitlement.refresh();
        if (!price) void fetchPrice();
        controller.retry();
      });
      deps.target.addEventListener('pointerdown', () => controller.userInteracted(), true);
      ctx.events.on('run:started', () => {
        bankedRevive = false;
        ending = leftAtEnd = false;
      });
      // The SDK loads and opens a form in one call, so a run can start before it appears.
      ctx.events.on('state:changed', ({ from, to }) => {
        // A player who resumes can reach the game, so the form is not open yet: 'blur' says when it is.
        if (formPending && to === 'run' && from !== 'paused') setTimeout(() => ctx.flow.pause(), 0);
      });
      deps.target.addEventListener('blur', () => {
        if (formPending) ctx.flow.pause();
      });
      ctx.events.on('player:died', onEnding);
      ctx.events.on('run:summit', onEnding);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) onLeft();
        });
      }
    },

    update() {
      // The second frame callback means the first frame has been painted.
      if (frames < 2 && ++frames === 2) void start();
    },

    async onRunEnded(result, opts) {
      try {
        const mayShow = opts?.allowAd !== false && inFront() && !leftAtEnd;
        ending = leftAtEnd = false;
        const sinceAd = lastAdMonotonic === null ? undefined : performance.now() - lastAdMonotonic;
        const before = readPolicy();
        const decision = decideInterstitial({
          result,
          state: before,
          now: Date.now(),
          adsRemoved: entitlement.removed,
          adReady: controller.ready('interstitial') && mayShow,
          sinceAdThisSessionMs: sinceAd,
        });
        if (!decision.show) {
          writePolicy(decision.state);
          return;
        }
        // Recorded before showing, so closing the app during the ad still counts.
        writePolicy(markAdShown(decision.state, Date.now()));
        const outcome = await controller.show('interstitial');
        if (outcome.shown) {
          stampAd();
          stampOnClose = controller.showing;
        } else {
          writePolicy(decision.state);
        }
      } catch (error) {
        console.warn('[ads] run end', error);
      }
    },

    async showRewardedRevive() {
      try {
        if (entitlement.removed) return true;
        if (bankedRevive) {
          bankedRevive = false;
          return true;
        }
        // Counts towards the time between full-screen ads, but not as the one ad per two runs.
        const before = readPolicy();
        writePolicy({ ...before, lastAdAt: Date.now() });
        const { shown, rewarded } = await controller.show('rewarded');
        if (shown) {
          stampAd();
          stampOnClose = controller.showing;
        } else {
          writePolicy(before);
        }
        // Reward earned but the ad is still up: hold the run until the player returns.
        if (rewarded && controller.showing) setTimeout(() => ctx.flow.pause(), 0);
        return rewarded;
      } catch (error) {
        console.warn('[ads] revive', error);
        return false;
      }
    },

    purchaseRemoveAds: () => entitlement.purchase(),
    restorePurchases: () => entitlement.restore(),
    getRemoveAdsPrice: () => price ?? REMOVE_ADS_FALLBACK_PRICE,

    async openPrivacyOptions() {
      try {
        if (!(await controller.openPrivacyOptions())) ctx.ui.toast('ui.privacy.notRequired');
      } catch (error) {
        console.warn('[ads] privacy options', error);
        ctx.ui.toast('ui.privacy.failed');
      }
    },
  };
}
