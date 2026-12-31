/** The part of an ad SDK the controller needs, so tests can fake it. */
import type { AdEvent } from './adSession';

export type AdKind = 'interstitial' | 'rewarded';

export interface ConsentState {
  canRequestAds: boolean;
  /** A consent form has to be shown before ads can be requested. */
  formRequired: boolean;
  /** Settings must offer a way back into the consent choices. */
  privacyOptionsRequired: boolean;
  nonPersonalized: boolean;
}

export interface AdPort {
  consentInfo(): Promise<ConsentState>;
  showConsentForm(): Promise<ConsentState>;
  showPrivacyOptions(): Promise<void>;
  initialize(): Promise<void>;
  load(kind: AdKind, nonPersonalized: boolean): Promise<void>;
  /**
   * Puts the loaded ad on screen. For rewarded ads the promise resolves when the
   * reward is earned; rejections are reported through `onEvent` by the caller.
   */
  show(kind: AdKind): Promise<void>;
  onEvent(listener: (kind: AdKind, event: AdEvent) => void): void;
}
