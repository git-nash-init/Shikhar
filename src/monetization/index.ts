/**
 * Monetization: AdMob and Google Play Billing in the Android app, a no-op on the
 * web demo. The Capacitor plugins are only downloaded on a native platform.
 */
import { Capacitor } from '@capacitor/core';
import { OWNER_PREVIEW } from '../core/ownerPreview';
import type { GameContext, MonetizationApi } from '../core/types';
import { createAdmobPort } from './admobPort';
import { createPlayStore } from './billingStore';
import { loadAdConfig } from './config';
import { createCapacitorApp } from './lifecycle';
import { createNativeMonetization } from './native';
import { createWebMonetization } from './web';

export function createMonetization(ctx: GameContext): MonetizationApi {
  // The owner's preview build never loads ads or the store.
  if (OWNER_PREVIEW) return createWebMonetization(ctx, { adsRemoved: true });
  if (!Capacitor.isNativePlatform()) return createWebMonetization(ctx);
  ctx.i18n.register('en', {
    'ui.privacy.notRequired': 'No ad privacy choices are needed where you are.',
    'ui.privacy.failed': 'Could not open the privacy options. Check your connection.',
  });
  ctx.i18n.register('hi', {
    'ui.privacy.notRequired': 'आपके क्षेत्र में विज्ञापन गोपनीयता विकल्प की ज़रूरत नहीं है।',
    'ui.privacy.failed': 'गोपनीयता विकल्प नहीं खुल सके। इंटरनेट कनेक्शन जाँचें।',
  });
  return createNativeMonetization(ctx, {
    ads: createAdmobPort(loadAdConfig()),
    store: createPlayStore(),
    app: createCapacitorApp(),
    target: window,
  });
}
