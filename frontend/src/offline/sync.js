import { outboxAdd, outboxAll, outboxRemove, outboxCount } from './db';
import { api } from '../services/api';

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const listeners = new Set();
let syncing = false;

async function notify() {
  const count = await outboxCount();
  listeners.forEach((fn) => fn(count));
}

export function subscribePendingCount(fn) {
  listeners.add(fn);
  notify();
  return () => listeners.delete(fn);
}

/**
 * Queues a collection payment while offline. The client_uuid lets the backend
 * de-duplicate safely if this entry gets synced more than once (e.g. retried
 * after a flaky connection).
 */
export async function queuePayment(body) {
  const entry = {
    uuid: uuid(),
    endpoint: '/payments',
    body: { ...body, client_uuid: uuid() },
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

export async function getPendingOutbox() {
  return outboxAll();
}

export async function syncOutbox() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  try {
    const entries = await outboxAll();
    for (const entry of entries) {
      try {
        await api.post(entry.endpoint, entry.body);
        await outboxRemove(entry.uuid);
      } catch {
        // Stop on first failure (likely still offline, or a real validation
        // error) — remaining entries stay queued for the next attempt.
        break;
      }
    }
  } finally {
    syncing = false;
    await notify();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    syncOutbox();
  });
}
