const DB_NAME = 'chitfund-offline';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cache')) {
        db.createObjectStore('cache', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'uuid' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(storeName, mode) {
  const db = await openDb();
  return db.transaction(storeName, mode).objectStore(storeName);
}

function wrapRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cachePut(key, data) {
  try {
    const store = await tx('cache', 'readwrite');
    await wrapRequest(store.put({ key, data, cachedAt: Date.now() }));
  } catch {
    // IndexedDB unavailable (private browsing etc.) — offline viewing just won't work.
  }
}

export async function cacheGetEntry(key) {
  try {
    const store = await tx('cache', 'readonly');
    const result = await wrapRequest(store.get(key));
    if (!result || result.data === undefined || result.data === null) {
      return null;
    }
    return { data: result.data, cachedAt: result.cachedAt ?? null };
  } catch {
    return null;
  }
}

export async function cacheGet(key) {
  const entry = await cacheGetEntry(key);
  return entry?.data ?? null;
}

export async function cacheGetAllByPrefix(prefix) {
  try {
    const store = await tx('cache', 'readonly');
    const rows = await wrapRequest(store.getAll());
    return (rows || []).filter((r) => typeof r.key === 'string' && r.key.startsWith(prefix));
  } catch {
    return [];
  }
}

export async function cachePruneByPrefix(prefix, keepKeys = new Set()) {
  try {
    const store = await tx('cache', 'readwrite');
    const rows = await wrapRequest(store.getAll());
    for (const r of rows || []) {
      if (typeof r.key === 'string' && r.key.startsWith(prefix) && !keepKeys.has(r.key)) {
        await wrapRequest(store.delete(r.key));
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export async function cacheClear() {
  try {
    const store = await tx('cache', 'readwrite');
    await wrapRequest(store.clear());
  } catch {
    // Ignore storage errors
  }
}

export async function outboxAdd(entry) {
  const store = await tx('outbox', 'readwrite');
  await wrapRequest(store.put(entry));
}

export async function outboxGet(uuid) {
  const store = await tx('outbox', 'readonly');
  const result = await wrapRequest(store.get(uuid));
  return result ?? null;
}

export async function outboxAll() {
  try {
    const store = await tx('outbox', 'readonly');
    const rows = await wrapRequest(store.getAll());
    return (rows || []).sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  } catch {
    return [];
  }
}

export async function outboxRemove(uuid) {
  const store = await tx('outbox', 'readwrite');
  await wrapRequest(store.delete(uuid));
}

export async function outboxCount() {
  const all = await outboxAll();
  return all.length;
}
