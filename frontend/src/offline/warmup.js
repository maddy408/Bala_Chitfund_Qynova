import { api } from '../services/api';

let warming = false;

function currentMonthStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export async function warmOfflineCache() {
  if (warming || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  warming = true;
  const month = currentMonthStr();
  const paths = [
    '/auth/me',
    '/settings',
    '/dashboard/summary',
    '/members/options',
    '/groups/options',
    '/members?page=1&limit=10&sort_by=name&sort_dir=asc&status=active',
    '/groups?page=1&limit=10&sort_by=created_at&sort_dir=desc',
    `/installments/due?page=1&limit=10&sort_by=due_date&sort_dir=asc&view=month&month=${month}`,
    '/payments?page=1&limit=10&sort_by=created_at&sort_dir=desc',
    '/auctions?page=1&limit=10&sort_by=auction_date&sort_dir=desc',
    '/prize-payments?page=1&limit=10&sort_by=finalized_at&sort_dir=desc',
    '/message-templates',
  ];

  try {
    await Promise.allSettled(paths.map((p) => api.get(p)));
  } finally {
    warming = false;
  }
}
