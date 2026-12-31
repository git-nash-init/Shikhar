/** The "Remove Ads" entitlement: what the store says, cached in the save. */
import type { PurchaseOutcome } from '../core/types';

export type Ownership = 'owned' | 'pending' | 'not-owned';
export type PurchaseAttempt = 'purchased' | 'already-owned' | 'cancelled' | 'pending' | 'unavailable' | 'error';

export interface StoreGateway {
  /** Localised price, or null when the store does not say. */
  price(): Promise<string | null>;
  purchase(): Promise<PurchaseAttempt>;
  /**
   * What the store knows, acknowledging the purchase if that is still due.
   * Rejects when the store cannot be reached: that is never "not owned".
   */
  ownership(): Promise<Ownership>;
  /** Asks the store to recover unfinished purchases. */
  restore(): Promise<void>;
  /** Purchases that complete outside `purchase()`, such as deferred payments. */
  onUpdate(listener: (state: 'owned' | 'pending') => void): void;
}

export interface EntitlementCache {
  get(): boolean;
  set(removed: boolean): void;
}

export class Entitlement {
  private grants = 0;
  private buying: Promise<PurchaseOutcome> | null = null;

  constructor(
    private store: StoreGateway,
    private cache: EntitlementCache,
  ) {
    store.onUpdate((state) => {
      if (state === 'owned') this.grant();
    });
  }

  get removed(): boolean {
    return this.cache.get();
  }

  /** Silent check. Keeps the cached value if the store cannot answer. */
  async refresh(): Promise<void> {
    // While the purchase sheet is open the answer is still on its way.
    if (this.buying) return;
    try {
      await this.sync();
    } catch (error) {
      console.warn('[billing] store not reachable, keeping the saved value', error);
    }
  }

  purchase(): Promise<PurchaseOutcome> {
    if (this.removed) return Promise.resolve('purchased');
    this.buying ??= this.buy().finally(() => {
      this.buying = null;
    });
    return this.buying;
  }

  /** False only when the store answered and nothing is owned; rejects when it could not be asked. */
  async restore(): Promise<boolean> {
    try {
      await this.store.restore();
    } catch (error) {
      // Only a recovery step: what is owned is asked below.
      console.warn('[billing] restore failed', error);
    }
    try {
      await this.sync();
    } catch (error) {
      if (!this.removed) throw error;
      console.warn('[billing] store not reachable, keeping the saved value', error);
    }
    return this.removed;
  }

  private async buy(): Promise<PurchaseOutcome> {
    let attempt: PurchaseAttempt;
    try {
      attempt = await this.store.purchase();
    } catch (error) {
      console.warn('[billing] purchase failed', error);
      attempt = 'error';
    }
    if (attempt === 'purchased') {
      this.grant();
      return 'purchased';
    }
    if (attempt === 'error' || attempt === 'already-owned') {
      // The charge may have gone through although the call failed, and Play also
      // says "already owned" for a payment that is still pending.
      try {
        const ownership = await this.sync();
        if (ownership === 'owned') return 'purchased';
        if (ownership === 'pending') return 'pending';
      } catch {
        /* not known to be owned */
      }
      return 'error';
    }
    return attempt;
  }

  private async sync(): Promise<Ownership> {
    const before = this.grants;
    const ownership = await this.store.ownership();
    if (ownership === 'owned') this.grant();
    // A grant that happened while we were asking is newer than this answer.
    else if (before === this.grants && this.cache.get()) this.cache.set(false);
    return ownership;
  }

  private grant(): void {
    this.grants++;
    if (!this.cache.get()) this.cache.set(true);
  }
}
