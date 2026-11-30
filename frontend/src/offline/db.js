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

export async function cachePut(key, data) {
  try {
    const store = await tx('cache', 'readwrite');
    store.put({ key, data, cachedAt: Date.now() });
  } catch {
    // IndexedDB unavailable (private browsing etc.) — offline viewing just won't work.
  }
}

export async function cacheGet(key) {
  try {
    const store = await tx('cache', 'readonly');
    return await new Promise((resolve) => {
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result?.data ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function outboxAdd(entry) {
  const store = await tx('outbox', 'readwrite');
  store.put(entry);
}

export async function outboxAll() {
  const store = await tx('outbox', 'readonly');
  return new Promise((resolve) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

export async function outboxRemove(uuid) {
  const store = await tx('outbox', 'readwrite');
  store.delete(uuid);
}

export async function outboxCount() {
  const all = await outboxAll();
  return all.length;
}
