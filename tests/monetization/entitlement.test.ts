import { describe, expect, it, vi } from 'vitest';
import { Entitlement, type Ownership, type PurchaseAttempt, type StoreGateway } from '../../src/monetization/entitlement';
import { attemptFromError, attemptFromTransaction, createPlayStore, findRemoveAds } from '../../src/monetization/billingStore';

function setup(cached = false) {
  let value = cached;
  let update: (state: 'owned' | 'pending') => void = () => {};
  const store = {
    owned: 'not-owned' as Ownership | 'unreachable',
    attempt: 'purchased' as PurchaseAttempt,
    price: async () => '₹500',
    purchase: vi.fn(async () => store.attempt),
    ownership: vi.fn(async () => {
      if (store.owned === 'unreachable') throw new Error('offline');
      return store.owned;
    }),
    restore: vi.fn(async () => {}),
    onUpdate: (listener: typeof update) => void (update = listener),
  };
  const set = vi.fn((removed: boolean) => void (value = removed));
  const entitlement = new Entitlement(store satisfies StoreGateway, { get: () => value, set });
  return { store, set, entitlement, complete: () => update('owned'), pending: () => update('pending') };
}

describe('entitlement', () => {
  it('grants on purchase', async () => {
    const t = setup();
    expect(await t.entitlement.purchase()).toBe('purchased');
    expect(t.entitlement.removed).toBe(true);
  });

  it.each([
    ['owned', 'purchased', true],
    ['pending', 'pending', false],
    ['not-owned', 'error', false],
    ['unreachable', 'error', false],
  ] as const)('on "already owned" asks the store: %s gives %s', async (owned, outcome, removed) => {
    const t = setup();
    t.store.attempt = 'already-owned';
    t.store.owned = owned;
    expect(await t.entitlement.purchase()).toBe(outcome);
    expect(t.entitlement.removed).toBe(removed);
  });

  it('keeps an entitlement granted meanwhile when "already owned" cannot be checked', async () => {
    const t = setup();
    t.store.attempt = 'already-owned';
    t.store.ownership.mockImplementationOnce(async () => {
      t.complete();
      throw new Error('offline');
    });
    await t.entitlement.purchase();
    expect(t.entitlement.removed).toBe(true);
    expect(t.set).not.toHaveBeenCalledWith(false);
  });

  it('does not open the store again once removed', async () => {
    const t = setup(true);
    expect(await t.entitlement.purchase()).toBe('purchased');
    expect(t.store.purchase).not.toHaveBeenCalled();
  });

  it.each(['cancelled', 'unavailable'] as const)('grants nothing when %s', async (attempt) => {
    const t = setup();
    t.store.attempt = attempt;
    expect(await t.entitlement.purchase()).toBe(attempt);
    expect(t.entitlement.removed).toBe(false);
  });

  it('grants a pending purchase only once it completes', async () => {
    const t = setup();
    t.store.attempt = 'pending';
    t.store.owned = 'pending';
    expect(await t.entitlement.purchase()).toBe('pending');
    await t.entitlement.refresh();
    t.pending();
    expect(t.entitlement.removed).toBe(false);
    t.complete();
    expect(t.entitlement.removed).toBe(true);
  });

  it('checks the store after an unclear error', async () => {
    const t = setup();
    t.store.attempt = 'error';
    t.store.owned = 'owned';
    expect(await t.entitlement.purchase()).toBe('purchased');
    const u = setup();
    u.store.attempt = 'error';
    expect(await u.entitlement.purchase()).toBe('error');
  });

  it('survives a store that throws', async () => {
    const t = setup();
    t.store.purchase.mockRejectedValueOnce(new Error('boom'));
    expect(await t.entitlement.purchase()).toBe('error');
  });

  it('runs one purchase at a time', async () => {
    const t = setup();
    await Promise.all([t.entitlement.purchase(), t.entitlement.purchase()]);
    expect(t.store.purchase).toHaveBeenCalledTimes(1);
  });

  it('restores an owned purchase', async () => {
    const t = setup();
    t.store.owned = 'owned';
    expect(await t.entitlement.restore()).toBe(true);
    expect(t.store.restore).toHaveBeenCalled();
  });

  it('restores nothing when nothing was bought', async () => {
    expect(await setup().entitlement.restore()).toBe(false);
  });

  it('rejects a restore when the store cannot be reached', async () => {
    const t = setup();
    t.store.owned = 'unreachable';
    await expect(t.entitlement.restore()).rejects.toThrow('offline');
    expect(t.set).not.toHaveBeenCalled();
  });

  it('goes by what the store owns when only the recovery step fails', async () => {
    const t = setup();
    t.store.restore.mockRejectedValue(new Error('closed'));
    expect(await t.entitlement.restore()).toBe(false);
    t.store.owned = 'owned';
    expect(await t.entitlement.restore()).toBe(true);
  });

  it('does not call a pending purchase restored', async () => {
    const t = setup();
    t.store.owned = 'pending';
    expect(await t.entitlement.restore()).toBe(false);
  });

  it('clears the cache when the store says it is not owned (refund)', async () => {
    const t = setup(true);
    await t.entitlement.refresh();
    expect(t.entitlement.removed).toBe(false);
  });

  it('keeps the cache when the store cannot be reached', async () => {
    const t = setup(true);
    t.store.owned = 'unreachable';
    await t.entitlement.refresh();
    expect(await t.entitlement.restore()).toBe(true);
    expect(t.entitlement.removed).toBe(true);
    expect(t.set).not.toHaveBeenCalled();
  });

  it('ignores a stale "not owned" that arrives after a purchase', async () => {
    const t = setup();
    let answer!: (o: Ownership) => void;
    t.store.ownership.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const refresh = t.entitlement.refresh();
    await t.entitlement.purchase();
    answer('not-owned');
    await refresh;
    expect(t.entitlement.removed).toBe(true);
  });
});

describe('Play store mapping', () => {
  const tx = (purchaseState: string, productIdentifier = 'remove_ads') => ({
    productIdentifier,
    purchaseState,
    transactionId: 't',
    purchaseDate: '',
    willCancel: null,
  });

  it('maps plugin error codes', () => {
    expect(attemptFromError({ code: 'USER_CANCELED' })).toBe('cancelled');
    expect(attemptFromError({ code: 'PURCHASE_PENDING' })).toBe('pending');
    expect(attemptFromError({ code: 'ITEM_ALREADY_OWNED' })).toBe('already-owned');
    expect(attemptFromError({ code: 'BILLING_UNAVAILABLE' })).toBe('unavailable');
    expect(attemptFromError({ code: 'DEVELOPER_ERROR' })).toBe('error');
    expect(attemptFromError(undefined)).toBe('error');
  });

  it('maps purchase states', () => {
    expect(attemptFromTransaction(tx('1'))).toBe('purchased');
    expect(attemptFromTransaction(tx('2'))).toBe('pending');
    expect(attemptFromTransaction(tx('0'))).toBe('error');
    expect(findRemoveAds([tx('1')]).state).toBe('owned');
    expect(findRemoveAds([tx('2')]).state).toBe('pending');
    expect(findRemoveAds([tx('1', 'other')]).state).toBe('not-owned');
  });

  it('acknowledges an owned purchase and rejects when the query fails', async () => {
    const plugin = {
      getPurchases: vi.fn(async () => ({ purchases: [{ ...tx('1'), purchaseToken: 'tok', isAcknowledged: false }] })),
      acknowledgePurchase: vi.fn(async () => {}),
      addListener: vi.fn(async () => {}),
      purchaseProduct: vi.fn(async () => {
        throw Object.assign(new Error('no'), { code: 'USER_CANCELED' });
      }),
    };
    const load = async () => ({ NativePurchases: plugin, PURCHASE_TYPE: { INAPP: 'inapp' } }) as never;
    const store = createPlayStore(load);
    expect(await store.ownership()).toBe('owned');
    expect(plugin.acknowledgePurchase).toHaveBeenCalledWith({ purchaseToken: 'tok' });
    expect(await store.purchase()).toBe('cancelled');
    plugin.getPurchases.mockRejectedValueOnce(new Error('QUERY_PURCHASES_FAILED'));
    await expect(store.ownership()).rejects.toThrow();
    expect(await store.ownership()).toBe('owned');
  });
});
