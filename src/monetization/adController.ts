/** Consent, SDK start-up, preloading and showing of the two full-screen ads. */
import type { AdKind, AdPort, ConsentState } from './adPort';
import { AdSession, type AdOutcome } from './adSession';
import { AdSlot } from './adSlot';
import { withTimeout } from './timeout';

/** The flow gives up on an ad call after 45 s, so answer it just before that. */
export const SETTLE_BY_MS = 43_000;
/** Longest wait for an SDK call that does not involve the player. */
const SDK_TIMEOUT_MS = 20_000;

export interface AdControllerHooks {
  setAdOnScreen(on: boolean): void;
  onLateReward(): void;
  /** A consent or privacy form was asked for / has been answered or has failed. */
  setFormPending(on: boolean): void;
  /** True when a consent form may cover the screen (never mid-run or while a run loads). */
  isIdle(): boolean;
  /** Resolves when `isIdle` becomes true. */
  whenIdle(): Promise<void>;
}

export class AdController {
  private consent: ConsentState | null = null;
  private wanted = false;
  private initialized = false;
  private starting: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private session: AdSession | null = null;
  private sessionKind: AdKind | null = null;
  private readonly slots: Record<AdKind, AdSlot>;

  constructor(
    private port: AdPort,
    private hooks: AdControllerHooks,
  ) {
    const slot = (kind: AdKind) => new AdSlot(() => port.load(kind, this.consent?.nonPersonalized ?? true));
    this.slots = { interstitial: slot('interstitial'), rewarded: slot('rewarded') };
    port.onEvent((kind, event) => {
      if (kind === this.sessionKind) this.session?.handle(event);
    });
  }

  get showing(): boolean {
    return this.session?.isOpen ?? false;
  }

  ready(kind: AdKind): boolean {
    return this.wanted && !this.showing && this.slots[kind].ready;
  }

  /** Begins (or resumes) preparing ads. Safe to call repeatedly; never rejects. */
  start(): Promise<void> {
    this.wanted = true;
    if (this.starting) return this.starting;
    this.clearRetry();
    this.starting = this.prepare().then(
      () => {
        this.starting = null;
      },
      (error) => {
        this.starting = null;
        console.warn('[ads] could not start', error);
        this.scheduleRetry();
      },
    );
    return this.starting;
  }

  /** Ads were removed by purchase. */
  stop(): void {
    this.wanted = false;
    this.clearRetry();
    this.slots.interstitial.disable();
    this.slots.rewarded.disable();
  }

  /** Network or app is back. */
  retry(): void {
    if (!this.wanted) return;
    if (this.retryTimer !== null || !this.consent?.canRequestAds || !this.initialized) {
      this.failures = 0;
      void this.start();
    }
    this.slots.interstitial.retryNow();
    this.slots.rewarded.retryNow();
  }

  show(kind: AdKind): Promise<AdOutcome> {
    if (!this.ready(kind)) return Promise.resolve({ shown: false, rewarded: false });
    const session: AdSession = new AdSession({
      settleByMs: SETTLE_BY_MS,
      rewardGraceMs: kind === 'rewarded' ? 1_000 : 0,
      abandonMs: 180_000,
      returnGraceMs: 3_000,
      onClosed: () => {
        this.hooks.setAdOnScreen(false);
        if (this.wanted) this.slots[kind].reload();
      },
      onLateReward: () => this.hooks.onLateReward(),
    });
    this.session = session;
    this.sessionKind = kind;
    this.hooks.setAdOnScreen(true);
    const failed = (error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      session.handle(code === 'REWARDED_AD_CANCELLED' ? 'dismissed' : 'failed');
    };
    try {
      this.port.show(kind).then(() => {
        if (kind === 'rewarded') session.handle('rewarded');
      }, failed);
    } catch (error) {
      failed(error);
    }
    return session.result;
  }

  appReturned(): void {
    this.session?.appReturned();
  }

  userInteracted(): void {
    this.session?.userInteracted();
  }

  /** Returns false when there is no privacy options form to open. */
  async openPrivacyOptions(): Promise<boolean> {
    this.consent ??= await this.consentInfo();
    if (!this.consent.privacyOptionsRequired) return false;
    await this.withForm(() => this.port.showPrivacyOptions());
    // Ads fetched under the old choice must not be shown.
    this.slots.interstitial.disable();
    this.slots.rewarded.disable();
    this.consent = null;
    try {
      this.consent = await this.consentInfo();
    } catch (error) {
      console.warn('[ads] could not read the new choice', error);
      this.scheduleRetry();
      return true;
    }
    if (!this.wanted || !this.consent.canRequestAds) return true;
    if (this.initialized) {
      this.slots.interstitial.enable();
      this.slots.rewarded.enable();
    } else {
      await this.start();
    }
    return true;
  }

  private async prepare(): Promise<void> {
    let consent = await this.consentInfo();
    if (consent.formRequired) {
      // A run may have begun loading between the wake-up and this line.
      do await this.hooks.whenIdle();
      while (!this.hooks.isIdle());
      if (!this.wanted) return;
      consent = await this.withForm(() => this.port.showConsentForm());
    }
    this.consent = consent;
    if (!this.wanted) return;
    if (!consent.canRequestAds) {
      this.scheduleRetry();
      return;
    }
    if (!this.initialized) {
      await withTimeout(this.port.initialize(), SDK_TIMEOUT_MS, 'the ad SDK did not start');
      this.initialized = true;
    }
    // Consent may have been withdrawn while the SDK was starting.
    if (!this.wanted || !this.consent?.canRequestAds) return;
    this.failures = 0;
    this.slots.interstitial.enable();
    this.slots.rewarded.enable();
  }

  private consentInfo(): Promise<ConsentState> {
    return withTimeout(this.port.consentInfo(), SDK_TIMEOUT_MS, 'no consent information');
  }

  private async withForm<T>(open: () => Promise<T>): Promise<T> {
    this.hooks.setFormPending(true);
    try {
      return await open();
    } finally {
      this.hooks.setFormPending(false);
    }
  }

  private scheduleRetry(): void {
    if (!this.wanted || this.retryTimer !== null) return;
    const delay = Math.min(10_000 * 2 ** this.failures, 600_000);
    this.failures++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.start();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}
