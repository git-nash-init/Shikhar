/** AdPort on top of @capacitor-community/admob. The plugin is loaded on first use. */
import type { AdKind, AdPort, ConsentState } from './adPort';
import type { AdEvent } from './adSession';
import type { AdConfig } from './config';
import type { AdmobConsentInfo } from '@capacitor-community/admob';

export function consentFrom(info: AdmobConsentInfo): ConsentState {
  const status = String(info.status);
  return {
    canRequestAds: info.canRequestAds === true,
    formRequired: status === 'REQUIRED' && info.isConsentFormAvailable !== false,
    privacyOptionsRequired: String(info.privacyOptionsRequirementStatus) === 'REQUIRED',
    // Where consent applies but has not been given, never ask for personalised ads.
    nonPersonalized: status !== 'OBTAINED' && status !== 'NOT_REQUIRED',
  };
}

export function createAdmobPort(config: AdConfig): AdPort {
  let listener: (kind: AdKind, event: AdEvent) => void = () => {};
  let loading: Promise<typeof import('@capacitor-community/admob')> | null = null;

  // Resolve with the module, never with the plugin object: a Capacitor plugin
  // proxy looks "thenable" and breaks promise resolution.
  const sdk = () => {
    loading ??= import('@capacitor-community/admob').then(async (module) => {
      const { AdMob, InterstitialAdPluginEvents: I, RewardAdPluginEvents: R } = module;
      await Promise.all([
        AdMob.addListener(I.Dismissed, () => listener('interstitial', 'dismissed')),
        AdMob.addListener(I.FailedToShow, () => listener('interstitial', 'failed')),
        AdMob.addListener(R.Rewarded, () => listener('rewarded', 'rewarded')),
        AdMob.addListener(R.Dismissed, () => listener('rewarded', 'dismissed')),
        AdMob.addListener(R.FailedToShow, () => listener('rewarded', 'failed')),
      ]);
      return module;
    });
    return loading;
  };

  const adId = (kind: AdKind) => (kind === 'interstitial' ? config.interstitialId : config.rewardedId);

  return {
    onEvent(next) {
      listener = next;
    },
    async consentInfo() {
      const { AdMob } = await sdk();
      return consentFrom(await AdMob.requestConsentInfo());
    },
    async showConsentForm() {
      const { AdMob } = await sdk();
      return consentFrom(await AdMob.showConsentForm());
    },
    async showPrivacyOptions() {
      const { AdMob } = await sdk();
      await AdMob.showPrivacyOptionsForm();
    },
    async initialize() {
      const { AdMob, MaxAdContentRating } = await sdk();
      await AdMob.initialize({
        initializeForTesting: config.testDevices.length > 0,
        testingDevices: config.testDevices,
        maxAdContentRating: MaxAdContentRating.Teen,
      });
    },
    async load(kind, nonPersonalized) {
      const { AdMob } = await sdk();
      const options = { adId: adId(kind), npa: nonPersonalized, immersiveMode: true };
      if (kind === 'interstitial') await AdMob.prepareInterstitial(options);
      else await AdMob.prepareRewardVideoAd(options);
    },
    async show(kind) {
      const { AdMob } = await sdk();
      if (kind === 'interstitial') await AdMob.showInterstitial({ adId: adId(kind) });
      else await AdMob.showRewardVideoAd({ adId: adId(kind) });
    },
  };
}
