import { getOfflineIdMapSync } from './sync.js';

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function resolveAuctionId(rawId, idMap) {
  const s = String(rawId || '');
  if (!s) return '';
  if (idMap?.auctions && idMap.auctions[s] != null) {
    return String(idMap.auctions[s]);
  }
  return s;
}

// ---------------- CHIT GROUPS & TICKETS ----------------

function buildGroupOutboxState(entries) {
  const deletedIds = new Set();
  const updates = new Map();
  const statuses = new Map(); // groupId -> 'active' | 'cancelled'
  const createEntries = [];
  const extraTicketsByGroup = new Map();
  const deletedTicketIds = new Set();
  const replacedTickets = new Map(); // ticketId -> { member_id, member_name, member_phone, member_code }
  const groupsWithPayments = new Set();

  for (const entry of entries || []) {
    if (entry.kind === 'group') {
      createEntries.push(entry);
    } else if (entry.kind === 'group_update') {
      const gid = String(entry.meta?.group_id || '');
      if (gid) updates.set(gid, entry.body || {});
    } else if (entry.kind === 'group_cancel') {
      const gid = String(entry.meta?.group_id || '');
      if (gid) statuses.set(gid, 'cancelled');
    } else if (entry.kind === 'group_restore') {
      const gid = String(entry.meta?.group_id || '');
      if (gid) statuses.set(gid, 'active');
    } else if (entry.kind === 'group_delete') {
      const gid = String(entry.meta?.group_id || '');
      if (gid) deletedIds.add(gid);
    } else if (entry.kind === 'ticket_allocate') {
      const gid = String(entry.meta?.group_id || '');
      if (gid) extraTicketsByGroup.set(gid, (extraTicketsByGroup.get(gid) || 0) + 1);
    } else if (entry.kind === 'ticket_allocate_bulk' && Array.isArray(entry.body?.assignments)) {
      const gid = String(entry.meta?.group_id || '');
      if (gid) extraTicketsByGroup.set(gid, (extraTicketsByGroup.get(gid) || 0) + entry.body.assignments.length);
    } else if (entry.kind === 'ticket_delete') {
      const tid = String(entry.meta?.ticket_id || '');
      const gid = String(entry.meta?.group_id || '');
      if (tid) deletedTicketIds.add(tid);
      if (gid) extraTicketsByGroup.set(gid, (extraTicketsByGroup.get(gid) || 0) - 1);
    } else if (entry.kind === 'ticket_replace') {
      const tid = String(entry.meta?.ticket_id || '');
      if (tid) {
        replacedTickets.set(tid, {
          member_id: entry.body?.member_id ?? entry.body?.new_member_id,
          member_name: entry.meta?.new_member_name || 'Member',
          member_phone: entry.meta?.new_member_phone || '',
          member_code: entry.meta?.new_member_code || '',
        });
      }
    } else if (entry.kind === 'collection' || entry.kind === 'prize_disburse') {
      const gid = String(entry.meta?.group_id || '');
      if (gid) groupsWithPayments.add(gid);
    }
  }

  return {
    deletedIds,
    updates,
    statuses,
    createEntries,
    extraTicketsByGroup,
    deletedTicketIds,
    replacedTickets,
    groupsWithPayments,
  };
}

function buildProvisionalGroup(entry, state) {
  const id = `offline-group-${entry.uuid}`;
  const upd = state.updates.get(id) || {};
  const status = state.statuses.get(id) || 'active';
  const baseAllocated = Array.isArray(entry.body?.assignments) ? entry.body.assignments.length : 0;
  const allocated = Math.max(0, baseAllocated + (state.extraTicketsByGroup.get(id) || 0));
  return {
    id,
    is_offline: true,
    offline_uuid: entry.uuid,
    group_code: 'PENDING',
    name: upd.name ?? entry.body?.name ?? '',
    chit_value: Number(upd.chit_value ?? entry.body?.chit_value ?? 0),
    ticket_count: Number(upd.ticket_count ?? entry.body?.ticket_count ?? 0),
    duration_months: Number(upd.duration_months ?? entry.body?.duration_months ?? 0),
    monthly_installment: Number(upd.monthly_installment ?? entry.body?.monthly_installment ?? 0),
    winner_extra_monthly_amount: Number(upd.winner_extra_monthly_amount ?? entry.body?.winner_extra_monthly_amount ?? 0),
    start_date: upd.start_date ?? entry.body?.start_date ?? '',
    auction_day_of_month: upd.auction_day_of_month ?? entry.body?.auction_day_of_month ?? '',
    notes: upd.notes ?? entry.body?.notes ?? '',
    status,
    allocated_tickets: allocated,
    completed_auctions_count: 0,
    next_auction_number: 1,
    active_payments_count: 0,
    recorded_payments_count: state.groupsWithPayments.has(id) ? 1 : 0,
    is_chit_value_locked: state.groupsWithPayments.has(id),
    can_delete: true,
    has_pending_sync: true,
    created_at: entry.created_at,
  };
}

export function applyOutboxToGroup(group, entries) {
  if (!group) return null;
  const state = buildGroupOutboxState(entries);
  const id = String(group.id);
  if (state.deletedIds.has(id)) return null;
  const upd = state.updates.get(id);
  const status = state.statuses.get(id) || group.status;
  const deltaTickets = state.extraTicketsByGroup.get(id) || 0;
  const allocated = Math.max(0, Number(group.allocated_tickets || 0) + deltaTickets);
  const isChitValueLocked = Boolean(
    group.is_chit_value_locked ||
      Number(group.recorded_payments_count || 0) > 0 ||
      Number(group.active_payments_count || 0) > 0 ||
      state.groupsWithPayments.has(id)
  );
  return {
    ...group,
    ...(upd || {}),
    status,
    allocated_tickets: allocated,
    is_chit_value_locked: isChitValueLocked,
    has_pending_sync: Boolean(group.has_pending_sync || upd || state.statuses.has(id) || deltaTickets !== 0),
  };
}

export function getOfflineGroup(groupId, entries) {
  const state = buildGroupOutboxState(entries);
  if (state.deletedIds.has(String(groupId))) return null;
  const entry = state.createEntries.find((e) => `offline-group-${e.uuid}` === String(groupId));
  if (!entry) return null;
  return buildProvisionalGroup(entry, state);
}

export function applyOutboxToGroups(items, pagination, entries, search = '', statusFilter = '') {
  if (!entries || entries.length === 0) return { items, pagination };
  const state = buildGroupOutboxState(entries);
  const q = String(search || '').trim().toLowerCase();
  const matches = (g) => {
    if (statusFilter && g.status !== statusFilter) return false;
    if (q !== '') {
      const hay = [g.name, g.group_code].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  let removed = 0;
  const updatedBase = [];
  for (const raw of items || []) {
    const upd = applyOutboxToGroup(raw, entries);
    if (!upd || !matches(upd)) {
      removed++;
      continue;
    }
    updatedBase.push(upd);
  }

  const existingUuids = new Set(updatedBase.map((g) => g.client_uuid).filter(Boolean));
  const provisional = [];
  for (const entry of state.createEntries) {
    const prov = buildProvisionalGroup(entry, state);
    if (state.deletedIds.has(String(prov.id))) continue;
    if (entry.body?.client_uuid && existingUuids.has(entry.body.client_uuid)) continue;
    if (!matches(prov)) continue;
    provisional.push(prov);
  }

  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...provisional.reverse(), ...updatedBase] : updatedBase;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removed + provisional.length);

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

export function applyOutboxToGroupOptions(options, entries) {
  if (!entries || entries.length === 0) return options || [];
  const state = buildGroupOutboxState(entries);
  const result = [];
  const seenIds = new Set();
  for (const raw of options || []) {
    const upd = applyOutboxToGroup(raw, entries);
    if (!upd) continue;
    seenIds.add(String(upd.id));
    result.push(upd);
  }
  for (const entry of state.createEntries) {
    const prov = buildProvisionalGroup(entry, state);
    if (state.deletedIds.has(String(prov.id))) continue;
    if (seenIds.has(String(prov.id))) continue;
    result.unshift(prov);
  }
  return result;
}

export function applyOutboxToTransferHistory(items, groupId, ticketId, entries) {
  const base = Array.isArray(items) ? items : [];
  if (!entries || entries.length === 0) return base;
  const existingUuids = new Set(base.map((t) => t.client_uuid).filter(Boolean));
  const pending = [];
  for (const entry of entries) {
    if (entry.kind !== 'ticket_replace') continue;
    const m = entry.meta || {};
    if (String(m.group_id || '') !== String(groupId)) continue;
    if (ticketId && String(m.ticket_id || '') !== String(ticketId)) continue;
    if (entry.body?.client_uuid && existingUuids.has(entry.body.client_uuid)) continue;
    pending.push({
      id: `offline-transfer-${entry.uuid}`,
      is_offline: true,
      sync_status: entry.status === 'failed' ? 'Failed Sync' : 'Pending Sync',
      group_id: m.group_id,
      group_ticket_id: m.ticket_id,
      ticket_number: m.ticket_number,
      old_member_id: m.old_member_id,
      old_member_name: m.old_member_name || 'Old Member',
      old_member_code: m.old_member_code || '',
      new_member_id: m.new_member_id,
      new_member_name: m.new_member_name || 'New Member',
      new_member_code: m.new_member_code || '',
      effective_date: m.effective_date || entry.created_at?.slice(0, 10),
      transfer_outstanding_balance: m.transfer_outstanding_balance ? 1 : 0,
      outstanding_balance_amount: Number(m.outstanding_balance_amount || 0),
      paid_amount_at_transfer: Number(m.paid_amount_at_transfer || 0),
      is_winner_ticket: m.is_winner_ticket ? 1 : 0,
      has_prize_settlement: m.has_prize_settlement ? 1 : 0,
      winner_approval_confirmed: m.winner_approval_confirmed ? 1 : 0,
      reason: m.reason || '',
      transferred_by_name: 'Offline Queue',
      created_at: entry.created_at,
    });
  }
  return [...pending.reverse(), ...base];
}

export function applyTicketMutationsToList(items, pagination, groupId, entries) {
  if (!entries || entries.length === 0) return { items, pagination };
  const state = buildGroupOutboxState(entries);
  let removed = 0;
  const updated = [];
  for (const t of items || []) {
    const tid = String(t.id);
    if (state.deletedTicketIds.has(tid)) {
      removed++;
      continue;
    }
    const rep = state.replacedTickets.get(tid);
    if (rep) {
      updated.push({ ...t, ...rep, has_pending_sync: true });
    } else {
      updated.push(t);
    }
  }
  // Also include initial assignments from offline group creation
  const groupCreate = state.createEntries.find((e) => `offline-group-${e.uuid}` === String(groupId));
  const initialTickets = [];
  if (groupCreate && Array.isArray(groupCreate.body?.assignments)) {
    const mList = groupCreate.meta?.assigned_members || [];
    for (const a of groupCreate.body.assignments) {
      const mInfo = mList.find((x) => String(x.id) === String(a.member_id));
      const tid = `offline-ticket-grp-${groupCreate.uuid}-${a.ticket_number}`;
      if (state.deletedTicketIds.has(tid)) continue;
      initialTickets.push({
        id: tid,
        is_offline: true,
        offline_uuid: groupCreate.uuid,
        group_id: groupId,
        ticket_number: a.ticket_number,
        member_id: a.member_id,
        member_name: mInfo?.name || 'Member',
        member_phone: mInfo?.phone || '',
        member_code: mInfo?.member_code || 'PENDING',
        status: 'active',
        allocated_at: groupCreate.created_at?.slice(0, 10),
        can_delete: true,
        can_replace: false,
      });
    }
  }

  const nextItems = [...initialTickets, ...updated];
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removed + initialTickets.length);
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

// ---------------- AUCTIONS ----------------

function mergeInterestedMembers(baseList, addedList, removedSet) {
  const seen = new Set();
  const out = [];
  for (const item of [...(baseList || []), ...(addedList || [])]) {
    const tid = String(item?.group_ticket_id || '');
    if (!tid || removedSet.has(tid) || seen.has(tid)) continue;
    seen.add(tid);
    out.push(item);
  }
  return out.sort((a, b) => Number(a.ticket_number || 0) - Number(b.ticket_number || 0));
}

function buildAuctionOutboxState(entries, idMap = getOfflineIdMapSync()) {
  const deletedIds = new Set();
  const updates = new Map();
  const cancelledIds = new Set();
  const createEntries = [];
  const bidsByAuction = new Map();
  const deletedBidIds = new Set();
  const finalizedByAuction = new Map();
  const interestedAddsByAuction = new Map();
  const interestedRemovesByAuction = new Map();

  for (const entry of entries || []) {
    if (entry.kind === 'auction') {
      createEntries.push(entry);
    } else if (entry.kind === 'auction_update') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) updates.set(aid, entry.body || {});
    } else if (entry.kind === 'auction_cancel') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        cancelledIds.add(aid);
        finalizedByAuction.delete(aid);
      }
    } else if (entry.kind === 'auction_delete') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) deletedIds.add(aid);
    } else if (entry.kind === 'auction_bid') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        if (!bidsByAuction.has(aid)) bidsByAuction.set(aid, []);
        bidsByAuction.get(aid).push({
          id: `offline-bid-${entry.uuid}`,
          is_offline: true,
          offline_uuid: entry.uuid,
          auction_id: aid,
          group_ticket_id: entry.body?.group_ticket_id,
          ticket_number: entry.meta?.ticket_number || '',
          member_id: entry.meta?.member_id || null,
          member_name: entry.meta?.member_name || 'Member',
          member_phone: entry.meta?.member_phone || '',
          bid_amount: Number(entry.body?.bid_amount || 0),
          bid_time: entry.created_at,
          has_pending_sync: true,
        });
      }
    } else if (entry.kind === 'auction_bid_delete') {
      const bidId = String(entry.meta?.bid_id || '');
      if (bidId) deletedBidIds.add(bidId);
    } else if (entry.kind === 'auction_finalize') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        cancelledIds.delete(aid);
        finalizedByAuction.set(aid, {
          status: 'completed',
          group_id: entry.meta?.group_id ?? null,
          group_name: entry.meta?.group_name || '',
          group_code: entry.meta?.group_code || '',
          installment_number: entry.meta?.installment_number ?? null,
          auction_date: entry.meta?.auction_date ?? null,
          winning_bid_id: entry.body?.winning_bid_id ?? null,
          winning_ticket_id: entry.meta?.winning_ticket_id ?? entry.body?.winning_ticket_id ?? null,
          winning_ticket_number: entry.meta?.winning_ticket_number ?? null,
          winning_member_id: entry.meta?.winning_member_id ?? null,
          winning_member_name: entry.meta?.winning_member_name || 'Winner',
          winning_member_phone: entry.meta?.winning_member_phone || '',
          discount_amount: Number(entry.meta?.discount_amount || 0),
          prize_amount: Number(entry.meta?.prize_amount || 0),
          dividend_per_ticket: Number(entry.meta?.dividend_per_ticket || 0),
          prize_approved_at: entry.created_at,
          paid_amount: 0,
          remaining_balance: Number(entry.meta?.prize_amount || 0),
          workflow_status: 'approved_pending_disbursement',
          payment_status_label: 'Unpaid',
          prize_payments: [],
          finalized_at: entry.created_at,
          has_pending_sync: true,
        });
      }
    } else if (entry.kind === 'auction_interested_add') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        if (!interestedAddsByAuction.has(aid)) interestedAddsByAuction.set(aid, []);
        for (const it of entry.meta?.items || []) {
          interestedAddsByAuction.get(aid).push({ ...it, is_offline: true, has_pending_sync: true });
        }
      }
    } else if (entry.kind === 'auction_interested_remove') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      const tid = String(entry.meta?.group_ticket_id || '');
      if (aid && tid) {
        if (!interestedRemovesByAuction.has(aid)) interestedRemovesByAuction.set(aid, new Set());
        interestedRemovesByAuction.get(aid).add(tid);
      }
    }
  }

  return {
    deletedIds,
    updates,
    cancelledIds,
    createEntries,
    bidsByAuction,
    deletedBidIds,
    finalizedByAuction,
    interestedAddsByAuction,
    interestedRemovesByAuction,
  };
}

function buildProvisionalAuction(entry, state) {
  const id = `offline-auction-${entry.uuid}`;
  const upd = state.updates.get(id) || {};
  const fin = state.finalizedByAuction.get(id);
  const status = fin ? 'completed' : state.cancelledIds.has(id) ? 'cancelled' : 'scheduled';
  const bids = (state.bidsByAuction.get(id) || []).filter((b) => !state.deletedBidIds.has(String(b.id)));
  const highestBid = bids.reduce((max, b) => Math.max(max, Number(b.bid_amount || 0)), 0);

  return {
    id,
    is_offline: true,
    offline_uuid: entry.uuid,
    group_id: upd.group_id ?? entry.body?.group_id,
    group_name: entry.meta?.group_name || `Group #${entry.body?.group_id}`,
    group_code: entry.meta?.group_code || 'PENDING',
    chit_value: Number(entry.meta?.chit_value || 0),
    ticket_count: Number(entry.meta?.ticket_count || 0),
    group_start_date: entry.meta?.group_start_date || '',
    installment_number: Number(upd.installment_number ?? entry.body?.installment_number ?? 1),
    auction_sequence_number: Number(upd.installment_number ?? entry.body?.installment_number ?? 1),
    auction_date: upd.auction_date ?? entry.body?.auction_date ?? '',
    auction_time: upd.auction_time ?? entry.body?.auction_time ?? '',
    auction_type: upd.auction_type ?? entry.body?.auction_type ?? 'physical',
    min_starting_amount: upd.min_starting_amount ?? entry.body?.min_starting_amount ?? null,
    max_starting_amount: upd.max_starting_amount ?? entry.body?.max_starting_amount ?? null,
    expected_discount_amount: upd.expected_discount_amount ?? entry.body?.expected_discount_amount ?? null,
    notes: upd.notes ?? entry.body?.notes ?? '',
    status,
    highest_bid: highestBid > 0 ? highestBid : null,
    bids,
    interested_members: mergeInterestedMembers(
      entry.meta?.interested_members || [],
      state.interestedAddsByAuction.get(id) || [],
      state.interestedRemovesByAuction.get(id) || new Set()
    ),
    can_delete: true,
    has_pending_sync: true,
    created_at: entry.created_at,
    ...(fin || {}),
  };
}

export function applyOutboxToAuction(auction, entries) {
  if (!auction) return null;
  const idMap = getOfflineIdMapSync();
  const state = buildAuctionOutboxState(entries, idMap);
  const id = String(auction.id);
  if (state.deletedIds.has(id)) return null;
  const upd = state.updates.get(id);
  const fin = state.finalizedByAuction.get(id);
  const status = state.cancelledIds.has(id) ? 'cancelled' : fin ? 'completed' : auction.status;

  const extraDisbs = [];
  const reversedPaymentIds = new Set();
  for (const e of entries || []) {
    if (e.kind === 'prize_disburse' && resolveAuctionId(e.meta?.auction_id, idMap) === id) {
      extraDisbs.push({
        id: `offline-disb-${e.uuid}`,
        is_offline: true,
        client_uuid: e.body?.client_uuid || null,
        receipt_number: `PENDING-${String(e.uuid).slice(0, 8).toUpperCase()}`,
        amount: Number(e.body?.amount || 0),
        payment_mode: e.body?.payment_mode || 'bank_transfer',
        bank_account_id: e.body?.bank_account_id ?? null,
        bank_name: e.meta?.bank_name || null,
        bank_account_number: e.meta?.bank_account_number || null,
        payment_date: e.body?.payment_date || '',
        transaction_reference: e.body?.transaction_reference || '',
        cheque_number: e.body?.cheque_number || null,
        cheque_date: e.body?.cheque_date || null,
        cheque_bank: e.body?.cheque_bank || null,
        verification_notes: e.body?.verification_notes || '',
        status: 'pending_sync',
      });
    } else if (e.kind === 'payment_reverse') {
      reversedPaymentIds.add(String(e.meta?.payment_id || ''));
    }
  }

  const seenBidIds = new Set();
  const overlaidBids = [
    ...((auction.bids || []).filter((b) => !state.deletedBidIds.has(String(b.id)))),
    ...((state.bidsByAuction.get(id) || []).filter((b) => !state.deletedBidIds.has(String(b.id)))),
  ].filter((b) => {
    const key = String(b.id);
    if (seenBidIds.has(key)) return false;
    seenBidIds.add(key);
    return true;
  });

  const base = {
    ...auction,
    ...(upd || {}),
    ...(fin || {}),
    status,
    bids: overlaidBids,
    interested_members: mergeInterestedMembers(
      auction.interested_members || [],
      state.interestedAddsByAuction.get(id) || [],
      state.interestedRemovesByAuction.get(id) || new Set()
    ),
  };

  if (status === 'completed') {
    const basePayments = base.prize_payments || [];
    const existingPayments = basePayments.filter((p) => !reversedPaymentIds.has(String(p.id)));
    const existingClientUuids = new Set(existingPayments.map((p) => p.client_uuid).filter(Boolean));
    const filteredExtraDisbs = extraDisbs.filter(
      (d) => !reversedPaymentIds.has(String(d.id)) && (!d.client_uuid || !existingClientUuids.has(d.client_uuid))
    );
    const reversedSum = basePayments
      .filter((p) => reversedPaymentIds.has(String(p.id)))
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    const extraSum = filteredExtraDisbs.reduce((s, d) => s + Number(d.amount || 0), 0);
    const prizeAmt = Number(base.prize_amount || 0);
    const paid = Math.max(0, round2(Number(base.paid_amount || 0) - reversedSum + extraSum));
    const remaining = Math.max(0, round2(prizeAmt - paid));
    const wf = paid <= 0 ? 'approved_pending_disbursement' : remaining <= 0 ? 'disbursed' : 'partially_paid';
    const label = wf === 'disbursed' ? 'Fully Paid' : wf === 'partially_paid' ? 'Partially Paid' : 'Unpaid';
    base.paid_amount = paid;
    base.remaining_balance = remaining;
    base.workflow_status = wf;
    base.payment_status_label = label;
    base.prize_payments = [...existingPayments, ...filteredExtraDisbs];
  }

  return {
    ...base,
    has_pending_sync: Boolean(
      auction.has_pending_sync || upd || fin || state.cancelledIds.has(id) || extraDisbs.length > 0
    ),
  };
}

export function getOfflineAuction(auctionId, entries) {
  const state = buildAuctionOutboxState(entries);
  if (state.deletedIds.has(String(auctionId))) return null;
  const entry = state.createEntries.find((e) => `offline-auction-${e.uuid}` === String(auctionId));
  if (!entry) return null;
  return applyOutboxToAuction(buildProvisionalAuction(entry, state), entries);
}

export function applyOutboxToAuctions(items, pagination, entries, filters = {}, search = '') {
  if (!entries || entries.length === 0) return { items, pagination };
  const state = buildAuctionOutboxState(entries);
  const q = String(search || '').trim().toLowerCase();
  const matches = (a) => {
    if (filters.group_id && String(a.group_id || '') !== String(filters.group_id)) return false;
    if (filters.status && a.status !== filters.status) return false;
    if (filters.auction_type && a.auction_type !== filters.auction_type) return false;
    if (q !== '') {
      const hay = [a.group_name, a.group_code, a.winning_member_name, a.notes].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  let removed = 0;
  const updatedBase = [];
  for (const raw of items || []) {
    const upd = applyOutboxToAuction(raw, entries);
    if (!upd || !matches(upd)) {
      removed++;
      continue;
    }
    updatedBase.push(upd);
  }

  const provisional = [];
  for (const entry of state.createEntries) {
    const prov = buildProvisionalAuction(entry, state);
    if (state.deletedIds.has(String(prov.id))) continue;
    if (!matches(prov)) continue;
    provisional.push(prov);
  }

  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...provisional.reverse(), ...updatedBase] : updatedBase;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removed + provisional.length);

  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

export function applyOutboxToAuctionBids(items, pagination, auctionId, entries) {
  if (!entries || entries.length === 0) return { items, pagination };
  const state = buildAuctionOutboxState(entries);
  let removed = 0;
  const base = [];
  for (const b of items || []) {
    if (state.deletedBidIds.has(String(b.id))) {
      removed++;
      continue;
    }
    base.push(b);
  }
  const extra = (state.bidsByAuction.get(String(auctionId)) || []).filter(
    (b) => !state.deletedBidIds.has(String(b.id))
  );
  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...extra.reverse(), ...base] : base;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removed + extra.length);
  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

// ---------------- PRIZE PAYMENTS / DISBURSEMENTS ----------------

export function applyOutboxToPrizePayments(items, pagination, entries, filters = {}, search = '') {
  if (!entries || entries.length === 0) return { items, pagination };
  const idMap = getOfflineIdMapSync();
  const approvedSet = new Set();
  const revokedSet = new Set();
  const disbursementsByAuction = new Map();
  const reversedPaymentIds = new Set();

  for (const entry of entries) {
    if (entry.kind === 'prize_approve') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        approvedSet.add(aid);
        revokedSet.delete(aid);
      }
    } else if (entry.kind === 'prize_revoke') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        revokedSet.add(aid);
        approvedSet.delete(aid);
      }
    } else if (entry.kind === 'prize_disburse') {
      const aid = resolveAuctionId(entry.meta?.auction_id, idMap);
      if (aid) {
        if (!disbursementsByAuction.has(aid)) disbursementsByAuction.set(aid, []);
        disbursementsByAuction.get(aid).push({
          id: `offline-disb-${entry.uuid}`,
          is_offline: true,
          client_uuid: entry.body?.client_uuid || null,
          receipt_number: `PENDING-${String(entry.uuid).slice(0, 8).toUpperCase()}`,
          amount: Number(entry.body?.amount || 0),
          payment_mode: entry.body?.payment_mode || 'bank_transfer',
          bank_account_id: entry.body?.bank_account_id ?? null,
          bank_name: entry.meta?.bank_name || null,
          bank_account_number: entry.meta?.bank_account_number || null,
          payment_date: entry.body?.payment_date || '',
          transaction_reference: entry.body?.transaction_reference || '',
          cheque_number: entry.body?.cheque_number || null,
          cheque_date: entry.body?.cheque_date || null,
          cheque_bank: entry.body?.cheque_bank || null,
          verification_notes: entry.body?.verification_notes || '',
          status: 'pending_sync',
        });
      }
    } else if (entry.kind === 'payment_reverse') {
      reversedPaymentIds.add(String(entry.meta?.payment_id || ''));
    }
  }

  const auctionState = buildAuctionOutboxState(entries, idMap);
  const provisionalRows = [];
  for (const [aid, fin] of auctionState.finalizedByAuction.entries()) {
    const existsInBase = (items || []).some((r) => String(r.id) === aid);
    if (!existsInBase) {
      const offAuction = getOfflineAuction(aid, entries);
      const baseAuction = offAuction || { id: aid, group_id: null, group_name: 'Group', group_code: '' };
      provisionalRows.push({
        id: aid,
        is_offline: Boolean(offAuction) || String(aid).startsWith('offline-'),
        group_id: fin.group_id ?? baseAuction.group_id,
        group_name: fin.group_name || baseAuction.group_name,
        group_code: fin.group_code || baseAuction.group_code,
        installment_number: fin.installment_number ?? baseAuction.installment_number ?? 1,
        auction_date: fin.auction_date || baseAuction.auction_date || '',
        winning_member_id: fin.winning_member_id,
        winning_member_name: fin.winning_member_name,
        winning_member_phone: fin.winning_member_phone,
        winning_ticket_id: fin.winning_ticket_id,
        winning_ticket_number: fin.winning_ticket_number,
        computed_prize: fin.prize_amount,
        prize_amount: fin.prize_amount,
        paid_amount: 0,
        remaining_balance: fin.prize_amount,
        prize_approved_at: fin.finalized_at,
        workflow_status: 'approved_pending_disbursement',
        payment_status_label: 'Unpaid',
        finalized_at: fin.finalized_at,
        payments: [],
        disbursements: [],
      });
    }
  }

  const transformRow = (row) => {
    const aid = String(row.id);
    const basePayments = row.payments || row.disbursements || [];
    const existingDisbs = basePayments.filter((d) => !reversedPaymentIds.has(String(d.id)));
    const existingClientUuids = new Set(existingDisbs.map((d) => d.client_uuid).filter(Boolean));
    const extraDisbs = (disbursementsByAuction.get(aid) || []).filter(
      (d) => !reversedPaymentIds.has(String(d.id)) && (!d.client_uuid || !existingClientUuids.has(d.client_uuid))
    );
    const reversedExistingSum = basePayments
      .filter((d) => reversedPaymentIds.has(String(d.id)))
      .reduce((s, d) => s + Number(d.amount || 0), 0);
    const extraSum = extraDisbs.reduce((s, d) => s + Number(d.amount || 0), 0);
    const computedPrize = Number(row.computed_prize ?? row.prize_amount ?? 0);
    const paid = Math.max(0, round2(Number(row.paid_amount || 0) - reversedExistingSum + extraSum));
    const remaining = Math.max(0, round2(computedPrize - paid));
    let wf;
    if (paid > 0 && remaining <= 0) {
      wf = 'disbursed';
    } else if (paid > 0 && remaining > 0) {
      wf = 'partially_paid';
    } else {
      wf = 'approved_pending_disbursement';
    }
    const paymentStatusLabel = wf === 'disbursed' ? 'Fully Paid' : wf === 'partially_paid' ? 'Partially Paid' : 'Unpaid';
    const changed = approvedSet.has(aid) || revokedSet.has(aid) || extraDisbs.length > 0 || reversedExistingSum > 0;
    return {
      ...row,
      workflow_status: wf,
      payment_status_label: paymentStatusLabel,
      paid_amount: paid,
      remaining_balance: remaining,
      payments: [...existingDisbs, ...extraDisbs],
      disbursements: [...extraDisbs, ...existingDisbs],
      has_pending_sync: Boolean(row.has_pending_sync || changed),
    };
  };

  const q = String(search || '').trim().toLowerCase();
  const matches = (r) => {
    if (filters.workflow_status && r.workflow_status !== filters.workflow_status) return false;
    if (filters.group_id && String(r.group_id || '') !== String(filters.group_id)) return false;
    if (filters.from_date || filters.to_date) {
      const payList = r.payments || r.disbursements || [];
      const hasMatch = payList.some((p) => {
        if (p.status === 'cancelled') return false;
        const pd = p.payment_date || '';
        if (filters.from_date && pd < filters.from_date) return false;
        if (filters.to_date && pd > filters.to_date) return false;
        return true;
      });
      if (!hasMatch) return false;
    }
    if (q !== '') {
      const hay = [r.group_name, r.group_code, r.winning_member_name, r.winning_member_phone, r.receipt_number]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const allUpdated = [...provisionalRows, ...(items || [])].map(transformRow).filter(matches);
  const limit = Number(pagination?.limit || 10);
  const nextTotal = Math.max(allUpdated.length, Number(pagination?.total_records || 0) + provisionalRows.length);
  return {
    items: allUpdated,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

// ---------------- SETTINGS, STAFF, WHATSAPP ----------------

export function applyOutboxToSettings(settings, entries) {
  if (!settings || !entries || entries.length === 0) return settings;
  let next = { ...settings };
  for (const e of entries) {
    if (e.kind === 'settings_update' && e.body) {
      next = { ...next, ...e.body, has_pending_sync: true };
    }
  }
  return next;
}

export function applyOutboxToUsers(items, pagination, entries, filters = {}, search = '') {
  if (!entries || entries.length === 0) return { items, pagination };
  const deleted = new Set();
  const updates = new Map();
  const statuses = new Map();
  const creates = [];

  for (const e of entries) {
    if (e.kind === 'user') creates.push(e);
    else if (e.kind === 'user_update') updates.set(String(e.meta?.user_id || ''), e.body || {});
    else if (e.kind === 'user_activate') statuses.set(String(e.meta?.user_id || ''), 1);
    else if (e.kind === 'user_deactivate') statuses.set(String(e.meta?.user_id || ''), 0);
    else if (e.kind === 'user_delete') deleted.add(String(e.meta?.user_id || ''));
  }

  const q = String(search || '').trim().toLowerCase();
  const matches = (u) => {
    if (filters.role && u.role !== filters.role) return false;
    const active = Boolean(Number(u.is_active ?? 1));
    if (filters.status === 'active' && !active) return false;
    if (filters.status === 'inactive' && active) return false;
    if (q !== '') {
      const hay = [u.name, u.username, u.email, u.phone].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  let removed = 0;
  const updated = [];
  for (const u of items || []) {
    const uid = String(u.id);
    if (deleted.has(uid)) {
      removed++;
      continue;
    }
    const upd = updates.get(uid);
    const hasSt = statuses.has(uid);
    const nextU = {
      ...u,
      ...(upd || {}),
      is_active: hasSt ? statuses.get(uid) : u.is_active,
      has_pending_sync: Boolean(u.has_pending_sync || upd || hasSt),
    };
    if (!matches(nextU)) {
      removed++;
      continue;
    }
    updated.push(nextU);
  }

  const provisional = creates
    .map((e) => {
      const uid = `offline-user-${e.uuid}`;
      if (deleted.has(uid)) return null;
      const upd = updates.get(uid) || {};
      const st = statuses.has(uid) ? statuses.get(uid) : 1;
      return {
        id: uid,
        is_offline: true,
        name: upd.name ?? e.body?.name ?? '',
        username: e.body?.username ?? '',
        role: upd.role ?? e.body?.role ?? 'staff',
        is_active: st,
        has_pending_sync: true,
      };
    })
    .filter((u) => u && matches(u));

  const page = Number(pagination?.page || 1);
  const limit = Number(pagination?.limit || 10);
  const nextItems = page === 1 ? [...provisional.reverse(), ...updated] : updated;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removed + provisional.length);
  return {
    items: nextItems,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}

export function applyOutboxToTemplates(templates, entries) {
  if (!templates || !entries || entries.length === 0) return templates;
  const map = new Map();
  for (const e of entries) {
    if (e.kind === 'template_update' || e.kind === 'template_reset') {
      map.set(e.meta?.key, e);
    }
  }
  return templates.map((tpl) => {
    const e = map.get(tpl.key);
    if (!e) return tpl;
    if (e.kind === 'template_update') {
      return { ...tpl, label: e.body?.label ?? tpl.label, text: e.body?.text ?? tpl.text, is_customized: true, has_pending_sync: true };
    }
    return { ...tpl, is_customized: false, has_pending_sync: true };
  });
}

export function applyOutboxToMessageLogs(items, pagination, entries) {
  if (!entries || entries.length === 0) return { items, pagination };
  const deleted = new Set();
  for (const e of entries) {
    if (e.kind === 'message_log_delete') deleted.add(String(e.meta?.log_id || ''));
  }
  if (deleted.size === 0) return { items, pagination };
  const filtered = (items || []).filter((r) => !deleted.has(String(r.id)));
  const removed = (items || []).length - filtered.length;
  const nextTotal = Math.max(0, Number(pagination?.total_records || 0) - removed);
  const limit = Number(pagination?.limit || 10);
  return {
    items: filtered,
    pagination: {
      ...pagination,
      total_records: nextTotal,
      total_pages: nextTotal === 0 ? 0 : Math.max(1, Math.ceil(nextTotal / limit)),
    },
  };
}
