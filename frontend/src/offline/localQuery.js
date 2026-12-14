import { cacheGetAllByPrefix, cacheGetEntry } from './db.js';

function parsePath(path) {
  const [pathname, qs = ''] = String(path || '').split('?');
  const params = new URLSearchParams(qs);
  return { pathname, params };
}

function collectCachedItems(entries, dedupeKey = 'id') {
  const map = new Map();
  let latestCachedAt = null;
  for (const entry of entries || []) {
    if (entry.cachedAt && (!latestCachedAt || entry.cachedAt > latestCachedAt)) {
      latestCachedAt = entry.cachedAt;
    }
    const data = entry?.data;
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    for (const item of list) {
      if (!item || item[dedupeKey] === undefined || item[dedupeKey] === null) continue;
      const k = String(item[dedupeKey]);
      if (!map.has(k)) {
        map.set(k, item);
      }
    }
  }
  return { items: Array.from(map.values()), cachedAt: latestCachedAt };
}

function matchesSearch(item, search, fields) {
  const q = String(search || '').trim().toLowerCase();
  if (!q) return true;
  const hay = fields
    .map((f) => item?.[f])
    .filter((v) => v !== undefined && v !== null && v !== '')
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function sortItems(items, sortBy, sortDir = 'asc') {
  if (!sortBy) return items;
  const dir = String(sortDir).toLowerCase() === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    const va = a?.[sortBy];
    const vb = b?.[sortBy];
    if (va === vb) return 0;
    if (va === undefined || va === null) return 1;
    if (vb === undefined || vb === null) return -1;
    const na = Number(va);
    const nb = Number(vb);
    if (Number.isFinite(na) && Number.isFinite(nb) && String(va).trim() !== '' && String(vb).trim() !== '') {
      return (na - nb) * dir;
    }
    return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });
}

function paginateItems(items, params, defaultLimit = 10) {
  const page = Math.max(1, Number(params.get('page')) || 1);
  const limit = Math.max(1, Number(params.get('limit')) || defaultLimit);
  const totalRecords = items.length;
  const totalPages = Math.max(1, Math.ceil(totalRecords / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  const sliced = items.slice(start, start + limit);
  return {
    items: sliced,
    pagination: {
      page: safePage,
      limit,
      total_records: totalRecords,
      total_pages: totalRecords === 0 ? 0 : totalPages,
    },
  };
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export async function resolveOfflineGet(path) {
  const { pathname, params } = parsePath(path);

  // 1. /members & /members/{id} & /members/{id}/ledger
  if (pathname === '/members') {
    const rows = await cacheGetAllByPrefix('/members?');
    const optEntry = await cacheGetEntry('/members/options');
    const combined = [...rows, ...(optEntry ? [{ data: optEntry.data, cachedAt: optEntry.cachedAt }] : [])];
    if (combined.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(combined);
    const status = params.get('status') || 'active';
    const search = params.get('search') || '';
    const filtered = items.filter((m) => {
      const active = Boolean(Number(m.is_active ?? 1));
      if (status === 'active' && !active) return false;
      if (status === 'inactive' && active) return false;
      return matchesSearch(m, search, ['name', 'phone', 'address', 'member_code']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'name', params.get('sort_dir') || 'asc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  const memberMatch = pathname.match(/^\/members\/(\d+)$/);
  if (memberMatch) {
    const targetId = memberMatch[1];
    const rows = await cacheGetAllByPrefix('/members');
    const { items, cachedAt } = collectCachedItems(rows);
    const found = items.find((m) => String(m.id) === targetId);
    return found ? { data: found, cachedAt } : null;
  }

  const ledgerMatch = pathname.match(/^\/members\/(\d+)\/ledger$/);
  if (ledgerMatch) {
    const targetId = ledgerMatch[1];
    const rows = await cacheGetAllByPrefix(`/members/${targetId}/ledger`);
    if (rows.length === 0) return null;
    const base = rows[0].data;
    let cachedAt = rows[0].cachedAt || null;
    const payMap = new Map();
    for (const r of rows) {
      if (r.cachedAt && (!cachedAt || r.cachedAt > cachedAt)) cachedAt = r.cachedAt;
      for (const p of r.data?.payments?.items || []) {
        payMap.set(String(p.id), p);
      }
    }
    const pType = params.get('payment_type') || '';
    const pMode = params.get('payment_mode') || '';
    const search = params.get('search') || '';
    const filteredPays = Array.from(payMap.values()).filter((p) => {
      if (pType && p.payment_type !== pType) return false;
      if (pMode && p.payment_mode !== pMode) return false;
      return matchesSearch(p, search, ['receipt_number', 'group_name', 'group_code', 'transaction_reference']);
    });
    const sorted = sortItems(filteredPays, params.get('sort_by') || 'payment_date', params.get('sort_dir') || 'desc');
    return {
      data: {
        ...base,
        payments: paginateItems(sorted, params),
      },
      cachedAt,
    };
  }

  // 2. /groups, /groups/{id}, /groups/{id}/tickets, /groups/{id}/installments
  if (pathname === '/groups') {
    const rows = await cacheGetAllByPrefix('/groups?');
    const optEntry = await cacheGetEntry('/groups/options');
    const combined = [...rows, ...(optEntry ? [{ data: optEntry.data, cachedAt: optEntry.cachedAt }] : [])];
    if (combined.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(combined);
    const status = params.get('status') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((g) => {
      if (status && g.status !== status) return false;
      return matchesSearch(g, search, ['name', 'group_code']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'created_at', params.get('sort_dir') || 'desc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  const groupMatch = pathname.match(/^\/groups\/(\d+)$/);
  if (groupMatch) {
    const targetId = groupMatch[1];
    const rows = await cacheGetAllByPrefix('/groups');
    const { items, cachedAt } = collectCachedItems(rows);
    const found = items.find((g) => String(g.id) === targetId);
    return found ? { data: found, cachedAt } : null;
  }

  const groupTicketsMatch = pathname.match(/^\/groups\/(\d+)\/tickets(\/all)?$/);
  if (groupTicketsMatch) {
    const gid = groupTicketsMatch[1];
    const rows = await cacheGetAllByPrefix(`/groups/${gid}/tickets`);
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    if (groupTicketsMatch[2] === '/all') {
      return { data: items, cachedAt };
    }
    const status = params.get('status') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((t) => {
      if (status && t.status !== status) return false;
      return matchesSearch(t, search, ['ticket_number', 'member_name', 'member_phone', 'member_code']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'ticket_number', params.get('sort_dir') || 'asc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  const groupInstMatch = pathname.match(/^\/groups\/(\d+)\/installments$/);
  if (groupInstMatch) {
    const gid = groupInstMatch[1];
    const rows = await cacheGetAllByPrefix(`/groups/${gid}/installments`);
    const dueRows = await cacheGetAllByPrefix('/installments/due');
    const combined = [...rows, ...dueRows];
    if (combined.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(combined);
    const ticketId = params.get('group_ticket_id');
    const filtered = items.filter((i) => {
      if (i.group_id !== undefined && String(i.group_id) !== gid) return false;
      if (ticketId && String(i.group_ticket_id) !== String(ticketId)) return false;
      return true;
    });
    if (filtered.length === 0 && rows.length === 0) return null;
    const sorted = sortItems(filtered, 'installment_number', 'asc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 3. /installments/due & /installments/{id}/history
  if (pathname === '/installments/due') {
    const rows = await cacheGetAllByPrefix('/installments/due');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const month = params.get('month') || '';
    const status = params.get('status') || '';
    const groupId = params.get('group_id') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((inst) => {
      if (month && inst.due_date && !String(inst.due_date).startsWith(month)) return false;
      if (groupId && String(inst.group_id || '') !== String(groupId)) return false;
      if (status === 'unpaid' && (inst.is_paid || inst.status === 'paid')) return false;
      if (status === 'collected' && !inst.is_paid && inst.status !== 'paid' && inst.status !== 'partial') return false;
      if (status && status !== 'unpaid' && status !== 'collected' && inst.status !== status) return false;
      return matchesSearch(inst, search, ['member_name', 'member_phone', 'member_code', 'group_name', 'group_code', 'ticket_number']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'due_date', params.get('sort_dir') || 'asc');
    const totalDue = round2(filtered.reduce((s, i) => s + Number(i.due_amount || 0), 0));
    const collected = round2(filtered.reduce((s, i) => s + Number(i.paid_amount || 0), 0));
    const paidCount = filtered.filter((i) => i.is_paid || i.status === 'paid').length;
    const paginated = paginateItems(sorted, params);
    return {
      data: {
        ...paginated,
        summary: {
          total_due: totalDue,
          collected,
          balance: Math.max(0, round2(totalDue - collected)),
          total_count: filtered.length,
          paid_count: paidCount,
        },
      },
      cachedAt,
    };
  }

  // 4. /payments
  if (pathname === '/payments') {
    const rows = await cacheGetAllByPrefix('/payments?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const pType = params.get('payment_type') || '';
    const pMode = params.get('payment_mode') || '';
    const groupId = params.get('group_id') || '';
    const fromDate = params.get('from_date') || '';
    const toDate = params.get('to_date') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((p) => {
      if (pType && p.payment_type !== pType) return false;
      if (pMode && p.payment_mode !== pMode) return false;
      if (groupId && String(p.group_id || '') !== String(groupId)) return false;
      if (fromDate && (p.payment_date || '') < fromDate) return false;
      if (toDate && (p.payment_date || '') > toDate) return false;
      return matchesSearch(p, search, ['receipt_number', 'refund_of_receipt_number', 'transaction_reference', 'member_name', 'member_code', 'group_name', 'group_code']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'created_at', params.get('sort_dir') || 'desc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 5. /auctions, /auctions/{id}, /auctions/{id}/bids, /auctions/{id}/dividends
  if (pathname === '/auctions') {
    const rows = await cacheGetAllByPrefix('/auctions?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const groupId = params.get('group_id') || '';
    const status = params.get('status') || '';
    const aType = params.get('auction_type') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((a) => {
      if (groupId && String(a.group_id || '') !== String(groupId)) return false;
      if (status && a.status !== status) return false;
      if (aType && a.auction_type !== aType) return false;
      return matchesSearch(a, search, ['group_name', 'group_code', 'winning_member_name', 'notes']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'auction_date', params.get('sort_dir') || 'desc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  const auctionMatch = pathname.match(/^\/auctions\/(\d+)$/);
  if (auctionMatch) {
    const targetId = auctionMatch[1];
    const rows = await cacheGetAllByPrefix('/auctions?');
    const { items, cachedAt } = collectCachedItems(rows);
    const found = items.find((a) => String(a.id) === targetId);
    return found ? { data: found, cachedAt } : null;
  }

  const auctionSubMatch = pathname.match(/^\/auctions\/(\d+)\/(bids|dividends)$/);
  if (auctionSubMatch) {
    const aid = auctionSubMatch[1];
    const sub = auctionSubMatch[2];
    const rows = await cacheGetAllByPrefix(`/auctions/${aid}/${sub}`);
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const sorted = sortItems(
      items,
      params.get('sort_by') || (sub === 'bids' ? 'bid_amount' : 'ticket_number'),
      params.get('sort_dir') || (sub === 'bids' ? 'desc' : 'asc')
    );
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 6. /prize-payments
  if (pathname === '/prize-payments') {
    const rows = await cacheGetAllByPrefix('/prize-payments?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const wf = params.get('workflow_status') || '';
    const groupId = params.get('group_id') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((r) => {
      if (wf && r.workflow_status !== wf) return false;
      if (groupId && String(r.group_id || '') !== String(groupId)) return false;
      return matchesSearch(r, search, ['group_name', 'group_code', 'winning_member_name', 'winning_member_phone', 'receipt_number']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'finalized_at', params.get('sort_dir') || 'desc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 7. /reports/{type}/records
  const reportMatch = pathname.match(/^\/reports\/([^/]+)\/records$/);
  if (reportMatch) {
    const rType = reportMatch[1];
    const rows = await cacheGetAllByPrefix(`/reports/${rType}/records`);
    if (rows.length === 0) return null;
    const base = rows[0].data;
    const cachedAt = rows[0].cachedAt || null;
    const allItems = [];
    const seen = new Set();
    for (const r of rows) {
      for (const item of r.data?.items || []) {
        const key = JSON.stringify(item);
        if (!seen.has(key)) {
          seen.add(key);
          allItems.push(item);
        }
      }
    }
    const search = (params.get('search') || '').trim().toLowerCase();
    const filtered = search
      ? allItems.filter((item) => Object.values(item || {}).some((v) => String(v ?? '').toLowerCase().includes(search)))
      : allItems;
    const paginated = paginateItems(filtered, params);
    return {
      data: {
        title: base?.title || '',
        columns: base?.columns || [],
        ...paginated,
      },
      cachedAt,
    };
  }

  // 8. /users
  if (pathname === '/users') {
    const rows = await cacheGetAllByPrefix('/users?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const role = params.get('role') || '';
    const status = params.get('status') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((u) => {
      if (role && u.role !== role) return false;
      const active = Boolean(Number(u.is_active ?? 1));
      if (status === 'active' && !active) return false;
      if (status === 'inactive' && active) return false;
      return matchesSearch(u, search, ['name', 'username', 'email', 'phone']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'name', params.get('sort_dir') || 'asc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 9. /message-logs
  if (pathname === '/message-logs') {
    const rows = await cacheGetAllByPrefix('/message-logs?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const tKey = params.get('template_key') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((l) => {
      if (tKey && l.template_key !== tKey) return false;
      return matchesSearch(l, search, ['member_name', 'phone', 'message', 'template_key']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'created_at', params.get('sort_dir') || 'desc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  return null;
}
