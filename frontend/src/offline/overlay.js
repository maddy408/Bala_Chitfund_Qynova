import { cacheGetAllByPrefix, outboxAll } from './db.js';
import {
  addMonthsToDateStr,
  getLocalTodayStr,
  groupInstallmentRows,
  matchesInstallmentStatusFilter,
  unwrapInstallmentRows,
} from '../utils/groupInstallments.js';

export function isRefundEntry(entry) {
  return entry?.kind === 'refund' || /^\/installments\/(offline-inst-[a-zA-Z0-9-]+|\d+)\/refund$/.test(entry?.endpoint || '');
}

export function isMemberEntry(entry) {
  return entry?.kind === 'member' || entry?.endpoint === '/members';
}

export function isNonPaymentEntry(entry) {
  if (!entry) return false;
  if (entry.kind) {
    return entry.kind !== 'collection' && entry.kind !== 'collection_bulk' && entry.kind !== 'refund';
  }
  return entry.endpoint !== '/payments' && entry.endpoint !== '/payments/bulk' && !isRefundEntry(entry);
}

export async function getActiveOutboxEntries() {
  const all = await outboxAll();
  return all.filter((e) => e.status !== 'failed');
}

function entryInstallmentId(entry) {
  const raw = entry?.body?.installment_id ?? entry?.meta?.installment_id;
  if (raw !== undefined && raw !== null && raw !== '') {
    return typeof raw === 'string' && raw.startsWith('offline-') ? raw : Number(raw);
  }
  const m = String(entry?.endpoint || '').match(/^\/installments\/(offline-inst-[a-zA-Z0-9-]+|\d+)\/refund$/);
  if (!m) return null;
  return m[1].startsWith('offline-') ? m[1] : Number(m[1]);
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
    refundable_amount: isRefund ? 0 : Number(entry.body?.amount || 0),
    refunded_amount: 0,
    payment_mode: entry.body?.payment_mode || 'cash',
    bank_account_id: entry.body?.bank_account_id ?? null,
    bank_name: meta.bank_name || null,
    bank_account_number: meta.bank_account_number || null,
    transaction_reference: entry.body?.transaction_reference || '',
    cheque_number: entry.body?.cheque_number || null,
    cheque_date: entry.body?.cheque_date || null,
    cheque_bank: entry.body?.cheque_bank || null,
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

function toProvisionalPayments(entry) {
  if (entry?.kind === 'collection_bulk' || Array.isArray(entry?.body?.allocations)) {
    const allocs = entry.body?.allocations || [];
    const metaAllocs = entry.meta?.allocations || [];
    const isMulti = allocs.length > 1;
    const baseUuid = entry.body?.client_uuid || null;
    return allocs.map((a, idx) => {
      const mA = metaAllocs[idx] || {};
      const p = toProvisionalPayment({
        ...entry,
        body: {
          ...entry.body,
          amount: a.amount,
          installment_id: a.installment_id,
          client_uuid: baseUuid ? (isMulti ? `${baseUuid}-${idx}` : baseUuid) : null,
        },
        meta: {
          ...(entry.meta || {}),
          group_ticket_id: mA.group_ticket_id ?? entry.meta?.group_ticket_id ?? null,
          ticket_number: mA.ticket_number ?? entry.meta?.ticket_number ?? '',
          installment_number: mA.installment_number ?? entry.meta?.installment_number ?? '',
          installment_id: a.installment_id,
        },
      });
      return {
        ...p,
        id: `offline-${entry.uuid}-${idx}`,
      };
    });
  }
  return [toProvisionalPayment(entry)];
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
      p.cheque_number,
      p.cheque_bank,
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

function buildAuctionPeriodAdjustments(entries) {
  const periodBaseByKey = new Map();
  const winnerExtras = [];
  const reversedExtras = [];
  const today = getLocalTodayStr();

  for (const entry of entries || []) {
    if (entry.kind === 'auction_finalize') {
      const m = entry.meta || {};
      const gid = m.group_id;
      const instNum = Number(m.installment_number);
      if (gid == null || !Number.isFinite(instNum) || instNum <= 0) continue;

      let collectionPerTicket = m.collection_per_ticket != null ? Number(m.collection_per_ticket) : null;
      if (collectionPerTicket == null || !Number.isFinite(collectionPerTicket)) {
        const discount = Number(m.discount_amount || 0);
        const prize = m.prize_amount != null
          ? Number(m.prize_amount)
          : Math.max(0, Number(m.chit_value || 0) - discount);
        let ticketCount = Number(m.ticket_count || 0);
        if (ticketCount <= 0 && Number(m.dividend_per_ticket || 0) > 0 && discount > 0) {
          ticketCount = Math.round(discount / Number(m.dividend_per_ticket));
        }
        if (ticketCount > 0) {
          collectionPerTicket = round2(prize / ticketCount);
        }
      }
      if (collectionPerTicket != null && Number.isFinite(collectionPerTicket)) {
        periodBaseByKey.set(`${gid}:${instNum}`, round2(collectionPerTicket));
      }

      const extra = round2(Number(m.winner_extra_monthly_amount || 0));
      if (extra > 0 && m.winning_ticket_id != null) {
        winnerExtras.push({
          ticketId: String(m.winning_ticket_id),
          afterInstNum: instNum,
          extra,
          completedOn: (entry.created_at || '').slice(0, 10) || today,
        });
      }
    } else if (entry.kind === 'auction_cancel') {
      const m = entry.meta || {};
      if (m.previous_status === 'completed' && m.group_id != null && m.installment_number != null) {
        const instNum = Number(m.installment_number);
        if (m.monthly_installment != null && Number.isFinite(Number(m.monthly_installment))) {
          periodBaseByKey.set(`${m.group_id}:${instNum}`, round2(Number(m.monthly_installment)));
        }
        if (m.winning_ticket_id != null && Number(m.winner_extra_monthly_amount || 0) > 0) {
          reversedExtras.push({
            ticketId: String(m.winning_ticket_id),
            afterInstNum: instNum,
          });
        }
      }
    }
  }

  return { periodBaseByKey, winnerExtras, reversedExtras };
}

export function applyOutboxToInstallments(items, summary, entries, options = {}) {
  if (!entries || entries.length === 0) {
    return { items, summary };
  }
  const { periodBaseByKey, winnerExtras, reversedExtras } = buildAuctionPeriodAdjustments(entries);
  const deltaByInst = new Map();
  for (const entry of entries) {
    if (entry.kind === 'payment_reverse' || entry.kind === 'payment_delete') {
      const instId = entry.meta?.installment_id;
      const amt = Number(entry.meta?.amount || 0);
      if (instId && Number.isFinite(amt) && amt > 0) {
        const key = String(instId);
        const sign = entry.meta?.payment_type === 'refund' ? 1 : -1;
        deltaByInst.set(key, round2((deltaByInst.get(key) || 0) + sign * amt));
      }
      continue;
    }
    if (isNonPaymentEntry(entry)) continue;
    if (entry.kind === 'collection_bulk' || Array.isArray(entry.body?.allocations)) {
      for (const a of entry.body?.allocations || []) {
        const instId = a?.installment_id;
        const amt = Number(a?.amount || 0);
        if (!instId || !Number.isFinite(amt) || amt <= 0) continue;
        const key = String(instId);
        deltaByInst.set(key, round2((deltaByInst.get(key) || 0) + amt));
      }
      continue;
    }
    const instId = entryInstallmentId(entry);
    if (!instId) continue;
    const amt = Number(entry.body?.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const delta = isRefundEntry(entry) ? -amt : amt;
    const key = String(instId);
    deltaByInst.set(key, round2((deltaByInst.get(key) || 0) + delta));
  }

  let totalNetDelta = 0;
  let totalDueDelta = 0;
  let paidCountDelta = 0;
  const today = getLocalTodayStr();

  const nextItems = (items || []).map((inst) => {
    const oldPaid = Number(inst.paid_amount || 0);
    const oldDue = Number(inst.due_amount || 0);
    let due = oldDue;
    let winnerExtra = Number(inst.winner_extra_amount || 0);
    let auctionTouched = false;

    const gid = inst.group_id ?? options.groupId;
    const instNum = Number(inst.installment_number);
    if (gid != null && Number.isFinite(instNum)) {
      const baseOverride = periodBaseByKey.get(`${gid}:${instNum}`);
      if (baseOverride !== undefined) {
        const candidateDue = round2(baseOverride + winnerExtra);
        if (oldPaid <= candidateDue) {
          due = candidateDue;
          auctionTouched = true;
        }
      }
    }

    for (const we of winnerExtras) {
      if (
        String(inst.group_ticket_id) === we.ticketId &&
        instNum > we.afterInstNum &&
        (!inst.due_date || inst.due_date > we.completedOn) &&
        inst.status !== 'paid' &&
        oldPaid < due &&
        winnerExtra === 0
      ) {
        due = round2(due + we.extra);
        winnerExtra = we.extra;
        auctionTouched = true;
      }
    }

    for (const re of reversedExtras) {
      if (
        String(inst.group_ticket_id) === re.ticketId &&
        instNum > re.afterInstNum &&
        winnerExtra > 0 &&
        oldPaid <= round2(due - winnerExtra)
      ) {
        due = round2(due - winnerExtra);
        winnerExtra = 0;
        auctionTouched = true;
      }
    }

    const delta = deltaByInst.get(String(inst.id)) || 0;
    const oldPaidAfter = Math.max(0, round2(oldPaid + delta));
    let memberOverride = null;
    for (const entry of entries) {
      if (entry.kind !== 'ticket_replace') continue;
      const m = entry.meta || {};
      if (String(m.ticket_id || '') !== String(inst.group_ticket_id)) continue;
      const currentOwner = String(inst.member_id ?? m.old_member_id ?? '');
      if (m.old_member_id != null && currentOwner !== String(m.old_member_id)) continue;
      const rem = round2(due - oldPaidAfter);
      if (rem <= 0.009) continue;
      const effDate = m.effective_date || (entry.created_at || '').slice(0, 10) || today;
      const isPastDue = Boolean(inst.due_date && inst.due_date < effDate);
      if (!isPastDue || m.transfer_outstanding_balance) {
        memberOverride = {
          member_id: entry.body?.member_id ?? m.new_member_id,
          member_name: m.new_member_name || inst.member_name,
          member_code: m.new_member_code || inst.member_code,
          member_phone: m.new_member_phone || inst.member_phone,
        };
      }
    }

    if (delta === 0 && !auctionTouched && !memberOverride) return inst;

    const newPaid = oldPaidAfter;
    totalNetDelta = round2(totalNetDelta + (newPaid - oldPaid));
    totalDueDelta = round2(totalDueDelta + (due - oldDue));

    const wasPaid = inst.status === 'paid' || oldPaid >= oldDue;
    let nextStatus;
    if (newPaid >= due) {
      nextStatus = 'paid';
    } else if (inst.due_date && String(inst.due_date) < today) {
      nextStatus = 'overdue';
    } else if (newPaid > 0) {
      nextStatus = 'partial';
    } else {
      nextStatus = 'pending';
    }
    const isNowPaid = nextStatus === 'paid';
    if (!wasPaid && isNowPaid) paidCountDelta += 1;
    if (wasPaid && !isNowPaid) paidCountDelta -= 1;

    return {
      ...inst,
      ...(memberOverride || {}),
      due_amount: due,
      winner_extra_amount: winnerExtra,
      paid_amount: newPaid,
      status: nextStatus,
      is_paid: isNowPaid,
      has_pending_sync: true,
    };
  });

  const nextTotalDue = summary ? Math.max(0, round2(Number(summary.total_due || 0) + totalDueDelta)) : 0;
  const nextCollected = summary ? Math.max(0, round2(Number(summary.collected || 0) + totalNetDelta)) : 0;
  const nextSummary = summary
    ? {
      ...summary,
      total_due: nextTotalDue,
      collected: nextCollected,
      balance: Math.max(0, round2(nextTotalDue - nextCollected)),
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
  const paymentUpdates = new Map();
  const reversedPaymentIds = new Set();
  const deletedPaymentIds = new Set();
  const provisional = [];

  for (const entry of entries) {
    if (entry.kind === 'payment_update') {
      const pid = String(entry.meta?.payment_id || '');
      if (pid) paymentUpdates.set(pid, entry.body || {});
      continue;
    }
    if (entry.kind === 'payment_reverse') {
      const pid = String(entry.meta?.payment_id || '');
      if (pid) reversedPaymentIds.add(pid);
      continue;
    }
    if (entry.kind === 'payment_delete') {
      const pid = String(entry.meta?.payment_id || '');
      if (pid) deletedPaymentIds.add(pid);
      continue;
    }
    if (isNonPaymentEntry(entry)) continue;
    for (const p of toProvisionalPayments(entry)) {
      if (p.client_uuid && existingUuids.has(p.client_uuid)) continue;
      if (p.payment_type === 'refund' && p.refund_of_payment_id) {
        const origKey = String(p.refund_of_payment_id);
        pendingRefundByOrig.set(
          origKey,
          round2((pendingRefundByOrig.get(origKey) || 0) + p.amount)
        );
      }
      if (matchesPaymentFilters(p, filters, search)) {
        provisional.push(p);
      }
    }
  }

  for (const p of provisional) {
    if (p.payment_type !== 'collection') continue;
    const extraRef = pendingRefundByOrig.get(String(p.id)) || 0;
    if (extraRef > 0) {
      const totalRef = round2(extraRef);
      p.refunded_amount = totalRef;
      p.refundable_amount = Math.max(0, round2(p.amount - totalRef));
    }
  }

  let removedCount = 0;
  const updatedItems = [];
  for (const rawRow of items || []) {
    const rid = String(rawRow.id);
    if (deletedPaymentIds.has(rid)) {
      removedCount++;
      continue;
    }
    let row = rawRow;
    const upd = paymentUpdates.get(rid);
    if (upd) {
      row = {
        ...row,
        payment_mode: upd.payment_mode ?? row.payment_mode,
        bank_account_id: upd.bank_account_id !== undefined ? upd.bank_account_id : row.bank_account_id,
        payment_date: upd.payment_date ?? row.payment_date,
        transaction_reference: upd.transaction_reference ?? row.transaction_reference,
        cheque_number: upd.cheque_number !== undefined ? upd.cheque_number : row.cheque_number,
        cheque_date: upd.cheque_date !== undefined ? upd.cheque_date : row.cheque_date,
        cheque_bank: upd.cheque_bank !== undefined ? upd.cheque_bank : row.cheque_bank,
        has_pending_sync: true,
      };
    }
    if (reversedPaymentIds.has(rid)) {
      row = {
        ...row,
        status: 'cancelled',
        display_status: 'Cancelled',
        has_pending_sync: true,
      };
    }
    const extraRefund = pendingRefundByOrig.get(String(row.id)) || 0;
    if (extraRefund > 0) {
      const amt = round2(row.amount);
      const totalRefunded = round2(Number(row.refunded_amount || 0) + extraRefund);
      const refundable = Math.max(0, round2(amt - totalRefunded));
      row = {
        ...row,
        refunded_amount: totalRefunded,
        refundable_amount: refundable,
      };
    }
    updatedItems.push(row);
  }

  provisional.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const page = Number(pagination?.page || 1);
  const nextItems = page === 1 ? [...provisional, ...updatedItems] : updatedItems;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removedCount + provisional.length);
  const limit = Number(pagination?.limit || 10);

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

function extractOfflineTicketsForMember(memberId, entries) {
  const tickets = [];
  const deletedGroupIds = new Set();
  const deletedTicketIds = new Set();
  for (const e of entries || []) {
    if (e.kind === 'group_delete' && e.meta?.group_id) deletedGroupIds.add(String(e.meta.group_id));
    if (e.kind === 'ticket_delete' && e.meta?.ticket_id) deletedTicketIds.add(String(e.meta.ticket_id));
  }

  for (const entry of entries || []) {
    if (entry.kind === 'group' && Array.isArray(entry.body?.assignments)) {
      const groupId = `offline-group-${entry.uuid}`;
      if (deletedGroupIds.has(groupId)) continue;
      const b = entry.body;
      const duration = Number(b.duration_months || 0);
      const monthly = Number(b.monthly_installment || 0);
      const totalDue = round2(duration * monthly);
      const startDate = b.start_date || new Date().toISOString().slice(0, 10);
      for (const a of b.assignments) {
        if (String(a.member_id || '') !== String(memberId)) continue;
        const tNum = a.ticket_number || 'Pending';
        const ticketId = `offline-ticket-grp-${entry.uuid}-${tNum}`;
        if (deletedTicketIds.has(ticketId)) continue;
        const installments = [];
        const todayStr = getLocalTodayStr();
        for (let i = 1; i <= duration; i++) {
          const dueDate = addMonthsToDateStr(startDate, i - 1);
          installments.push({
            id: `offline-inst-grp-${entry.uuid}-${tNum}-${i}`,
            group_ticket_id: ticketId,
            installment_number: i,
            due_date: dueDate,
            due_amount: monthly,
            paid_amount: 0,
            status: dueDate < todayStr ? 'overdue' : 'pending',
            is_offline: true,
          });
        }
        tickets.push({
          id: ticketId,
          is_offline: true,
          offline_uuid: entry.uuid,
          group_id: groupId,
          group_name: b.name || 'Offline Group',
          group_code: 'PENDING',
          ticket_number: tNum,
          chit_value: Number(b.chit_value || 0),
          monthly_installment: monthly,
          winner_extra_monthly_amount: Number(b.winner_extra_monthly_amount || 0),
          status: 'active',
          total_due: totalDue,
          total_paid: 0,
          balance_due: totalDue,
          allocated_at: entry.created_at?.slice(0, 10),
          installments,
        });
      }
    } else if (entry.kind === 'ticket_allocate' && String(entry.body?.member_id || '') === String(memberId)) {
      const m = entry.meta || {};
      const duration = Number(m.duration_months || 0);
      const monthly = Number(m.monthly_installment || 0);
      const totalDue = round2(duration * monthly);
      const ticketId = `offline-ticket-${entry.uuid}`;
      const startDate = m.start_date || new Date().toISOString().slice(0, 10);
      const installments = [];
      const todayStr = getLocalTodayStr();
      for (let i = 1; i <= duration; i++) {
        const dueDate = addMonthsToDateStr(startDate, i - 1);
        installments.push({
          id: `offline-inst-${entry.uuid}-${i}`,
          group_ticket_id: ticketId,
          installment_number: i,
          due_date: dueDate,
          due_amount: monthly,
          paid_amount: 0,
          status: dueDate < todayStr ? 'overdue' : 'pending',
          is_offline: true,
        });
      }
      tickets.push({
        id: ticketId,
        is_offline: true,
        offline_uuid: entry.uuid,
        group_id: m.group_id ?? null,
        group_name: m.group_name || `Group #${m.group_id || ''}`,
        group_code: m.group_code || 'PENDING',
        ticket_number: entry.body?.ticket_number || m.ticket_number || 'Pending',
        chit_value: Number(m.chit_value || 0),
        monthly_installment: monthly,
        winner_extra_monthly_amount: 0,
        status: 'active',
        total_due: totalDue,
        total_paid: 0,
        balance_due: totalDue,
        allocated_at: entry.body?.allocated_at || entry.created_at?.slice(0, 10),
        installments,
      });
    } else if (entry.kind === 'ticket_allocate_bulk' && Array.isArray(entry.body?.assignments)) {
      const m = entry.meta || {};
      const duration = Number(m.duration_months || 0);
      const monthly = Number(m.monthly_installment || 0);
      const totalDue = round2(duration * monthly);
      const startDate = m.start_date || new Date().toISOString().slice(0, 10);
      for (const a of entry.body.assignments) {
        if (String(a.member_id || '') !== String(memberId)) continue;
        const tNum = a.ticket_number || 'Pending';
        const ticketId = `offline-ticket-${entry.uuid}-${tNum}`;
        const installments = [];
        const todayStr = getLocalTodayStr();
        for (let i = 1; i <= duration; i++) {
          const dueDate = addMonthsToDateStr(startDate, i - 1);
          installments.push({
            id: `offline-inst-${entry.uuid}-${tNum}-${i}`,
            group_ticket_id: ticketId,
            installment_number: i,
            due_date: dueDate,
            due_amount: monthly,
            paid_amount: 0,
            status: dueDate < todayStr ? 'overdue' : 'pending',
            is_offline: true,
          });
        }
        tickets.push({
          id: ticketId,
          is_offline: true,
          offline_uuid: entry.uuid,
          group_id: m.group_id ?? null,
          group_name: m.group_name || `Group #${m.group_id || ''}`,
          group_code: m.group_code || 'PENDING',
          ticket_number: tNum,
          chit_value: Number(m.chit_value || 0),
          monthly_installment: monthly,
          winner_extra_monthly_amount: 0,
          status: 'active',
          total_due: totalDue,
          total_paid: 0,
          balance_due: totalDue,
          allocated_at: a.allocated_at || entry.created_at?.slice(0, 10),
          installments,
        });
      }
    }
  }
  return tickets;
}

export function applyOutboxToMemberLedger(data, memberId, entries, filters = {}, search = '') {
  const baseData = data || {
    tickets: [],
    payments: { items: [], pagination: { page: 1, limit: 10, total_records: 0, total_pages: 1 } },
  };
  if (!entries || entries.length === 0) {
    return baseData;
  }

  const offlineTickets = extractOfflineTicketsForMember(memberId, entries);
  const memberPaymentEntries = entries.filter(
    (e) => !isNonPaymentEntry(e) && String(e.meta?.member_id || '') === String(memberId)
  );

  const deltaByTicket = new Map();
  for (const entry of memberPaymentEntries) {
    const tid = entry.meta?.group_ticket_id;
    const amt = Number(entry.body?.amount || 0);
    const delta = isRefundEntry(entry) ? -amt : amt;
    if (tid) {
      const key = String(tid);
      deltaByTicket.set(key, round2((deltaByTicket.get(key) || 0) + delta));
    }
  }

  const replacedByTicket = new Map();
  for (const entry of entries) {
    if (entry.kind === 'ticket_replace' && entry.meta?.ticket_id) {
      replacedByTicket.set(String(entry.meta.ticket_id), {
        member_id: entry.body?.member_id ?? entry.meta?.new_member_id,
        member_name: entry.meta?.new_member_name || 'Member',
        member_phone: entry.meta?.new_member_phone || '',
        member_code: entry.meta?.new_member_code || '',
      });
    }
  }

  const combinedTickets = [...offlineTickets, ...(baseData.tickets || [])].map((t) => {
    const delta = deltaByTicket.get(String(t.id)) || 0;
    const rep = replacedByTicket.get(String(t.id)) || null;
    const overlaidInsts = Array.isArray(t.installments)
      ? applyOutboxToInstallments(t.installments, null, entries, { groupId: t.group_id }).items
      : null;

    if (delta === 0 && !overlaidInsts && !rep) return t;
    const dueDelta = overlaidInsts
      ? round2(
        overlaidInsts.reduce((s, inst, idx) => s + (Number(inst.due_amount || 0) - Number(t.installments[idx]?.due_amount || 0)), 0)
      )
      : 0;
    const newTotalDue = Math.max(0, round2(Number(t.total_due || 0) + dueDelta));
    const newPaid = Math.max(0, round2(Number(t.total_paid || 0) + delta));
    const newBal = Math.max(0, round2(newTotalDue - newPaid));
    const nextUnpaid = overlaidInsts
      ? overlaidInsts.find((i) => Number(i.due_amount || 0) - Number(i.paid_amount || 0) > 0.009)
      : null;
    const nextMonthlyPayable = nextUnpaid
      ? Number(nextUnpaid.due_amount)
      : overlaidInsts && overlaidInsts.length > 0
        ? Number(overlaidInsts[overlaidInsts.length - 1].due_amount)
        : t.current_monthly_payable;
    return {
      ...t,
      ...(rep ? { ...rep, has_pending_sync: true } : {}),
      total_due: newTotalDue,
      total_paid: newPaid,
      balance_due: newBal,
      ...(nextMonthlyPayable !== undefined ? { current_monthly_payable: nextMonthlyPayable } : {}),
      ...(overlaidInsts ? { installments: overlaidInsts } : {}),
    };
  });

  const payResult = applyOutboxToPayments(
    baseData.payments?.items || [],
    baseData.payments?.pagination || { page: 1, limit: 10, total_records: 0, total_pages: 0 },
    memberPaymentEntries,
    filters,
    search
  );

  return {
    ...baseData,
    tickets: combinedTickets,
    payments: {
      ...baseData.payments,
      items: payResult.items,
      pagination: payResult.pagination,
    },
  };
}

export function applyOutboxToInstallmentHistory(data, installmentId, entries) {
  if (!entries || entries.length === 0 || !data) return data;
  const matchedPayments = [];
  for (const e of entries) {
    if (isNonPaymentEntry(e)) continue;
    for (const p of toProvisionalPayments(e)) {
      if (String(p.installment_id) === String(installmentId)) {
        matchedPayments.push(p);
      }
    }
  }
  if (matchedPayments.length === 0) return data;

  const existingUuids = new Set((data.transactions || []).map((t) => t.client_uuid).filter(Boolean));
  let addedCollected = 0;
  let addedRefunded = 0;
  const pendingRefundByOrig = new Map();
  const provisional = [];

  for (const p of matchedPayments) {
    if (p.client_uuid && existingUuids.has(p.client_uuid)) continue;
    if (p.payment_type === 'refund') {
      addedRefunded = round2(addedRefunded + p.amount);
      if (p.refund_of_payment_id) {
        const origKey = String(p.refund_of_payment_id);
        pendingRefundByOrig.set(
          origKey,
          round2((pendingRefundByOrig.get(origKey) || 0) + p.amount)
        );
      }
    } else {
      addedCollected = round2(addedCollected + p.amount);
    }
    provisional.push(p);
  }

  const nextTransactions = [
    ...provisional.reverse(),
    ...(data.transactions || []),
  ].map((tx) => {
    const extraRef = pendingRefundByOrig.get(String(tx.id)) || 0;
    if (extraRef <= 0) return tx;
    const baseRef = Number(tx.refundable_amount ?? tx.amount ?? 0);
    return {
      ...tx,
      refundable_amount: Math.max(0, round2(baseRef - extraRef)),
    };
  });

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
    if (isNonPaymentEntry(entry)) continue;
    const amt = (entry.kind === 'collection_bulk' || Array.isArray(entry.body?.allocations))
      ? round2((entry.body?.allocations || []).reduce((s, a) => s + Number(a?.amount || 0), 0))
      : Number(entry.body?.amount || 0);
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

  const memberCountDelta =
    entries.filter(isMemberEntry).length -
    entries.filter((e) => e.kind === 'member_delete').length;
  const groupCreates = entries.filter((e) => e.kind === 'group');
  const groupDeletes = entries.filter((e) => e.kind === 'group_delete').length;
  const groupCountDelta = groupCreates.length - groupDeletes;
  const totalChitDelta = groupCreates.reduce((s, e) => s + Number(e.body?.chit_value || 0), 0);
  const ticketCountDelta =
    entries.filter((e) => e.kind === 'ticket_allocate').length +
    entries
      .filter((e) => e.kind === 'ticket_allocate_bulk')
      .reduce((s, e) => s + (Array.isArray(e.body?.assignments) ? e.body.assignments.length : 0), 0) +
    groupCreates.reduce((s, e) => s + (Array.isArray(e.body?.assignments) ? e.body.assignments.length : 0), 0) -
    entries.filter((e) => e.kind === 'ticket_delete').length;
  const distributedDelta = entries
    .filter((e) => e.kind === 'prize_disburse')
    .reduce((s, e) => s + Number(e.body?.amount || 0), 0);

  return {
    ...summary,
    total_chit_amount: Math.max(0, round2(Number(summary.total_chit_amount || 0) + totalChitDelta)),
    distributed_amount: Math.max(0, round2(Number(summary.distributed_amount || 0) + distributedDelta)),
    groups: {
      ...(summary.groups || {}),
      total: Math.max(0, Number(summary.groups?.total || 0) + groupCountDelta),
      active: Math.max(0, Number(summary.groups?.active || 0) + groupCountDelta),
    },
    tickets: {
      ...(summary.tickets || {}),
      total: Math.max(0, Number(summary.tickets?.total || 0) + ticketCountDelta),
      active: Math.max(0, Number(summary.tickets?.active || 0) + ticketCountDelta),
    },
    members: {
      ...(summary.members || {}),
      total: Math.max(0, Number(summary.members?.total || 0) + memberCountDelta),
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
    if (isNonPaymentEntry(entry)) return false;
    const pDate = entry.body?.payment_date || '';
    const gId = entry.meta?.group_id;
    const mode = entry.body?.payment_mode || '';
    const baId = entry.body?.bank_account_id;
    if (filters.from_date && pDate < filters.from_date) return false;
    if (filters.to_date && pDate > filters.to_date) return false;
    if (filters.group_id && String(gId || '') !== String(filters.group_id)) return false;
    if (filters.payment_mode && mode !== filters.payment_mode) return false;
    if (filters.bank_account_id && String(baId || '') !== String(filters.bank_account_id)) return false;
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
          'Bank Account': entry.meta?.bank_name
            ? `${entry.meta.bank_name}${entry.meta.bank_account_number ? ` (${entry.meta.bank_account_number})` : ''}`
            : null,
          Reference: entry.body?.transaction_reference || '',
          'Cheque No': entry.body?.cheque_number || null,
          'Cheque Date': entry.body?.cheque_date || null,
          'Issuing Bank': entry.body?.cheque_bank || null,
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
        'Bank Account': entry.meta?.bank_name
          ? `${entry.meta.bank_name}${entry.meta.bank_account_number ? ` (${entry.meta.bank_account_number})` : ''}`
          : null,
        Reference: entry.body?.transaction_reference || '',
        'Cheque No': entry.body?.cheque_number || null,
        'Cheque Date': entry.body?.cheque_date || null,
        'Issuing Bank': entry.body?.cheque_bank || null,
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

function buildMemberOutboxState(entries) {
  const deletedIds = new Set();
  const deletedGroupIds = new Set();
  const updates = new Map();
  const statuses = new Map();
  const offlineTicketsByMember = new Map();
  const createEntries = [];

  for (const e of entries || []) {
    if (e.kind === 'group_delete' && e.meta?.group_id) {
      deletedGroupIds.add(String(e.meta.group_id));
    }
  }

  for (const entry of entries || []) {
    if (entry.kind === 'member' || entry.endpoint === '/members') {
      createEntries.push(entry);
    } else if (entry.kind === 'member_update') {
      const mid = String(entry.meta?.member_id || '');
      if (mid) updates.set(mid, entry.body || {});
    } else if (entry.kind === 'member_activate') {
      const mid = String(entry.meta?.member_id || '');
      if (mid) statuses.set(mid, 1);
    } else if (entry.kind === 'member_deactivate') {
      const mid = String(entry.meta?.member_id || '');
      if (mid) statuses.set(mid, 0);
    } else if (entry.kind === 'member_delete') {
      const mid = String(entry.meta?.member_id || '');
      if (mid) deletedIds.add(mid);
    } else if (entry.kind === 'group' && Array.isArray(entry.body?.assignments)) {
      if (deletedGroupIds.has(`offline-group-${entry.uuid}`)) continue;
      for (const a of entry.body.assignments) {
        const mid = String(a.member_id || '');
        if (mid) offlineTicketsByMember.set(mid, (offlineTicketsByMember.get(mid) || 0) + 1);
      }
    } else if (entry.kind === 'ticket_allocate') {
      const mid = String(entry.body?.member_id || '');
      if (mid) offlineTicketsByMember.set(mid, (offlineTicketsByMember.get(mid) || 0) + 1);
    } else if (entry.kind === 'ticket_allocate_bulk' && Array.isArray(entry.body?.assignments)) {
      for (const a of entry.body.assignments) {
        const mid = String(a.member_id || '');
        if (mid) offlineTicketsByMember.set(mid, (offlineTicketsByMember.get(mid) || 0) + 1);
      }
    }
  }

  return { deletedIds, updates, statuses, offlineTicketsByMember, createEntries };
}

function buildProvisionalMember(entry, state) {
  const id = `offline-${entry.uuid}`;
  const upd = state.updates.get(id) || {};
  const isActive = state.statuses.has(id)
    ? state.statuses.get(id)
    : Number(entry.meta?.is_active ?? 1);
  const ticketCount = state.offlineTicketsByMember.get(id) || 0;
  return {
    id,
    is_offline: true,
    offline_uuid: entry.uuid,
    member_code: 'PENDING',
    name: upd.name ?? entry.body?.name ?? entry.meta?.name ?? '',
    phone: String(upd.phone ?? entry.body?.phone ?? entry.meta?.phone ?? '').trim(),
    address: upd.address ?? entry.body?.address ?? entry.meta?.address ?? '',
    email: upd.email ?? entry.body?.email ?? '',
    is_active: isActive,
    active_tickets_count: ticketCount,
    can_delete: ticketCount === 0,
    can_deactivate: ticketCount === 0 && isActive === 1,
    has_active_participation: ticketCount > 0,
    has_pending_sync: true,
    created_at: entry.created_at,
  };
}

export async function findLocalMemberByPhone(phone, excludeMemberId = null) {
  const normalized = String(phone ?? '').trim();
  if (!normalized) return null;

  const outbox = await outboxAll();
  const activeOutbox = outbox.filter((e) => e.status !== 'failed');
  const state = buildMemberOutboxState(activeOutbox);

  // 1. Check pending/failed outbox member entries first
  for (const entry of state.createEntries) {
    const prov = buildProvisionalMember(entry, state);
    if (excludeMemberId !== null && String(prov.id) === String(excludeMemberId)) continue;
    if (state.deletedIds.has(String(prov.id))) continue;
    if (prov.phone === normalized) {
      return prov;
    }
  }

  // 2. Check all cached /members* responses in IndexedDB (applying offline updates & deletes)
  const cachedRows = await cacheGetAllByPrefix('/members');
  for (const row of cachedRows) {
    const data = row?.data;
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    for (const raw of list) {
      if (!raw || state.deletedIds.has(String(raw.id))) continue;
      if (excludeMemberId !== null && String(raw.id) === String(excludeMemberId)) continue;
      const upd = state.updates.get(String(raw.id));
      const effectivePhone = String(upd?.phone ?? raw.phone ?? '').trim();
      if (effectivePhone === normalized) {
        return upd ? { ...raw, ...upd, has_pending_sync: true } : raw;
      }
    }
  }

  return null;
}

export function applyOutboxToMember(member, entries) {
  if (!member) return null;
  const state = buildMemberOutboxState(entries);
  const id = String(member.id);
  if (state.deletedIds.has(id)) return null;

  const upd = state.updates.get(id);
  const hasStatus = state.statuses.has(id);
  const extraTickets = state.offlineTicketsByMember.get(id) || 0;
  const nextActive = hasStatus ? state.statuses.get(id) : Number(member.is_active ?? 1);
  const totalActiveTickets = Number(member.active_tickets_count || 0) + extraTickets;

  return {
    ...member,
    ...(upd || {}),
    is_active: nextActive,
    active_tickets_count: totalActiveTickets,
    can_delete: extraTickets > 0 ? false : member.can_delete,
    can_deactivate: totalActiveTickets === 0 && nextActive === 1,
    has_active_participation: extraTickets > 0 ? true : member.has_active_participation,
    has_pending_sync: Boolean(member.has_pending_sync || upd || hasStatus || extraTickets > 0),
  };
}

export function getOfflineMember(memberId, entries) {
  const state = buildMemberOutboxState(entries);
  if (state.deletedIds.has(String(memberId))) return null;
  const entry = state.createEntries.find((e) => `offline-${e.uuid}` === String(memberId));
  if (!entry) return null;
  return buildProvisionalMember(entry, state);
}

export function applyOutboxToMembers(items, pagination, entries, search = '', statusFilter = 'active') {
  if (!entries || entries.length === 0) {
    return { items, pagination };
  }

  const state = buildMemberOutboxState(entries);
  const q = String(search || '').trim().toLowerCase();
  const matchesFilter = (m) => {
    const isActive = Boolean(Number(m.is_active));
    if (statusFilter === 'active' && !isActive) return false;
    if (statusFilter === 'inactive' && isActive) return false;
    if (q !== '') {
      const hay = [m.name, m.phone, m.address, m.member_code].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  let removedFromBase = 0;
  const updatedBase = [];
  for (const raw of items || []) {
    const updated = applyOutboxToMember(raw, entries);
    if (!updated) {
      removedFromBase++;
      continue;
    }
    if (!matchesFilter(updated)) {
      removedFromBase++;
      continue;
    }
    updatedBase.push(updated);
  }

  const existingUuids = new Set(updatedBase.map((m) => m.client_uuid).filter(Boolean));
  const existingPhones = new Set(updatedBase.map((m) => String(m.phone || '').trim()).filter(Boolean));
  const provisional = [];

  for (const entry of state.createEntries) {
    const prov = buildProvisionalMember(entry, state);
    if (state.deletedIds.has(String(prov.id))) continue;
    const cUuid = entry.body?.client_uuid;
    if ((cUuid && existingUuids.has(cUuid)) || (prov.phone && existingPhones.has(prov.phone))) continue;
    if (!matchesFilter(prov)) continue;
    provisional.push(prov);
  }

  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...provisional.reverse(), ...updatedBase] : updatedBase;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removedFromBase + provisional.length);

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

export function applyOutboxToMemberOptions(options, entries) {
  if (!entries || entries.length === 0) return options || [];
  const state = buildMemberOutboxState(entries);
  const result = [];
  const seenIds = new Set();
  const seenPhones = new Set();

  for (const raw of options || []) {
    const updated = applyOutboxToMember(raw, entries);
    if (!updated || !Number(updated.is_active ?? 1)) continue;
    seenIds.add(String(updated.id));
    const phone = String(updated.phone || '').trim();
    if (phone) seenPhones.add(phone);
    result.push(updated);
  }

  for (const entry of state.createEntries) {
    const prov = buildProvisionalMember(entry, state);
    if (state.deletedIds.has(String(prov.id))) continue;
    if (!Number(prov.is_active ?? 1)) continue;
    if (seenIds.has(String(prov.id))) continue;
    if (prov.phone && seenPhones.has(prov.phone)) continue;
    result.unshift(prov);
  }

  return result;
}

export function applyOutboxToGroupTickets(items, pagination, groupId, entries, memberOptions = []) {
  if (!entries || entries.length === 0) return { items, pagination };
  const state = buildMemberOutboxState(entries);
  const memberById = new Map();
  for (const m of memberOptions || []) {
    memberById.set(String(m.id), m);
  }
  for (const entry of state.createEntries) {
    const prov = buildProvisionalMember(entry, state);
    memberById.set(String(prov.id), prov);
  }

  const provisionalTickets = [];
  for (const entry of entries) {
    if (entry.kind === 'ticket_allocate' && String(entry.meta?.group_id) === String(groupId)) {
      const mid = String(entry.body?.member_id || '');
      const mem = memberById.get(mid);
      provisionalTickets.push({
        id: `offline-ticket-${entry.uuid}`,
        is_offline: true,
        offline_uuid: entry.uuid,
        group_id: typeof groupId === 'string' && groupId.startsWith('offline-') ? groupId : Number(groupId),
        ticket_number: entry.body?.ticket_number || entry.meta?.ticket_number || 'Pending',
        member_id: entry.body?.member_id,
        member_name: mem?.name || entry.meta?.member_name || 'Member',
        member_phone: mem?.phone || entry.meta?.member_phone || '',
        member_code: mem?.member_code || 'PENDING',
        status: 'active',
        allocated_at: entry.body?.allocated_at || entry.created_at?.slice(0, 10),
        can_delete: false,
        can_replace: false,
      });
    } else if (entry.kind === 'ticket_allocate_bulk' && String(entry.meta?.group_id) === String(groupId)) {
      for (const a of entry.body?.assignments || []) {
        const mid = String(a.member_id || '');
        const mem = memberById.get(mid);
        provisionalTickets.push({
          id: `offline-ticket-${entry.uuid}-${a.ticket_number}`,
          is_offline: true,
          offline_uuid: entry.uuid,
          group_id: typeof groupId === 'string' && groupId.startsWith('offline-') ? groupId : Number(groupId),
          ticket_number: a.ticket_number,
          member_id: a.member_id,
          member_name: mem?.name || 'Member',
          member_phone: mem?.phone || '',
          member_code: mem?.member_code || 'PENDING',
          status: 'active',
          allocated_at: a.allocated_at || entry.created_at?.slice(0, 10),
          can_delete: false,
          can_replace: false,
        });
      }
    }
  }

  if (provisionalTickets.length === 0) return { items, pagination };
  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...provisionalTickets.reverse(), ...(items || [])] : items || [];
  const nextTotal = Number(pagination?.total_records || 0) + provisionalTickets.length;

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

export function applyOutboxToDueInstallments(items, summary, pagination, entries, opts = {}) {
  const { month = '', groupId = '', status = '', search = '', grouped = false } = opts;
  const flatInput = unwrapInstallmentRows(items);
  if (!entries || entries.length === 0) {
    const outItems = grouped ? groupInstallmentRows(flatInput) : items;
    return { items: outItems, summary, pagination };
  }
  const memberState = buildMemberOutboxState(entries);
  const memberById = new Map();
  for (const entry of memberState.createEntries) {
    const prov = buildProvisionalMember(entry, memberState);
    memberById.set(String(prov.id), prov);
  }

  const deletedGroupIds = new Set();
  const deletedTicketIds = new Set();
  for (const e of entries) {
    if (e.kind === 'group_delete' && e.meta?.group_id) deletedGroupIds.add(String(e.meta.group_id));
    if (e.kind === 'ticket_delete' && e.meta?.ticket_id) deletedTicketIds.add(String(e.meta.ticket_id));
  }

  const today = getLocalTodayStr();
  const q = String(search || '').trim().toLowerCase();
  const existingIds = new Set(flatInput.map((i) => String(i.id)));
  const extraItems = [];

  const pushIfMatchingMonth = ({
    instId,
    ticketId,
    groupIdVal,
    groupName,
    groupCode,
    memberId,
    memberName,
    memberPhone,
    memberCode,
    ticketNumber,
    duration,
    monthly,
    startDate,
  }) => {
    if (groupId && String(groupIdVal || '') !== String(groupId)) return;
    for (let i = 1; i <= duration; i++) {
      const dueDate = addMonthsToDateStr(startDate, i - 1);
      if (month && !String(dueDate).startsWith(month)) continue;
      const fullInstId = typeof instId === 'function' ? instId(i) : `${instId}-${i}`;
      if (existingIds.has(String(fullInstId))) continue;
      const item = {
        id: fullInstId,
        is_offline: true,
        group_ticket_id: ticketId,
        group_id: groupIdVal,
        group_name: groupName || 'Group',
        group_code: groupCode || 'PENDING',
        member_id: memberId,
        member_name: memberName || 'Member',
        member_phone: memberPhone || '',
        member_code: memberCode || 'PENDING',
        ticket_number: ticketNumber,
        installment_number: i,
        due_date: dueDate,
        due_amount: monthly,
        paid_amount: 0,
        status: dueDate < today ? 'overdue' : 'pending',
        is_paid: false,
      };
      if (q) {
        const hay = [item.member_name, item.member_phone, item.member_code, item.group_name, item.group_code, item.ticket_number]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      extraItems.push(item);
    }
  };

  for (const entry of entries) {
    if (entry.kind === 'group' && Array.isArray(entry.body?.assignments)) {
      const gid = `offline-group-${entry.uuid}`;
      if (deletedGroupIds.has(gid)) continue;
      const b = entry.body;
      const mList = entry.meta?.assigned_members || [];
      const duration = Math.max(1, Number(b.duration_months || 1));
      const monthly = Number(b.monthly_installment || 0);
      const startDate = b.start_date || today;
      for (const a of b.assignments) {
        const tNum = a.ticket_number || 'Pending';
        const ticketId = `offline-ticket-grp-${entry.uuid}-${tNum}`;
        if (deletedTicketIds.has(ticketId)) continue;
        const mOff = memberById.get(String(a.member_id || ''));
        const mInfo = mList.find((x) => String(x.id) === String(a.member_id));
        pushIfMatchingMonth({
          instId: (i) => `offline-inst-grp-${entry.uuid}-${tNum}-${i}`,
          ticketId,
          groupIdVal: gid,
          groupName: b.name || 'Offline Group',
          groupCode: 'PENDING',
          memberId: a.member_id,
          memberName: mOff?.name || mInfo?.name || 'Member',
          memberPhone: mOff?.phone || mInfo?.phone || '',
          memberCode: mOff?.member_code || mInfo?.member_code || 'PENDING',
          ticketNumber: tNum,
          duration,
          monthly,
          startDate,
        });
      }
    } else if (entry.kind === 'ticket_allocate') {
      const m = entry.meta || {};
      const ticketId = `offline-ticket-${entry.uuid}`;
      if (deletedTicketIds.has(ticketId) || deletedGroupIds.has(String(m.group_id || ''))) continue;
      const mOff = memberById.get(String(entry.body?.member_id || ''));
      pushIfMatchingMonth({
        instId: (i) => `offline-inst-${entry.uuid}-${i}`,
        ticketId,
        groupIdVal: m.group_id ?? null,
        groupName: m.group_name || `Group #${m.group_id || ''}`,
        groupCode: m.group_code || 'PENDING',
        memberId: entry.body?.member_id,
        memberName: mOff?.name || m.member_name || 'Member',
        memberPhone: mOff?.phone || m.member_phone || '',
        memberCode: mOff?.member_code || 'PENDING',
        ticketNumber: entry.body?.ticket_number || m.ticket_number || 'Pending',
        duration: Math.max(1, Number(m.duration_months || 1)),
        monthly: Number(m.monthly_installment || 0),
        startDate: m.start_date || today,
      });
    } else if (entry.kind === 'ticket_allocate_bulk' && Array.isArray(entry.body?.assignments)) {
      const m = entry.meta || {};
      if (deletedGroupIds.has(String(m.group_id || ''))) continue;
      const duration = Math.max(1, Number(m.duration_months || 1));
      const monthly = Number(m.monthly_installment || 0);
      const startDate = m.start_date || today;
      for (const a of entry.body.assignments) {
        const tNum = a.ticket_number || 'Pending';
        const ticketId = `offline-ticket-${entry.uuid}-${tNum}`;
        if (deletedTicketIds.has(ticketId)) continue;
        const mOff = memberById.get(String(a.member_id || ''));
        pushIfMatchingMonth({
          instId: (i) => `offline-inst-${entry.uuid}-${tNum}-${i}`,
          ticketId,
          groupIdVal: m.group_id ?? null,
          groupName: m.group_name || `Group #${m.group_id || ''}`,
          groupCode: m.group_code || 'PENDING',
          memberId: a.member_id,
          memberName: mOff?.name || 'Member',
          memberPhone: mOff?.phone || '',
          memberCode: mOff?.member_code || 'PENDING',
          ticketNumber: tNum,
          duration,
          monthly,
          startDate,
        });
      }
    }
  }

  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const combinedItems = page === 1 ? [...extraItems.reverse(), ...flatInput] : flatInput;
  const extraDueSum = round2(extraItems.reduce((s, i) => s + Number(i.due_amount || 0), 0));
  const baseSummary = summary
    ? {
      ...summary,
      total_due: round2(Number(summary.total_due || 0) + extraDueSum),
      balance: Math.max(0, round2(Number(summary.balance || 0) + extraDueSum)),
      total_count: Number(summary.total_count || 0) + extraItems.length,
    }
    : summary;

  const overlaid = applyOutboxToInstallments(combinedItems, baseSummary, entries);
  const todayStr = getLocalTodayStr();
  const filteredItems = overlaid.items.filter((inst) => {
    if (!status) return true;
    if (!inst.is_offline && !inst.has_pending_sync) return true;
    return matchesInstallmentStatusFilter(inst, status, todayStr);
  });

  const finalItems = grouped ? groupInstallmentRows(filteredItems) : filteredItems;
  const nextTotal = grouped
    ? Math.max(finalItems.length, Number(pagination?.total_records || 0))
    : Math.max(filteredItems.length, Number(pagination?.total_records || 0) + extraItems.length);
  return {
    items: finalItems,
    summary: overlaid.summary,
    pagination: pagination
      ? {
        ...pagination,
        total_records: nextTotal,
        total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
      }
      : pagination,
  };
}
