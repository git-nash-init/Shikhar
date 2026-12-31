/**
 * The one place where ad ids enter the web code.
 *
 * To earn money, set VITE_ADMOB_INTERSTITIAL_ID and VITE_ADMOB_REWARDED_ID (see
 * `.env.example` for a local build, or the repository variables of the same name
 * for GitHub Actions). Without them Google's public TEST ad units are used.
 * The AdMob *app* id is not here: it is the Gradle property ADMOB_APP_ID in
 * `android/gradle.properties`. See docs/ANDROID_RELEASE.md.
 */

/** Google's published Android test ad units. They never earn and are safe to tap. */
export const TEST_INTERSTITIAL_ID = 'ca-app-pub-3940256099942544/1033173712';
export const TEST_REWARDED_ID = 'ca-app-pub-3940256099942544/5224354917';

/** An ad unit id: `ca-app-pub-` + 16 digits + `/` + 10 digits. */
export function isAdUnitId(value: string): boolean {
  return /^ca-app-pub-\d{16}\/\d{10}$/.test(value);
}

/** An AdMob app id: the same with `~` instead of `/`. */
export function isAdMobAppId(value: string): boolean {
  return /^ca-app-pub-\d{16}~\d{10}$/.test(value);
}

export function resolveAdUnitId(value: string | undefined, testId: string, name: string): string {
  const id = (value ?? '').trim();
  if (!id) return testId;
  if (isAdUnitId(id)) return id;
  const what = isAdMobAppId(id) ? 'is an AdMob app id' : 'is not an ad unit id';
  console.warn(`[ads] ${name} ${what} (expected ca-app-pub-.../...); using the test ad unit`);
  return testId;
}

export interface AdConfig {
  interstitialId: string;
  rewardedId: string;
  /** Hashed device ids (printed by the SDK in logcat) that must only ever get test ads. */
  testDevices: string[];
}

export function loadAdConfig(): AdConfig {
  return {
    interstitialId: resolveAdUnitId(import.meta.env.VITE_ADMOB_INTERSTITIAL_ID, TEST_INTERSTITIAL_ID, 'VITE_ADMOB_INTERSTITIAL_ID'),
    rewardedId: resolveAdUnitId(import.meta.env.VITE_ADMOB_REWARDED_ID, TEST_REWARDED_ID, 'VITE_ADMOB_REWARDED_ID'),
    testDevices: String(import.meta.env.VITE_ADMOB_TEST_DEVICES ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  };
}
