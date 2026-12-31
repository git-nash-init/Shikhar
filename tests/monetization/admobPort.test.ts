import { describe, expect, it, vi } from 'vitest';
import { AdMob, MaxAdContentRating } from '@capacitor-community/admob';
import { createAdmobPort } from '../../src/monetization/admobPort';

vi.mock('@capacitor-community/admob', async (original) => ({
  ...(await original<typeof import('@capacitor-community/admob')>()),
  AdMob: { addListener: vi.fn(async () => {}), initialize: vi.fn(async () => {}) },
}));

describe('AdMob port', () => {
  it('limits ads to a Teen rating and leaves the age tags unset', async () => {
    await createAdmobPort({ interstitialId: 'i', rewardedId: 'r', testDevices: ['abc'] }).initialize();
    expect(MaxAdContentRating.Teen).toBe('Teen');
    expect(AdMob.initialize).toHaveBeenCalledExactlyOnceWith({
      initializeForTesting: true,
      testingDevices: ['abc'],
      maxAdContentRating: MaxAdContentRating.Teen,
    });
  });
});
