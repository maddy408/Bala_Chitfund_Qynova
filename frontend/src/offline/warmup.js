import { api } from '../services/api';
import { cachePruneByPrefix } from './db';

let warming = false;
let rewarmRequested = false;
let dataChangedTimer = null;

function currentMonthStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function buildPagedPath(basePath, page, limit = 50) {
  const sep = basePath.includes('?') ? '&' : '?';
  return `${basePath}${sep}page=${page}&limit=${limit}`;
}

async function fetchAllPages(basePath, prunePrefix = null) {
  const keepKeys = new Set();
  const allItems = [];
  try {
    const firstPath = buildPagedPath(basePath, 1, 50);
    const first = await api.get(firstPath);
    keepKeys.add(firstPath);
    if (Array.isArray(first?.items)) {
      allItems.push(...first.items);
    }
    const totalPages = Math.max(1, Number(first?.pagination?.total_pages || 1));
    if (totalPages > 1) {
      const restPaths = [];
      for (let p = 2; p <= totalPages; p++) {
        const pPath = buildPagedPath(basePath, p, 50);
        keepKeys.add(pPath);
        restPaths.push(pPath);
      }
      const results = await Promise.allSettled(restPaths.map((p) => api.get(p)));
      for (const res of results) {
        if (res.status === 'fulfilled' && Array.isArray(res.value?.items)) {
          allItems.push(...res.value.items);
        }
      }
    }
    if (prunePrefix) {
      await cachePruneByPrefix(prunePrefix, keepKeys);
    }
  } catch {
    // Endpoint may be restricted (e.g. /users for staff) or temporarily unreachable.
  }
  return allItems;
}

async function runInBatches(items, batchSize, fn) {
  for (let i = 0; i < items.length; i += batchSize) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) break;
    const chunk = items.slice(i, i + batchSize);
    await Promise.allSettled(chunk.map(fn));
  }
}

export async function warmOfflineCache() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (warming) {
    rewarmRequested = true;
    return;
  }
  warming = true;
  rewarmRequested = false;

  const month = currentMonthStr();
  const staticPaths = [
    '/auth/me',
    '/settings',
    '/settings/public',
    '/dashboard/summary',
    '/members/options',
    '/groups/options',
    '/bank-accounts/options?include_inactive=0',
    '/bank-accounts/options?include_inactive=1',
    '/message-templates',
  ];

  try {
    await Promise.allSettled(staticPaths.map((p) => api.get(p)));

    const [members, groups, , , auctions] = await Promise.all([
      fetchAllPages('/members?sort_by=name&sort_dir=asc&status=all', '/members?'),
      fetchAllPages('/groups?sort_by=created_at&sort_dir=desc', '/groups?'),
      fetchAllPages(`/installments/due?sort_by=due_date&sort_dir=asc&view=month&month=${month}`, '/installments/due?'),
      fetchAllPages('/payments?sort_by=created_at&sort_dir=desc', '/payments?'),
      fetchAllPages('/auctions?sort_by=auction_date&sort_dir=desc', '/auctions?'),
      fetchAllPages('/prize-payments?sort_by=finalized_at&sort_dir=desc', '/prize-payments?'),
      fetchAllPages('/users?sort_by=name&sort_dir=asc&status=all', '/users?'),
      fetchAllPages('/bank-accounts?sort_by=bank_name&sort_dir=asc', '/bank-accounts?'),
      fetchAllPages('/message-logs?sort_by=created_at&sort_dir=desc', '/message-logs?'),
      fetchAllPages('/reports/collections/records', '/reports/collections/records'),
      fetchAllPages('/reports/refunds/records', '/reports/refunds/records'),
      fetchAllPages('/reports/dues/records', '/reports/dues/records'),
      fetchAllPages('/reports/auctions/records', '/reports/auctions/records'),
      fetchAllPages('/reports/dividends/records', '/reports/dividends/records'),
      fetchAllPages('/reports/prizes/records', '/reports/prizes/records'),
    ]);

    // Warm full details, tickets, and installment schedules for every group
    await runInBatches(groups, 4, async (g) => {
      if (!g?.id) return;
      await Promise.allSettled([
        api.get(`/groups/${g.id}`),
        api.get(`/groups/${g.id}/tickets/all`),
        fetchAllPages(`/groups/${g.id}/installments`, `/groups/${g.id}/installments`),
      ]);
    });

    // Warm full details, bids, and dividends for every auction
    await runInBatches(auctions, 4, async (a) => {
      if (!a?.id) return;
      const tasks = [
        api.get(`/auctions/${a.id}`),
        fetchAllPages(`/auctions/${a.id}/bids`, `/auctions/${a.id}/bids`),
      ];
      if (a.status !== 'scheduled') {
        tasks.push(fetchAllPages(`/auctions/${a.id}/dividends`, `/auctions/${a.id}/dividends`));
      }
      await Promise.allSettled(tasks);
    });

    // Warm member ledgers in background batches
    await runInBatches(members, 4, async (m) => {
      if (!m?.id) return;
      await api.get(`/members/${m.id}/ledger?page=1&limit=50&sort_by=payment_date&sort_dir=desc`);
    });
  } finally {
    warming = false;
    if (rewarmRequested && (typeof navigator === 'undefined' || navigator.onLine)) {
      rewarmRequested = false;
      warmOfflineCache();
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('chitfund:data-changed', () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (dataChangedTimer) clearTimeout(dataChangedTimer);
    dataChangedTimer = setTimeout(() => {
      dataChangedTimer = null;
      warmOfflineCache();
    }, 400);
  });
  window.addEventListener('chitfund:outbox-synced', () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (dataChangedTimer) {
      clearTimeout(dataChangedTimer);
      dataChangedTimer = null;
    }
    warmOfflineCache();
  });
}
