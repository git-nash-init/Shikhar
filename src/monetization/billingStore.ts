/** StoreGateway on top of @capgo/native-purchases (Google Play Billing). */
import type { Transaction } from '@capgo/native-purchases';
import { REMOVE_ADS_PRODUCT_ID } from '../core/constants';
import type { Ownership, PurchaseAttempt, StoreGateway } from './entitlement';

/** Play's Purchase.PurchaseState, which the plugin sends as a string. */
const PURCHASED = '1';
const PENDING = '2';

/** Nothing should leave the UI waiting for ever. */
const PURCHASE_TIMEOUT_MS = 10 * 60_000;
const QUERY_TIMEOUT_MS = 20_000;

const UNAVAILABLE = new Set([
  'BILLING_UNAVAILABLE',
  'SERVICE_UNAVAILABLE',
  'SERVICE_DISCONNECTED',
  'SERVICE_TIMEOUT',
  'NETWORK_ERROR',
  'ITEM_UNAVAILABLE',
  'PRODUCT_NOT_FOUND',
  'FEATURE_NOT_SUPPORTED',
  'BILLING_CLIENT_CLOSED',
  'UNIMPLEMENTED',
]);

export function attemptFromError(error: unknown): PurchaseAttempt {
  const code = String((error as { code?: unknown } | null)?.code ?? '');
  if (code === 'USER_CANCELED') return 'cancelled';
  if (code === 'PURCHASE_PENDING') return 'pending';
  if (code === 'ITEM_ALREADY_OWNED') return 'already-owned';
  return UNAVAILABLE.has(code) ? 'unavailable' : 'error';
}

export function attemptFromTransaction(transaction: Pick<Transaction, 'purchaseState'>): PurchaseAttempt {
  if (transaction.purchaseState === PENDING) return 'pending';
  return transaction.purchaseState === PURCHASED ? 'purchased' : 'error';
}

export function findRemoveAds(purchases: readonly Transaction[]): { state: Ownership; transaction?: Transaction } {
  const mine = purchases.filter((p) => p.productIdentifier === REMOVE_ADS_PRODUCT_ID);
  const owned = mine.find((p) => p.purchaseState === PURCHASED);
  if (owned) return { state: 'owned', transaction: owned };
  return { state: mine.some((p) => p.purchaseState === PENDING) ? 'pending' : 'not-owned' };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('store did not answer')), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function createPlayStore(load = () => import('@capgo/native-purchases')): StoreGateway {
  // The plugin shares one connection for queries and closes it after each, so
  // queries are run one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(() => withTimeout(task(), QUERY_TIMEOUT_MS));
    queue = next.catch(() => {});
    return next;
  };

  return {
    price: () =>
      inTurn(async () => {
        const { NativePurchases, PURCHASE_TYPE } = await load();
        const { product } = await NativePurchases.getProduct({
          productIdentifier: REMOVE_ADS_PRODUCT_ID,
          productType: PURCHASE_TYPE.INAPP,
        });
        return product?.priceString || null;
      }),

    async purchase() {
      try {
        const { NativePurchases, PURCHASE_TYPE } = await load();
        const transaction = await withTimeout(
          NativePurchases.purchaseProduct({
            productIdentifier: REMOVE_ADS_PRODUCT_ID,
            productType: PURCHASE_TYPE.INAPP,
            isConsumable: false,
            autoAcknowledgePurchases: true,
          }),
          PURCHASE_TIMEOUT_MS,
        );
        // An acknowledgement that did not stick is retried by the next ownership().
        return attemptFromTransaction(transaction);
      } catch (error) {
        return attemptFromError(error);
      }
    },

    ownership: () =>
      inTurn(async () => {
        const { NativePurchases, PURCHASE_TYPE } = await load();
        const { purchases } = await NativePurchases.getPurchases({ productType: PURCHASE_TYPE.INAPP });
        const found = findRemoveAds(purchases);
        const token = found.transaction?.purchaseToken;
        if (token && found.transaction?.isAcknowledged === false) {
          // Play refunds purchases left unacknowledged for three days.
          try {
            await NativePurchases.acknowledgePurchase({ purchaseToken: token });
          } catch (error) {
            console.warn('[billing] acknowledge failed, will retry next launch', error);
          }
        }
        return found.state;
      }),

    restore: () =>
      inTurn(async () => {
        const { NativePurchases } = await load();
        await NativePurchases.restorePurchases();
      }),

    onUpdate(listener) {
      void load()
        .then(async ({ NativePurchases }) => {
          await NativePurchases.addListener('transactionUpdated', (transaction) => {
            const { state } = findRemoveAds([transaction]);
            if (state !== 'not-owned') listener(state);
          });
        })
        .catch((error) => console.warn('[billing] no purchase updates', error));
    },
  };
}
