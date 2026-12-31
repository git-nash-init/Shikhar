/**
 * PLACEHOLDER monetization: no ads, no store; a revive is simply granted. The
 * monetization owner replaces the internals (AdMob, Play Billing, consent, ad
 * policy) while keeping `createMonetization` and the MonetizationApi contract.
 */
import { REMOVE_ADS_FALLBACK_PRICE } from '../core/constants';
import type { GameContext, MonetizationApi } from '../core/types';

export function createMonetization(ctx: GameContext): MonetizationApi {
  return {
    available: false,
    get adsRemoved() {
      return ctx.save.data.adsRemoved;
    },
    canOfferRevive: true,
    async onRunEnded() {},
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
