/**
 * The web demo: no ads, no store, revives are free. The owner's preview build of the
 * Android app uses the same thing with ads marked as removed.
 */
import { REMOVE_ADS_FALLBACK_PRICE } from '../core/constants';
import type { GameContext, MonetizationApi } from '../core/types';

export function createWebMonetization(ctx: GameContext, opts: { adsRemoved?: boolean } = {}): MonetizationApi {
  return {
    available: false,
    get adsRemoved() {
      return opts.adsRemoved === true || ctx.save.data.adsRemoved;
    },
    canOfferRevive: true,
    async onRunEnded(_result, _opts) {},
    async showRewardedRevive() {
      return true;
    },
    async purchaseRemoveAds() {
      return 'unavailable';
    },
    async restorePurchases() {
      return false;
    },
    getRemoveAdsPrice: () => REMOVE_ADS_FALLBACK_PRICE,
    async openPrivacyOptions() {},
  };
}
