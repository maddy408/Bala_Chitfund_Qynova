import { outboxAdd, outboxAll, outboxGet, outboxRemove } from './db';
import { api, ApiError } from '../services/api';

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const countListeners = new Set();
const stateListeners = new Set();
let syncing = false;

async function notify() {
  const entries = await outboxAll();
  const pendingCount = entries.filter((e) => e.status !== 'failed').length;
  const failedCount = entries.filter((e) => e.status === 'failed').length;

  countListeners.forEach((fn) => fn(pendingCount));
  stateListeners.forEach((fn) => fn({ entries, pendingCount, failedCount }));
}

export function subscribePendingCount(fn) {
  countListeners.add(fn);
  notify();
  return () => countListeners.delete(fn);
}

export function subscribeOutboxState(fn) {
  stateListeners.add(fn);
  notify();
  return () => stateListeners.delete(fn);
}

/**
 * Queues a collection payment while offline. The client_uuid lets the backend
 * de-duplicate safely if this entry gets synced more than once (e.g. retried
 * after a flaky connection).
 */
export async function queuePayment(body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'collection',
    endpoint: '/payments',
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

/**
 * Queues an installment refund while offline. The client_uuid ensures
 * idempotent replay when connectivity returns, and the server revalidates
 * refundable balances on sync.
 */
export async function queueRefund(installmentId, body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'refund',
    endpoint: `/installments/${installmentId}/refund`,
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

/**
 * Queues a new member/customer while offline. The client_uuid lets the backend
 * de-duplicate safely and phone uniqueness is enforced on sync.
 */
export async function queueMember(body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'member',
    endpoint: '/members',
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

export async function getPendingOutbox() {
  return outboxAll();
}

function isPermanentError(err) {
  if (!(err instanceof ApiError)) return false;
  // Network (0), Unauthorized (401), Timeout (408), Rate Limit (429), and 5xx are transient/recoverable.
  return err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 408 && err.status !== 429;
}

export async function syncOutbox() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  let syncedCount = 0;
  try {
    const entries = await outboxAll();
    for (const entry of entries) {
      if (entry.status === 'failed') {
        continue;
      }
      // Collection, installment refund, and member creation are permitted via the offline outbox.
      const isAllowedEndpoint =
        entry.endpoint === '/payments' ||
        entry.endpoint === '/members' ||
        /^\/installments\/\d+\/refund$/.test(entry.endpoint || '');
      if (!isAllowedEndpoint) {
        await outboxAdd({
          ...entry,
          status: 'failed',
          error_message: 'Unauthorized offline operation blocked during synchronization.',
          error_status: 403,
          failed_at: new Date().toISOString(),
        });
        continue;
      }
      try {
        await api.post(entry.endpoint, entry.body);
        await outboxRemove(entry.uuid);
        syncedCount++;
      } catch (err) {
        if (isPermanentError(err)) {
          // Mark permanently rejected entries (e.g., 422 duplicate/already-paid) as failed
          // without discarding them, and continue syncing subsequent valid pending entries.
          await outboxAdd({
            ...entry,
            status: 'failed',
            error_message: err.message || 'Server rejected this transaction',
            error_status: err.status,
            failed_at: new Date().toISOString(),
          });
          continue;
        }
        // Transient/network/auth failure: preserve chronological order of remaining pending entries.
        await outboxAdd({
          ...entry,
          error_message: err?.message || 'Temporary sync error',
          error_status: err instanceof ApiError ? err.status : 0,
        });
        break;
      }
    }
  } finally {
    syncing = false;
    await notify();
    if (syncedCount > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('chitfund:outbox-synced', { detail: { syncedCount } }));
    }
  }
}

export async function retryOutboxEntry(entryUuid, updatedAmount = null) {
  const entry = await outboxGet(entryUuid);
  if (!entry) return;

  const nextBody = { ...entry.body };
  const nextMeta = entry.meta ? { ...entry.meta } : null;

  if (updatedAmount !== null && updatedAmount !== '') {
    nextBody.amount = updatedAmount;
    nextBody.client_uuid = uuid();
    if (nextMeta) nextMeta.amount = updatedAmount;
  }

  await outboxAdd({
    ...entry,
    body: nextBody,
    meta: nextMeta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
  });
  await notify();
  await syncOutbox();
}

export async function discardOutboxEntry(entryUuid) {
  await outboxRemove(entryUuid);
  await notify();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    syncOutbox();
  });
}
