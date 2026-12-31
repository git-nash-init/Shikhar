/** The web demo: no ads, no store, revives are free. */
import { REMOVE_ADS_FALLBACK_PRICE } from '../core/constants';
import type { GameContext, MonetizationApi } from '../core/types';

export function createWebMonetization(ctx: GameContext): MonetizationApi {
  return {
    available: false,
    get adsRemoved() {
      return ctx.save.data.adsRemoved;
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
