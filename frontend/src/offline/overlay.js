import { cacheGetAllByPrefix, outboxAll } from './db.js';

export function isRefundEntry(entry) {
  return entry?.kind === 'refund' || /^\/installments\/\d+\/refund$/.test(entry?.endpoint || '');
}

export function isMemberEntry(entry) {
  return entry?.kind === 'member' || entry?.endpoint === '/members';
}

export async function getActiveOutboxEntries() {
  const all = await outboxAll();
  return all.filter((e) => e.status !== 'failed');
}

function entryInstallmentId(entry) {
  if (entry?.body?.installment_id) return Number(entry.body.installment_id);
  if (entry?.meta?.installment_id) return Number(entry.meta.installment_id);
  const m = String(entry?.endpoint || '').match(/^\/installments\/(\d+)\/refund$/);
  return m ? Number(m[1]) : null;
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function toProvisionalPayment(entry) {
  const isRefund = isRefundEntry(entry);
  const meta = entry.meta || {};
  return {
    id: `offline-${entry.uuid}`,
    is_offline: true,
    offline_uuid: entry.uuid,
    sync_status: entry.status === 'failed' ? 'Failed Sync' : 'Pending Sync',
    display_status: entry.status === 'failed' ? 'Failed Sync' : 'Pending Sync',
    payment_type: isRefund ? 'refund' : 'collection',
    member_id: meta.member_id ?? null,
    group_ticket_id: meta.group_ticket_id ?? null,
    installment_id: entryInstallmentId(entry),
    refund_of_payment_id: entry.body?.payment_id ?? null,
    refund_of_receipt_number: meta.refund_of_receipt_number ?? null,
    amount: Number(entry.body?.amount || 0),
    payment_mode: entry.body?.payment_mode || 'cash',
    transaction_reference: entry.body?.transaction_reference || '',
    payment_date: entry.body?.payment_date || new Date().toISOString().slice(0, 10),
    receipt_number: `PENDING-${String(entry.uuid).slice(0, 8).toUpperCase()}`,
    status: 'pending_sync',
    verification_notes: entry.body?.reason || '',
    client_uuid: entry.body?.client_uuid || null,
    member_name: meta.member_name || 'Member',
    member_code: meta.member_code || '',
    ticket_number: meta.ticket_number ?? '',
    group_id: meta.group_id ?? null,
    group_name: meta.group_name || '',
    group_code: meta.group_code || '',
    installment_number: meta.installment_number ?? '',
    created_at: entry.created_at,
  };
}

function matchesPaymentFilters(p, filters = {}, search = '') {
  if (filters.payment_type && p.payment_type !== filters.payment_type) return false;
  if (filters.payment_mode && p.payment_mode !== filters.payment_mode) return false;
  if (filters.group_id && String(p.group_id || '') !== String(filters.group_id)) return false;
  if (filters.member_id && String(p.member_id || '') !== String(filters.member_id)) return false;
  if (filters.from_date && p.payment_date < filters.from_date) return false;
  if (filters.to_date && p.payment_date > filters.to_date) return false;
  if (search && search.trim() !== '') {
    const q = search.trim().toLowerCase();
    const hay = [
      p.receipt_number,
      p.refund_of_receipt_number,
      p.transaction_reference,
      p.member_name,
      p.member_code,
      p.group_name,
      p.group_code,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export function applyOutboxToInstallments(items, summary, entries) {
  if (!entries || entries.length === 0) {
    return { items, summary };
  }
  const deltaByInst = new Map();
  for (const entry of entries) {
    if (isMemberEntry(entry)) continue;
    const instId = entryInstallmentId(entry);
    if (!instId) continue;
    const amt = Number(entry.body?.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const delta = isRefundEntry(entry) ? -amt : amt;
    deltaByInst.set(instId, round2((deltaByInst.get(instId) || 0) + delta));
  }

  let totalNetDelta = 0;
  let paidCountDelta = 0;
  const today = new Date().toISOString().slice(0, 10);

  const nextItems = (items || []).map((inst) => {
    const delta = deltaByInst.get(Number(inst.id)) || 0;
    if (delta === 0) return inst;
    const oldPaid = Number(inst.paid_amount || 0);
    const due = Number(inst.due_amount || 0);
    const newPaid = Math.max(0, round2(oldPaid + delta));
    totalNetDelta = round2(totalNetDelta + (newPaid - oldPaid));

    const wasPaid = inst.status === 'paid' || oldPaid >= due;
    let nextStatus;
    if (newPaid >= due) {
      nextStatus = 'paid';
    } else if (newPaid > 0) {
      nextStatus = 'partial';
    } else {
      nextStatus = inst.due_date && inst.due_date < today ? 'overdue' : 'pending';
    }
    const isNowPaid = nextStatus === 'paid';
    if (!wasPaid && isNowPaid) paidCountDelta += 1;
    if (wasPaid && !isNowPaid) paidCountDelta -= 1;

    return {
      ...inst,
      paid_amount: newPaid,
      status: nextStatus,
      has_pending_sync: true,
    };
  });

  const nextSummary = summary
    ? {
        ...summary,
        collected: Math.max(0, round2(Number(summary.collected || 0) + totalNetDelta)),
        balance: Math.max(0, round2(Number(summary.total_due || 0) - Math.max(0, round2(Number(summary.collected || 0) + totalNetDelta)))),
        paid_count: Math.max(0, Number(summary.paid_count || 0) + paidCountDelta),
      }
    : summary;

  return { items: nextItems, summary: nextSummary };
}

export function applyOutboxToPayments(items, pagination, entries, filters = {}, search = '') {
  if (!entries || entries.length === 0) {
    return { items, pagination };
  }
  const existingUuids = new Set((items || []).map((i) => i.client_uuid).filter(Boolean));
  const pendingRefundByOrig = new Map();
  const provisional = [];

  for (const entry of entries) {
    if (isMemberEntry(entry)) continue;
    const cUuid = entry.body?.client_uuid;
    if (cUuid && existingUuids.has(cUuid)) continue;
    const p = toProvisionalPayment(entry);
    if (p.payment_type === 'refund' && p.refund_of_payment_id) {
      pendingRefundByOrig.set(
        Number(p.refund_of_payment_id),
        round2((pendingRefundByOrig.get(Number(p.refund_of_payment_id)) || 0) + p.amount)
      );
    }
    if (matchesPaymentFilters(p, filters, search)) {
      provisional.push(p);
    }
  }

  const updatedItems = (items || []).map((row) => {
    const extraRefund = pendingRefundByOrig.get(Number(row.id)) || 0;
    if (extraRefund <= 0) return row;
    const amt = round2(row.amount);
    const totalRefunded = round2(Number(row.refunded_amount || 0) + extraRefund);
    const refundable = Math.max(0, round2(amt - totalRefunded));
    return {
      ...row,
      refunded_amount: totalRefunded,
      refundable_amount: refundable,
    };
  });

  provisional.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const page = Number(pagination?.page || 1);
  const nextItems = page === 1 ? [...provisional, ...updatedItems] : updatedItems;
  const nextTotal = Number(pagination?.total_records || 0) + provisional.length;
  const limit = Number(pagination?.limit || 10);

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

export function applyOutboxToMemberLedger(data, memberId, entries, filters = {}, search = '') {
  if (!entries || entries.length === 0 || !data) {
    return data;
  }
  const memberEntries = entries.filter((e) => String(e.meta?.member_id || '') === String(memberId));
  if (memberEntries.length === 0) return data;

  const deltaByTicket = new Map();
  for (const entry of memberEntries) {
    const tid = entry.meta?.group_ticket_id;
    if (!tid) continue;
    const amt = Number(entry.body?.amount || 0);
    const delta = isRefundEntry(entry) ? -amt : amt;
    deltaByTicket.set(Number(tid), round2((deltaByTicket.get(Number(tid)) || 0) + delta));
  }

  const nextTickets = (data.tickets || []).map((t) => {
    const delta = deltaByTicket.get(Number(t.id)) || 0;
    if (delta === 0) return t;
    const newPaid = Math.max(0, round2(Number(t.total_paid || 0) + delta));
    const newBal = Math.max(0, round2(Number(t.total_due || 0) - newPaid));
    return { ...t, total_paid: newPaid, balance_due: newBal };
  });

  const payResult = applyOutboxToPayments(
    data.payments?.items || [],
    data.payments?.pagination || { page: 1, limit: 10, total_records: 0, total_pages: 0 },
    memberEntries,
    filters,
    search
  );

  return {
    ...data,
    tickets: nextTickets,
    payments: {
      ...data.payments,
      items: payResult.items,
      pagination: payResult.pagination,
    },
  };
}

export function applyOutboxToInstallmentHistory(data, installmentId, entries) {
  if (!entries || entries.length === 0 || !data) return data;
  const relevant = entries.filter((e) => entryInstallmentId(e) === Number(installmentId));
  if (relevant.length === 0) return data;

  const existingUuids = new Set((data.transactions || []).map((t) => t.client_uuid).filter(Boolean));
  let addedCollected = 0;
  let addedRefunded = 0;
  const pendingRefundByOrig = new Map();
  const provisional = [];

  for (const entry of relevant) {
    if (entry.body?.client_uuid && existingUuids.has(entry.body.client_uuid)) continue;
    const p = toProvisionalPayment(entry);
    if (p.payment_type === 'refund') {
      addedRefunded = round2(addedRefunded + p.amount);
      if (p.refund_of_payment_id) {
        pendingRefundByOrig.set(
          Number(p.refund_of_payment_id),
          round2((pendingRefundByOrig.get(Number(p.refund_of_payment_id)) || 0) + p.amount)
        );
      }
    } else {
      addedCollected = round2(addedCollected + p.amount);
    }
    provisional.push(p);
  }

  const nextTransactions = [
    ...provisional.reverse(),
    ...(data.transactions || []).map((tx) => {
      const extraRef = pendingRefundByOrig.get(Number(tx.id)) || 0;
      if (extraRef <= 0) return tx;
      return {
        ...tx,
        refundable_amount: Math.max(0, round2(Number(tx.refundable_amount || 0) - extraRef)),
      };
    }),
  ];

  const prevSum = data.summary || {};
  const due = Number(prevSum.due_amount || 0);
  const netPaid = Math.max(0, round2(Number(prevSum.net_paid || 0) + addedCollected - addedRefunded));

  return {
    ...data,
    summary: {
      ...prevSum,
      total_collected: round2(Number(prevSum.total_collected || 0) + addedCollected),
      total_refunded: round2(Number(prevSum.total_refunded || 0) + addedRefunded),
      net_paid: netPaid,
      balance: Math.max(0, round2(due - netPaid)),
    },
    transactions: nextTransactions,
  };
}

export function applyOutboxToDashboard(summary, entries) {
  if (!entries || entries.length === 0 || !summary) return summary;
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const monthPrefix = todayStr.slice(0, 7);

  let todayDelta = 0;
  let monthDelta = 0;
  let collectedDelta = 0;
  let outstandingDelta = 0;
  const recentAdditions = [];

  for (const entry of entries) {
    if (isMemberEntry(entry)) continue;
    const amt = Number(entry.body?.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const isRefund = isRefundEntry(entry);
    const signed = isRefund ? -amt : amt;
    collectedDelta = round2(collectedDelta + signed);
    const pDate = entry.body?.payment_date || todayStr;
    if (pDate === todayStr) todayDelta = round2(todayDelta + signed);
    if (pDate.startsWith(monthPrefix)) monthDelta = round2(monthDelta + signed);
    const dueDate = entry.meta?.due_date;
    if (!dueDate || dueDate <= todayStr) {
      outstandingDelta = round2(outstandingDelta - signed);
    }
    recentAdditions.push({
      id: `offline-${entry.uuid}`,
      payment_type: isRefund ? 'refund' : 'collection',
      amount: amt,
      payment_mode: entry.body?.payment_mode || 'cash',
      payment_date: pDate,
      member_name: entry.meta?.member_name || 'Member',
      is_offline: true,
    });
  }

  const nextPending = Math.max(0, round2(Number(summary.pending_amount ?? summary.outstanding_dues ?? 0) + outstandingDelta));

  const memberCountDelta = entries.filter(isMemberEntry).length;

  return {
    ...summary,
    members: {
      ...(summary.members || {}),
      total: Number(summary.members?.total || 0) + memberCountDelta,
    },
    collected_amount: round2(Number(summary.collected_amount || 0) + collectedDelta),
    pending_amount: nextPending,
    collections: {
      today: round2(Number(summary.collections?.today || 0) + todayDelta),
      this_month: round2(Number(summary.collections?.this_month || 0) + monthDelta),
    },
    outstanding_dues: nextPending,
    recent_transactions: [...recentAdditions.reverse(), ...(summary.recent_transactions || [])].slice(0, 10),
  };
}

export function applyOutboxToReport(reportType, recordsData, entries, filters = {}) {
  if (!entries || entries.length === 0 || !recordsData) return recordsData;

  const matching = entries.filter((entry) => {
    if (isMemberEntry(entry)) return false;
    const pDate = entry.body?.payment_date || '';
    const gId = entry.meta?.group_id;
    const mode = entry.body?.payment_mode || '';
    if (filters.from_date && pDate < filters.from_date) return false;
    if (filters.to_date && pDate > filters.to_date) return false;
    if (filters.group_id && String(gId || '') !== String(filters.group_id)) return false;
    if (filters.payment_mode && mode !== filters.payment_mode) return false;
    return true;
  });

  if (matching.length === 0) return recordsData;

  if (reportType === 'collections') {
    const pendingRefundByOrigReceipt = new Map();
    const extraRows = [];
    for (const entry of matching) {
      if (isRefundEntry(entry)) {
        const origRec = entry.meta?.refund_of_receipt_number;
        if (origRec) {
          pendingRefundByOrigReceipt.set(
            origRec,
            round2((pendingRefundByOrigReceipt.get(origRec) || 0) + Number(entry.body?.amount || 0))
          );
        }
      } else {
        extraRows.push({
          Date: entry.body?.payment_date || '',
          'Receipt No': `PENDING-${String(entry.uuid).slice(0, 8).toUpperCase()}`,
          Member: entry.meta?.member_name || 'Member',
          Group: entry.meta?.group_name || '',
          Ticket: entry.meta?.ticket_number ?? '',
          Amount: round2(entry.body?.amount || 0),
          Mode: entry.body?.payment_mode || '',
          Reference: entry.body?.transaction_reference || '',
        });
      }
    }
    const updatedItems = (recordsData.items || []).map((r) => {
      const ref = pendingRefundByOrigReceipt.get(r['Receipt No']) || 0;
      if (ref <= 0) return r;
      return { ...r, Amount: Math.max(0, round2(Number(r.Amount || 0) - ref)) };
    });
    return { ...recordsData, items: [...extraRows.reverse(), ...updatedItems] };
  }

  if (reportType === 'refunds') {
    const extraRows = matching
      .filter(isRefundEntry)
      .map((entry) => ({
        Date: entry.body?.payment_date || '',
        'Refund Receipt': `PENDING-${String(entry.uuid).slice(0, 8).toUpperCase()}`,
        'Original Receipt': entry.meta?.refund_of_receipt_number || '',
        Member: entry.meta?.member_name || 'Member',
        Group: entry.meta?.group_name || '',
        Ticket: entry.meta?.ticket_number ?? '',
        'Installment #': entry.meta?.installment_number ?? '',
        'Refund Amount': round2(entry.body?.amount || 0),
        Mode: entry.body?.payment_mode || '',
        Reason: entry.body?.reason || '',
      }));
    return { ...recordsData, items: [...extraRows.reverse(), ...(recordsData.items || [])] };
  }

  if (reportType === 'payment_mode_summary') {
    const modeMap = new Map();
    for (const row of recordsData.items || []) {
      modeMap.set(row['Payment Mode'], { ...row });
    }
    for (const entry of matching) {
      const mode = entry.body?.payment_mode || 'cash';
      const amt = Number(entry.body?.amount || 0);
      const signed = isRefundEntry(entry) ? -amt : amt;
      const cur = modeMap.get(mode) || { 'Payment Mode': mode, 'Transaction Count': 0, 'Total Amount': 0 };
      cur['Transaction Count'] = Number(cur['Transaction Count'] || 0) + 1;
      cur['Total Amount'] = round2(Number(cur['Total Amount'] || 0) + signed);
      modeMap.set(mode, cur);
    }
    return { ...recordsData, items: Array.from(modeMap.values()) };
  }

  return recordsData;
}

export async function findLocalMemberByPhone(phone) {
  const normalized = String(phone ?? '').trim();
  if (!normalized) return null;

  // 1. Check pending/failed outbox member entries first
  const outbox = await outboxAll();
  for (const entry of outbox) {
    if (!isMemberEntry(entry)) continue;
    const entryPhone = String(entry.body?.phone || '').trim();
    if (entryPhone === normalized) {
      return {
        id: `offline-${entry.uuid}`,
        is_offline: true,
        name: entry.body?.name || entry.meta?.name || '',
        phone: entryPhone,
        address: entry.body?.address || entry.meta?.address || '',
        member_code: 'PENDING',
        is_active: 1,
      };
    }
  }

  // 2. Check all cached /members* responses in IndexedDB
  const cachedRows = await cacheGetAllByPrefix('/members');
  for (const row of cachedRows) {
    const data = row?.data;
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    const match = list.find((m) => String(m?.phone || '').trim() === normalized);
    if (match) return match;
  }

  return null;
}

export function applyOutboxToMembers(items, pagination, entries, search = '', statusFilter = 'active') {
  const memberEntries = (entries || []).filter(isMemberEntry);
  if (memberEntries.length === 0) {
    return { items, pagination };
  }

  const existingUuids = new Set((items || []).map((m) => m.client_uuid).filter(Boolean));
  const existingPhones = new Set((items || []).map((m) => String(m.phone || '').trim()).filter(Boolean));
  const provisional = [];

  for (const entry of memberEntries) {
    const cUuid = entry.body?.client_uuid;
    const phone = String(entry.body?.phone || '').trim();
    if ((cUuid && existingUuids.has(cUuid)) || (phone && existingPhones.has(phone))) continue;
    if (statusFilter === 'inactive') continue;
    if (search && search.trim() !== '') {
      const q = search.trim().toLowerCase();
      const hay = [entry.body?.name, phone, entry.body?.address].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) continue;
    }
    provisional.push({
      id: `offline-${entry.uuid}`,
      is_offline: true,
      offline_uuid: entry.uuid,
      member_code: 'PENDING',
      name: entry.body?.name || '',
      phone,
      address: entry.body?.address || '',
      is_active: 1,
      active_tickets_count: 0,
      created_at: entry.created_at,
    });
  }

  if (provisional.length === 0) {
    return { items, pagination };
  }

  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...provisional.reverse(), ...(items || [])] : items || [];
  const nextTotal = Number(pagination?.total_records || 0) + provisional.length;

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}
