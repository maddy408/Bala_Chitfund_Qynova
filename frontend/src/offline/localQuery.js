import { cacheGetAllByPrefix, cacheGetEntry } from './db.js';
import { applyOutboxToDueInstallments, applyOutboxToMembers, getActiveOutboxEntries } from './overlay.js';
import { groupInstallmentRows } from '../utils/groupInstallments.js';

function parsePath(path) {
  const [pathname, qs = ''] = String(path || '').split('?');
  const params = new URLSearchParams(qs);
  return { pathname, params };
}

function collectCachedItems(entries, dedupeKey = 'id', unwrapTickets = false) {
  const map = new Map();
  let latestCachedAt = null;
  const ordered = [...(entries || [])].sort((a, b) => (b?.cachedAt || 0) - (a?.cachedAt || 0));
  for (const entry of ordered) {
    if (entry.cachedAt && (!latestCachedAt || entry.cachedAt > latestCachedAt)) {
      latestCachedAt = entry.cachedAt;
    }
    const data = entry?.data;
    const rawList = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    const list = unwrapTickets
      ? rawList.flatMap((it) => (Array.isArray(it?.tickets) && it.tickets.length > 0 ? it.tickets : [it]))
      : rawList;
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

export async function findOfflineInstallmentById(installmentId) {
  if (installmentId === undefined || installmentId === null || installmentId === '') return null;
  const targetId = String(installmentId);

  const dueRows = await cacheGetAllByPrefix('/installments/due');
  const groupInstRows = (await cacheGetAllByPrefix('/groups/')).filter((r) => /^\/groups\/\d+\/installments/.test(r.key));
  const groupListRows = await cacheGetAllByPrefix('/groups?');
  const groupOpt = await cacheGetEntry('/groups/options');
  const { items: groupList } = collectCachedItems([...groupListRows, ...(groupOpt ? [groupOpt] : [])]);
  const groupMap = new Map(groupList.map((g) => [String(g.id), g]));

  const enrichedGroupInstRows = groupInstRows.map((r) => {
    const m = r.key.match(/^\/groups\/(\d+)\/installments/);
    const gid = m ? m[1] : null;
    const grp = gid ? groupMap.get(gid) : null;
    const list = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : [];
    return {
      ...r,
      data: list.map((inst) => ({
        ...inst,
        group_id: inst.group_id ?? (gid ? Number(gid) : null),
        group_name: inst.group_name || grp?.name || '',
        group_code: inst.group_code || grp?.group_code || '',
        group_status: inst.group_status || grp?.status || '',
      })),
    };
  });

  const { items: cachedInsts, cachedAt } = collectCachedItems([...dueRows, ...enrichedGroupInstRows]);
  const activeOutbox = await getActiveOutboxEntries();
  const overlaid = applyOutboxToDueInstallments(cachedInsts, null, { page: 1, limit: Math.max(100, cachedInsts.length + 50), total_records: cachedInsts.length, total_pages: 1 }, activeOutbox, {});
  const found = (overlaid.items || []).find((inst) => String(inst.id) === targetId);
  if (!found) return null;

  if (!found.member_phone && found.member_id) {
    const memberRows = await cacheGetAllByPrefix('/members?');
    const memberOpt = await cacheGetEntry('/members/options');
    const directMember = await cacheGetEntry(`/members/${found.member_id}`);
    const combined = [
      ...(directMember ? [{ data: [directMember.data], cachedAt: directMember.cachedAt }] : []),
      ...memberRows,
      ...(memberOpt ? [memberOpt] : []),
    ];
    const { items: cachedMembers } = collectCachedItems(combined);
    const overlaidMembers = applyOutboxToMembers(cachedMembers, null, activeOutbox, '', 'all');
    const member = (overlaidMembers.items || []).find((m) => String(m.id) === String(found.member_id));
    if (member) {
      return {
        data: {
          ...found,
          member_name: found.member_name || member.name || 'Member',
          member_phone: member.phone || '',
          member_code: found.member_code || member.member_code || '',
        },
        cachedAt,
      };
    }
  }

  return { data: found, cachedAt };
}

export async function resolveOfflineGet(path) {
  const { pathname, params } = parsePath(path);

  // 1. /members/options, /members, /members/{id}, /members/{id}/ledger
  if (pathname === '/members/options') {
    const rows = await cacheGetAllByPrefix('/members?');
    const optEntry = await cacheGetEntry('/members/options');
    const combined = [...(optEntry ? [{ data: optEntry.data, cachedAt: optEntry.cachedAt }] : []), ...rows];
    if (combined.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(combined);
    const search = params.get('search') || '';
    const filtered = items.filter((m) => {
      if (!Boolean(Number(m.is_active ?? 1))) return false;
      return matchesSearch(m, search, ['name', 'phone', 'member_code']);
    });
    const sorted = sortItems(filtered, 'name', 'asc');
    return { data: sorted, cachedAt };
  }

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
    const direct = await cacheGetEntry(`/members/${targetId}`);
    if (direct !== null) return direct;
    const rows = await cacheGetAllByPrefix('/members?');
    const optEntry = await cacheGetEntry('/members/options');
    const combined = [...rows, ...(optEntry ? [{ data: optEntry.data, cachedAt: optEntry.cachedAt }] : [])];
    const { items, cachedAt } = collectCachedItems(combined);
    const found = items.find((m) => String(m.id) === targetId);
    return found ? { data: found, cachedAt } : null;
  }

  const ledgerMatch = pathname.match(/^\/members\/(\d+)\/ledger$/);
  if (ledgerMatch) {
    const targetId = ledgerMatch[1];
    const rows = await cacheGetAllByPrefix(`/members/${targetId}/ledger`);
    if (rows.length > 0) {
      const ordered = [...rows].sort((a, b) => (b.cachedAt || 0) - (a.cachedAt || 0));
      const base = ordered[0].data;
      const cachedAt = ordered[0].cachedAt || null;
      const payMap = new Map();
      for (const r of ordered) {
        for (const p of r.data?.payments?.items || []) {
          if (!payMap.has(String(p.id))) payMap.set(String(p.id), p);
        }
      }
      const pType = params.get('payment_type') || '';
      const pMode = params.get('payment_mode') || '';
      const search = params.get('search') || '';
      const filteredPays = Array.from(payMap.values()).filter((p) => {
        if (pType && p.payment_type !== pType) return false;
        if (pMode && p.payment_mode !== pMode) return false;
        return matchesSearch(p, search, ['receipt_number', 'group_name', 'group_code', 'transaction_reference', 'cheque_number', 'cheque_bank']);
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

    // Fallback synthesis from cached tickets, installments, and payments
    const ticketRows = await cacheGetAllByPrefix('/groups/');
    const groupRows = await cacheGetAllByPrefix('/groups?');
    const groupOpt = await cacheGetEntry('/groups/options');
    const { items: groupList } = collectCachedItems([...groupRows, ...(groupOpt ? [groupOpt] : [])]);
    const groupMap = new Map(groupList.map((g) => [String(g.id), g]));

    const memberTickets = [];
    const seenTicketIds = new Set();
    let latestCachedAt = null;
    const instRows = [];
    for (const r of ticketRows) {
      if (/^\/groups\/\d+\/tickets/.test(r.key)) {
        if (r.cachedAt && (!latestCachedAt || r.cachedAt > latestCachedAt)) latestCachedAt = r.cachedAt;
        const list = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : [];
        for (const t of list) {
          if (String(t.member_id) === targetId && !seenTicketIds.has(String(t.id))) {
            seenTicketIds.add(String(t.id));
            memberTickets.push(t);
          }
        }
      } else if (/^\/groups\/\d+\/installments/.test(r.key)) {
        instRows.push(r);
      }
    }
    const { items: allInsts } = collectCachedItems(instRows);
    const enrichedTickets = memberTickets.map((t) => {
      const grp = groupMap.get(String(t.group_id));
      const insts = sortItems(
        allInsts.filter((i) => String(i.group_ticket_id) === String(t.id)),
        'installment_number',
        'asc'
      );
      const totalDue = round2(insts.reduce((s, i) => s + Number(i.due_amount || 0), 0));
      const totalPaid = round2(insts.reduce((s, i) => s + Number(i.paid_amount || 0), 0));
      return {
        ...t,
        group_name: t.group_name || grp?.name || '',
        group_code: t.group_code || grp?.group_code || '',
        chit_value: t.chit_value ?? grp?.chit_value ?? 0,
        monthly_installment: t.monthly_installment ?? grp?.monthly_installment ?? 0,
        total_due: totalDue,
        total_paid: totalPaid,
        balance_due: Math.max(0, round2(totalDue - totalPaid)),
        installments: insts,
      };
    });

    const payRows = await cacheGetAllByPrefix('/payments?');
    if (payRows.length === 0 && enrichedTickets.length === 0) return null;
    const { items: allPays, cachedAt: payCachedAt } = collectCachedItems(payRows);
    if (payCachedAt && (!latestCachedAt || payCachedAt > latestCachedAt)) latestCachedAt = payCachedAt;
    const pType = params.get('payment_type') || '';
    const pMode = params.get('payment_mode') || '';
    const search = params.get('search') || '';
    const memberPays = allPays.filter((p) => {
      if (String(p.member_id || '') !== targetId) return false;
      if (pType && p.payment_type !== pType) return false;
      if (pMode && p.payment_mode !== pMode) return false;
      return matchesSearch(p, search, ['receipt_number', 'group_name', 'group_code', 'transaction_reference', 'cheque_number', 'cheque_bank']);
    });
    const sortedPays = sortItems(memberPays, params.get('sort_by') || 'payment_date', params.get('sort_dir') || 'desc');
    return {
      data: {
        tickets: enrichedTickets,
        payments: paginateItems(sortedPays, params),
      },
      cachedAt: latestCachedAt,
    };
  }

  // 2. /groups/options, /groups, /groups/{id}, /groups/{id}/tickets, /groups/{id}/installments
  if (pathname === '/groups/options') {
    const rows = await cacheGetAllByPrefix('/groups?');
    const optEntry = await cacheGetEntry('/groups/options');
    const combined = [...(optEntry ? [{ data: optEntry.data, cachedAt: optEntry.cachedAt }] : []), ...rows];
    if (combined.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(combined);
    const sorted = sortItems(items, 'name', 'asc');
    return { data: sorted, cachedAt };
  }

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
    const direct = await cacheGetEntry(`/groups/${targetId}`);
    if (direct !== null) return direct;
    const rows = await cacheGetAllByPrefix('/groups?');
    const optEntry = await cacheGetEntry('/groups/options');
    const combined = [...rows, ...(optEntry ? [{ data: optEntry.data, cachedAt: optEntry.cachedAt }] : [])];
    const { items, cachedAt } = collectCachedItems(combined);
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

  // 3. /installments/due, /tickets/{id}/installments, /installments/{id}/history
  const ticketInstMatch = pathname.match(/^\/tickets\/(\d+)\/installments$/);
  if (ticketInstMatch) {
    const ticketId = ticketInstMatch[1];
    const groupRows = (await cacheGetAllByPrefix('/groups/')).filter((r) => /^\/groups\/\d+\/installments/.test(r.key));
    const dueRows = await cacheGetAllByPrefix('/installments/due');
    const { items, cachedAt } = collectCachedItems([...groupRows, ...dueRows], 'id', true);
    const filtered = items.filter((i) => String(i.group_ticket_id) === ticketId);
    if (filtered.length === 0) return null;
    return { data: sortItems(filtered, 'installment_number', 'asc'), cachedAt };
  }

  const instHistoryMatch = pathname.match(/^\/installments\/(\d+)\/history$/);
  if (instHistoryMatch) {
    const instId = instHistoryMatch[1];
    const direct = await cacheGetEntry(`/installments/${instId}/history`);
    if (direct !== null) return direct;

    const groupRows = (await cacheGetAllByPrefix('/groups/')).filter((r) => /^\/groups\/\d+\/installments/.test(r.key));
    const dueRows = await cacheGetAllByPrefix('/installments/due');
    const { items: allInsts, cachedAt: instCachedAt } = collectCachedItems([...dueRows, ...groupRows], 'id', true);
    const inst = allInsts.find((i) => String(i.id) === instId);
    if (!inst) return null;

    const payRows = await cacheGetAllByPrefix('/payments?');
    const { items: allPays } = collectCachedItems(payRows);
    const txs = sortItems(
      allPays.filter((p) => String(p.installment_id) === instId),
      'created_at',
      'desc'
    ).map((tx) => {
      const amt = round2(tx.amount || 0);
      const refAmt = round2(tx.refunded_amount || 0);
      return {
        ...tx,
        refundable_amount:
          tx.refundable_amount !== undefined
            ? Number(tx.refundable_amount)
            : tx.payment_type === 'collection' && tx.status === 'completed'
              ? Math.max(0, round2(amt - refAmt))
              : 0,
      };
    });

    let totalCollected = 0;
    let totalRefunded = 0;
    for (const tx of txs) {
      if (tx.status === 'completed') {
        if (tx.payment_type === 'collection') totalCollected = round2(totalCollected + Number(tx.amount || 0));
        else if (tx.payment_type === 'refund') totalRefunded = round2(totalRefunded + Number(tx.amount || 0));
      }
    }
    const dueAmount = round2(inst.due_amount || 0);
    const paidAmount = round2(inst.paid_amount || 0);
    return {
      data: {
        installment: inst,
        summary: {
          due_amount: dueAmount,
          total_collected: totalCollected,
          total_refunded: totalRefunded,
          net_paid: paidAmount,
          balance: Math.max(0, round2(dueAmount - paidAmount)),
        },
        transactions: txs,
      },
      cachedAt: instCachedAt,
    };
  }

  const singleInstMatch = pathname.match(/^\/installments\/(offline-inst-[a-zA-Z0-9-]+|\d+)$/);
  if (singleInstMatch) {
    return findOfflineInstallmentById(singleInstMatch[1]);
  }

  if (pathname === '/installments/due') {
    const dueRows = await cacheGetAllByPrefix('/installments/due');
    const groupInstRows = (await cacheGetAllByPrefix('/groups/')).filter((r) => /^\/groups\/\d+\/installments/.test(r.key));
    if (dueRows.length === 0 && groupInstRows.length === 0) return null;

    const groupListRows = await cacheGetAllByPrefix('/groups?');
    const groupOpt = await cacheGetEntry('/groups/options');
    const { items: groupList } = collectCachedItems([...groupListRows, ...(groupOpt ? [groupOpt] : [])]);
    const groupMap = new Map(groupList.map((g) => [String(g.id), g]));

    const enrichedGroupInstRows = groupInstRows.map((r) => {
      const m = r.key.match(/^\/groups\/(\d+)\/installments/);
      const gid = m ? m[1] : null;
      const grp = gid ? groupMap.get(gid) : null;
      const list = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : [];
      return {
        ...r,
        data: list.map((inst) => ({
          ...inst,
          group_id: inst.group_id ?? (gid ? Number(gid) : null),
          group_name: inst.group_name || grp?.name || '',
          group_code: inst.group_code || grp?.group_code || '',
          group_status: inst.group_status || grp?.status || '',
        })),
      };
    });

    const { items, cachedAt } = collectCachedItems([...dueRows, ...enrichedGroupInstRows], 'id', true);
    const month = params.get('month') || '';
    const toDate = params.get('to_date') || '';
    const status = params.get('status') || '';
    const groupId = params.get('group_id') || '';
    const search = params.get('search') || '';
    const grouped = params.get('grouped') === '1' || params.get('grouped') === 'true';
    const filtered = items.filter((inst) => {
      if (inst.group_status === 'cancelled') return false;
      if (month && inst.due_date && !String(inst.due_date).startsWith(month)) return false;
      if (!month && toDate && inst.due_date && String(inst.due_date) > toDate) return false;
      if (!month && toDate && Number(inst.paid_amount || 0) >= Number(inst.due_amount || 0)) return false;
      if (groupId && String(inst.group_id || '') !== String(groupId)) return false;
      if (status === 'unpaid' && (inst.is_paid || inst.status === 'paid')) return false;
      if (status === 'collected' && !inst.is_paid && inst.status !== 'paid' && inst.status !== 'partial') return false;
      if (status && status !== 'unpaid' && status !== 'collected' && inst.status !== status) return false;
      return matchesSearch(inst, search, ['member_name', 'member_phone', 'member_code', 'group_name', 'group_code', 'ticket_number']);
    });
    const listToSort = grouped ? groupInstallmentRows(filtered) : filtered;
    const sorted = sortItems(listToSort, params.get('sort_by') || 'due_date', params.get('sort_dir') || 'asc');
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

  // 4. /payments & /payments/{id}/receipt
  const receiptMatch = pathname.match(/^\/payments\/(\d+)\/receipt$/);
  if (receiptMatch) {
    const targetId = receiptMatch[1];
    const direct = await cacheGetEntry(`/payments/${targetId}/receipt`);
    if (direct !== null) return direct;
    const rows = await cacheGetAllByPrefix('/payments?');
    const { items, cachedAt } = collectCachedItems(rows);
    const found = items.find((p) => String(p.id) === targetId);
    return found ? { data: found, cachedAt } : null;
  }
  if (pathname === '/payments') {
    const rows = await cacheGetAllByPrefix('/payments?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const pType = params.get('payment_type') || '';
    const pMode = params.get('payment_mode') || '';
    const bankAccountId = params.get('bank_account_id') || '';
    const pStatus = params.get('status') || '';
    const groupId = params.get('group_id') || '';
    const fromDate = params.get('from_date') || '';
    const toDate = params.get('to_date') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((p) => {
      if (pType && p.payment_type !== pType) return false;
      if (pMode && p.payment_mode !== pMode) return false;
      if (bankAccountId && String(p.bank_account_id || '') !== String(bankAccountId)) return false;
      if (pStatus && p.status !== pStatus) return false;
      if (groupId && String(p.group_id || '') !== String(groupId)) return false;
      if (fromDate && (p.payment_date || '') < fromDate) return false;
      if (toDate && (p.payment_date || '') > toDate) return false;
      return matchesSearch(p, search, ['receipt_number', 'refund_of_receipt_number', 'transaction_reference', 'cheque_number', 'cheque_bank', 'member_name', 'member_code', 'group_name', 'group_code']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'created_at', params.get('sort_dir') || 'desc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 5. /auctions, /auctions/{id}, /auctions/{id}/bids, /auctions/{id}/dividends
  if (pathname === '/auctions') {
    const rows = await cacheGetAllByPrefix('/auctions?');
    const detailRows = (await cacheGetAllByPrefix('/auctions/'))
      .filter((r) => /^\/auctions\/\d+$/.test(r.key) && r.data && r.data.id !== undefined)
      .map((r) => ({ ...r, data: [r.data] }));
    if (rows.length === 0 && detailRows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems([...rows, ...detailRows]);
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
    const direct = await cacheGetEntry(`/auctions/${targetId}`);
    const rows = await cacheGetAllByPrefix('/auctions?');
    const { items, cachedAt: listCachedAt } = collectCachedItems(rows);
    const listMatch = items.find((a) => String(a.id) === targetId);
    if (direct !== null) {
      if (listMatch && listCachedAt && (!direct.cachedAt || listCachedAt > direct.cachedAt)) {
        return {
          data: {
            ...direct.data,
            status: listMatch.status ?? direct.data.status,
            winning_ticket_id: listMatch.winning_ticket_id ?? direct.data.winning_ticket_id,
            winning_ticket_number: listMatch.winning_ticket_number ?? direct.data.winning_ticket_number,
            winning_member_name: listMatch.winning_member_name ?? direct.data.winning_member_name,
            discount_amount: listMatch.discount_amount ?? direct.data.discount_amount,
            dividend_per_ticket: listMatch.dividend_per_ticket ?? direct.data.dividend_per_ticket,
            prize_amount: listMatch.prize_amount ?? direct.data.prize_amount,
            finalized_at: listMatch.finalized_at ?? direct.data.finalized_at,
          },
          cachedAt: listCachedAt,
        };
      }
      return direct;
    }
    const found = listMatch;
    if (!found) return null;
    if (!found.eligible_tickets && found.group_id) {
      const tRows = await cacheGetAllByPrefix(`/groups/${found.group_id}/tickets`);
      const { items: tItems } = collectCachedItems(tRows);
      return {
        data: {
          ...found,
          eligible_tickets: tItems.filter((t) => t.status === 'active'),
        },
        cachedAt: listCachedAt,
      };
    }
    return { data: found, cachedAt: listCachedAt };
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
    const fromDate = params.get('from_date') || '';
    const toDate = params.get('to_date') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((r) => {
      if (wf && r.workflow_status !== wf) return false;
      if (groupId && String(r.group_id || '') !== String(groupId)) return false;
      if (fromDate || toDate) {
        const payList = r.payments || r.disbursements || [];
        const hasMatch = payList.some((p) => {
          if (p.status === 'cancelled') return false;
          const pd = p.payment_date || '';
          if (fromDate && pd < fromDate) return false;
          if (toDate && pd > toDate) return false;
          return true;
        });
        if (!hasMatch) return false;
      }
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

  // 9. /bank-accounts & /bank-accounts/options
  if (pathname === '/bank-accounts/options') {
    const includeInactive = ['1', 'true', 'yes'].includes(String(params.get('include_inactive') || '').toLowerCase());
    const direct = await cacheGetEntry(`/bank-accounts/options?include_inactive=${includeInactive ? '1' : '0'}`);
    if (direct !== null) return direct;
    const rows = await cacheGetAllByPrefix('/bank-accounts?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const filtered = includeInactive ? items : items.filter((a) => Boolean(Number(a.is_active ?? 1)));
    return { data: filtered, cachedAt };
  }
  if (pathname === '/bank-accounts') {
    const rows = await cacheGetAllByPrefix('/bank-accounts?');
    if (rows.length === 0) return null;
    const { items, cachedAt } = collectCachedItems(rows);
    const status = params.get('status') || '';
    const search = params.get('search') || '';
    const filtered = items.filter((ba) => {
      const active = Boolean(Number(ba.is_active ?? 1));
      if (status === 'active' && !active) return false;
      if (status === 'inactive' && active) return false;
      return matchesSearch(ba, search, ['account_holder_name', 'bank_name', 'account_number', 'ifsc_code', 'branch', 'upi_id']);
    });
    const sorted = sortItems(filtered, params.get('sort_by') || 'bank_name', params.get('sort_dir') || 'asc');
    return { data: paginateItems(sorted, params), cachedAt };
  }

  // 10. /message-logs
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
