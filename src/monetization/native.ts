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

const isIdle = (state: GameState) => state === 'boot' || state === 'menu' || state === 'camp';

export function createNativeMonetization(ctx: GameContext, deps: NativeDeps): MonetizationApi & { start(): Promise<void> } {
  const gate = createAudioGate((on) => ctx.audio.setSuspended(on));
  let price: string | null = null;
  let bankedRevive = false;
  let started = false;
  let frames = 0;
  let lastAdMonotonic: number | null = null;

  const controller = new AdController(deps.ads, {
    setAdOnScreen: (on) => gate('ad', on),
    onLateReward: () => {
      bankedRevive = true;
    },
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
        onPause: () => gate('background', true),
        onResume: () => {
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
      });
    },

    update() {
      // The second frame callback means the first frame has been painted.
      if (frames < 2 && ++frames === 2) void start();
    },

    async onRunEnded(result) {
      try {
        const sinceAd = lastAdMonotonic === null ? undefined : performance.now() - lastAdMonotonic;
        const before = readPolicy();
        const decision = decideInterstitial({
          result,
          state: before,
          now: Date.now(),
          adsRemoved: entitlement.removed,
          adReady: controller.ready('interstitial'),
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
          lastAdMonotonic = performance.now();
          writePolicy(markAdShown(decision.state, Date.now()));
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
        const { rewarded } = await controller.show('rewarded');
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
