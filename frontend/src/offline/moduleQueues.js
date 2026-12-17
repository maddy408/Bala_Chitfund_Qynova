import { outboxAdd, outboxAll, outboxRemove } from './db.js';

function makeUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function isOffline(id) {
  return typeof id === 'string' && id.startsWith('offline-');
}

function makeEntry(fields) {
  return {
    uuid: makeUuid(),
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
    ...fields,
  };
}

// ---------------- CHIT GROUPS & TICKETS ----------------

export async function queueGroup(body, meta = null, notifyFn = null) {
  const entry = makeEntry({
    kind: 'group',
    method: 'POST',
    endpoint: '/groups',
    body: { ...body, client_uuid: body.client_uuid || makeUuid() },
    meta: { ...(meta || {}), name: body.name },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

export async function saveGroupOfflineEdit(group, body, notifyFn = null) {
  const groupId = group.id;
  const all = await outboxAll();

  const hasOfflinePayments = all.some(
    (e) =>
      (e.kind === 'collection' || e.kind === 'prize_disburse') &&
      e.status !== 'failed' &&
      String(e.meta?.group_id || '') === String(groupId)
  );
  const isLocked =
    Boolean(group.is_chit_value_locked) ||
    Number(group.recorded_payments_count || 0) > 0 ||
    Number(group.active_payments_count || 0) > 0 ||
    hasOfflinePayments;

  if (
    isLocked &&
    body.chit_value !== undefined &&
    Math.round(Number(body.chit_value) * 100) !== Math.round(Number(group.chit_value) * 100)
  ) {
    throw new Error('Chit value is locked and cannot be edited once a payment has been recorded for this group.');
  }

  if (isOffline(groupId)) {
    const createUuid = String(groupId).replace(/^offline-group-/, '');
    const createEntry = all.find((e) => e.uuid === createUuid && e.kind === 'group');
    if (createEntry && createEntry.status !== 'failed') {
      const updated = {
        ...createEntry,
        body: { ...createEntry.body, ...body, client_uuid: createEntry.body.client_uuid },
        meta: { ...(createEntry.meta || {}), name: body.name },
      };
      await outboxAdd(updated);
      if (notifyFn) await notifyFn();
      return { ...group, ...body, is_offline: true, has_pending_sync: true };
    }
  }

  const existing = all.find(
    (e) => e.kind === 'group_update' && e.status !== 'failed' && String(e.meta?.group_id || '') === String(groupId)
  );
  if (existing) {
    await outboxAdd({
      ...existing,
      body: { ...existing.body, ...body },
      meta: { ...(existing.meta || {}), group_id: groupId, name: body.name },
    });
  } else {
    await outboxAdd(
      makeEntry({
        kind: 'group_update',
        method: 'PUT',
        endpoint: `/groups/${groupId}`,
        body: { ...body },
        meta: { group_id: groupId, name: body.name, group_code: group.group_code || '' },
      })
    );
  }
  if (notifyFn) await notifyFn();
  return { ...group, ...body, has_pending_sync: true };
}

export async function queueGroupStatusChange(group, action, reason = '', notifyFn = null) {
  const groupId = group.id;
  const targetKind = action === 'cancel' ? 'group_cancel' : 'group_restore';
  const oppositeKind = action === 'cancel' ? 'group_restore' : 'group_cancel';
  const all = await outboxAll();

  const opposite = all.find(
    (e) => e.kind === oppositeKind && e.status !== 'failed' && String(e.meta?.group_id || '') === String(groupId)
  );
  if (opposite) {
    await outboxRemove(opposite.uuid);
    if (notifyFn) await notifyFn();
    return { ...group, status: action === 'cancel' ? 'cancelled' : 'active' };
  }

  const same = all.find(
    (e) => e.kind === targetKind && e.status !== 'failed' && String(e.meta?.group_id || '') === String(groupId)
  );
  if (!same) {
    await outboxAdd(
      makeEntry({
        kind: targetKind,
        method: 'POST',
        endpoint: `/groups/${groupId}/${action}`,
        body: { reason },
        meta: { group_id: groupId, name: group.name, group_code: group.group_code || '' },
      })
    );
  }
  if (notifyFn) await notifyFn();
  return { ...group, status: action === 'cancel' ? 'cancelled' : 'active', has_pending_sync: true };
}

export async function queueGroupDelete(group, reason = '', notifyFn = null) {
  const groupId = group.id;
  const all = await outboxAll();

  if (isOffline(groupId)) {
    const createUuid = String(groupId).replace(/^offline-group-/, '');
    for (const e of all) {
      const isCreate = e.uuid === createUuid;
      const targetsGroup =
        String(e.meta?.group_id || '') === String(groupId) ||
        String(e.body?.group_id || '') === String(groupId);
      if (isCreate || targetsGroup) {
        await outboxRemove(e.uuid);
      }
    }
    if (notifyFn) await notifyFn();
    return { deletedLocally: true };
  }

  for (const e of all) {
    if (
      e.status !== 'failed' &&
      ['group_update', 'group_cancel', 'group_restore'].includes(e.kind) &&
      String(e.meta?.group_id || '') === String(groupId)
    ) {
      await outboxRemove(e.uuid);
    }
  }
  await outboxAdd(
    makeEntry({
      kind: 'group_delete',
      method: 'DELETE',
      endpoint: `/groups/${groupId}`,
      body: { reason },
      meta: { group_id: groupId, name: group.name, group_code: group.group_code || '' },
    })
  );
  if (notifyFn) await notifyFn();
  return { deletedLocally: false, queued: true };
}

export async function queueTicketDelete(groupId, ticket, reason = '', notifyFn = null) {
  const tid = String(ticket.id);
  const all = await outboxAll();

  if (isOffline(tid)) {
    if (tid.startsWith('offline-ticket-grp-')) {
      const createEntry = all.find((e) => e.uuid === ticket.offline_uuid && e.kind === 'group');
      if (createEntry && Array.isArray(createEntry.body?.assignments)) {
        const nextAssignments = createEntry.body.assignments.filter(
          (a) => Number(a.ticket_number) !== Number(ticket.ticket_number)
        );
        await outboxAdd({ ...createEntry, body: { ...createEntry.body, assignments: nextAssignments } });
      }
    } else {
      const allocEntry = all.find((e) => e.uuid === ticket.offline_uuid);
      if (allocEntry) {
        if (allocEntry.kind === 'ticket_allocate') {
          await outboxRemove(allocEntry.uuid);
        } else if (allocEntry.kind === 'ticket_allocate_bulk' && Array.isArray(allocEntry.body?.assignments)) {
          const next = allocEntry.body.assignments.filter(
            (a) => Number(a.ticket_number) !== Number(ticket.ticket_number)
          );
          if (next.length === 0) await outboxRemove(allocEntry.uuid);
          else await outboxAdd({ ...allocEntry, body: { ...allocEntry.body, assignments: next } });
        }
      }
    }
    if (notifyFn) await notifyFn();
    return { deletedLocally: true };
  }

  await outboxAdd(
    makeEntry({
      kind: 'ticket_delete',
      method: 'DELETE',
      endpoint: `/groups/${groupId}/tickets/${tid}`,
      body: { reason },
      meta: { group_id: groupId, ticket_id: tid, ticket_number: ticket.ticket_number },
    })
  );
  if (notifyFn) await notifyFn();
  return { deletedLocally: false, queued: true };
}

export async function queueTicketReplace(groupId, ticket, newMember, optionsOrReason = '', notifyFn = null) {
  const opts = typeof optionsOrReason === 'string' ? { reason: optionsOrReason } : (optionsOrReason || {});
  const effectiveDate = opts.effective_date || new Date().toISOString().slice(0, 10);
  const transferOutstanding = Boolean(opts.transfer_outstanding_balance);
  const approveWinner = Boolean(opts.approve_winner_transfer);
  const reason = (opts.reason || '').trim();
  const clientUuid = opts.client_uuid || makeUuid();

  const entry = makeEntry({
    kind: 'ticket_replace',
    method: 'POST',
    endpoint: `/groups/${groupId}/tickets/${ticket.id}/replace`,
    body: {
      member_id: newMember.id,
      effective_date: effectiveDate,
      transfer_outstanding_balance: transferOutstanding,
      approve_winner_transfer: approveWinner,
      reason,
      client_uuid: clientUuid,
    },
    meta: {
      group_id: groupId,
      ticket_id: ticket.id,
      ticket_number: ticket.ticket_number,
      old_member_id: ticket.member_id ?? null,
      old_member_name: ticket.member_name || '',
      old_member_code: ticket.member_code || '',
      old_member_phone: ticket.member_phone || '',
      new_member_id: newMember.id,
      new_member_name: newMember.name,
      new_member_phone: newMember.phone || '',
      new_member_code: newMember.member_code || '',
      effective_date: effectiveDate,
      transfer_outstanding_balance: transferOutstanding,
      outstanding_balance_amount: Number(opts.outstanding_balance_amount || 0),
      paid_amount_at_transfer: Number(opts.paid_amount_at_transfer || 0),
      is_winner_ticket: Boolean(opts.is_winner_ticket),
      has_prize_settlement: Boolean(opts.has_prize_settlement),
      winner_approval_confirmed: approveWinner,
      reason,
    },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

// ---------------- AUCTIONS ----------------

export async function queueAuction(body, meta = null, notifyFn = null) {
  const entry = makeEntry({
    kind: 'auction',
    method: 'POST',
    endpoint: '/auctions',
    body: { ...body },
    meta: { ...(meta || {}), group_id: body.group_id },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

export async function saveAuctionOfflineEdit(auction, body, notifyFn = null) {
  const aid = auction.id;
  const all = await outboxAll();

  if (isOffline(aid)) {
    const createUuid = String(aid).replace(/^offline-auction-/, '');
    const createEntry = all.find((e) => e.uuid === createUuid && e.kind === 'auction');
    if (createEntry && createEntry.status !== 'failed') {
      await outboxAdd({ ...createEntry, body: { ...createEntry.body, ...body } });
      if (notifyFn) await notifyFn();
      return { ...auction, ...body, is_offline: true, has_pending_sync: true };
    }
  }

  const existing = all.find(
    (e) => e.kind === 'auction_update' && e.status !== 'failed' && String(e.meta?.auction_id || '') === String(aid)
  );
  if (existing) {
    await outboxAdd({ ...existing, body: { ...existing.body, ...body } });
  } else {
    await outboxAdd(
      makeEntry({
        kind: 'auction_update',
        method: 'PUT',
        endpoint: `/auctions/${aid}`,
        body: { ...body },
        meta: {
        auction_id: aid,
        group_id: auction.group_id,
        installment_number: auction.installment_number ?? null,
        monthly_installment: auction.monthly_installment ?? null,
        previous_status: auction.status ?? null,
        winning_ticket_id: auction.winning_ticket_id ?? null,
        winner_extra_monthly_amount: auction.winner_extra_monthly_amount ?? 0,
      },
      })
    );
  }
  if (notifyFn) await notifyFn();
  return { ...auction, ...body, has_pending_sync: true };
}

export async function queueAuctionCancel(auction, reason = '', notifyFn = null) {
  const aid = auction.id;
  await outboxAdd(
    makeEntry({
      kind: 'auction_cancel',
      method: 'POST',
      endpoint: `/auctions/${aid}/cancel`,
      body: { reason },
      meta: {
        auction_id: aid,
        group_id: auction.group_id,
        installment_number: auction.installment_number ?? null,
        monthly_installment: auction.monthly_installment ?? null,
        previous_status: auction.status ?? null,
        winning_ticket_id: auction.winning_ticket_id ?? null,
        winner_extra_monthly_amount: auction.winner_extra_monthly_amount ?? 0,
      },
    })
  );
  if (notifyFn) await notifyFn();
}

export async function queueAuctionDelete(auction, reason = '', notifyFn = null) {
  const aid = auction.id;
  const all = await outboxAll();

  if (isOffline(aid)) {
    const createUuid = String(aid).replace(/^offline-auction-/, '');
    for (const e of all) {
      if (e.uuid === createUuid || String(e.meta?.auction_id || '') === String(aid)) {
        await outboxRemove(e.uuid);
      }
    }
    if (notifyFn) await notifyFn();
    return { deletedLocally: true };
  }

  for (const e of all) {
    if (
      e.status !== 'failed' &&
      ['auction_update', 'auction_cancel'].includes(e.kind) &&
      String(e.meta?.auction_id || '') === String(aid)
    ) {
      await outboxRemove(e.uuid);
    }
  }
  await outboxAdd(
    makeEntry({
      kind: 'auction_delete',
      method: 'DELETE',
      endpoint: `/auctions/${aid}`,
      body: { reason },
      meta: {
        auction_id: aid,
        group_id: auction.group_id,
        installment_number: auction.installment_number ?? null,
        monthly_installment: auction.monthly_installment ?? null,
        previous_status: auction.status ?? null,
        winning_ticket_id: auction.winning_ticket_id ?? null,
        winner_extra_monthly_amount: auction.winner_extra_monthly_amount ?? 0,
      },
    })
  );
  if (notifyFn) await notifyFn();
  return { deletedLocally: false, queued: true };
}

export async function queueAuctionBid(auctionId, body, meta = null, notifyFn = null) {
  const entry = makeEntry({
    kind: 'auction_bid',
    method: 'POST',
    endpoint: `/auctions/${auctionId}/bids`,
    body: { ...body, client_uuid: body.client_uuid || makeUuid() },
    meta: { ...(meta || {}), auction_id: auctionId },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

export async function queueAuctionBidDelete(auctionId, bid, reason = '', notifyFn = null) {
  const bidId = String(bid.id);
  if (isOffline(bidId)) {
    const createUuid = bidId.replace(/^offline-bid-/, '');
    await outboxRemove(createUuid);
    if (notifyFn) await notifyFn();
    return { deletedLocally: true };
  }
  await outboxAdd(
    makeEntry({
      kind: 'auction_bid_delete',
      method: 'DELETE',
      endpoint: `/auctions/${auctionId}/bids/${bidId}`,
      body: { reason },
      meta: { auction_id: auctionId, bid_id: bidId },
    })
  );
  if (notifyFn) await notifyFn();
  return { deletedLocally: false, queued: true };
}

export async function queueAuctionFinalize(auctionId, target, meta = null, notifyFn = null) {
  const body =
    target && typeof target === 'object'
      ? {
          ...(target.winning_bid_id ? { winning_bid_id: target.winning_bid_id } : {}),
          ...(target.winning_ticket_id ? { winning_ticket_id: target.winning_ticket_id } : {}),
          ...(target.discount_amount !== undefined && target.discount_amount !== null && target.discount_amount !== ''
            ? { discount_amount: Number(target.discount_amount) }
            : {}),
        }
      : { winning_bid_id: target };

  const entry = makeEntry({
    kind: 'auction_finalize',
    method: 'POST',
    endpoint: `/auctions/${auctionId}/finalize`,
    body,
    meta: { ...(meta || {}), auction_id: auctionId },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

export async function queueAuctionInterestedAdd(auctionId, ticketIds, metaItems = [], notifyFn = null) {
  const entry = makeEntry({
    kind: 'auction_interested_add',
    method: 'POST',
    endpoint: `/auctions/${auctionId}/interested-members`,
    body: { group_ticket_ids: ticketIds },
    meta: { auction_id: auctionId, items: metaItems },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

export async function queueAuctionInterestedRemove(auctionId, ticketId, notifyFn = null) {
  const aid = String(auctionId);
  const tid = String(ticketId);
  const all = await outboxAll();
  for (const e of all) {
    if (e.kind === 'auction_interested_add' && String(e.meta?.auction_id || '') === aid && e.status !== 'failed') {
      const ids = Array.isArray(e.body?.group_ticket_ids) ? e.body.group_ticket_ids : [];
      if (ids.some((x) => String(x) === tid)) {
        const nextIds = ids.filter((x) => String(x) !== tid);
        const nextMeta = (e.meta?.items || []).filter((it) => String(it.group_ticket_id) !== tid);
        if (nextIds.length === 0) {
          await outboxRemove(e.uuid);
        } else {
          await outboxAdd({
            ...e,
            body: { ...e.body, group_ticket_ids: nextIds },
            meta: { ...e.meta, items: nextMeta },
          });
        }
        if (notifyFn) await notifyFn();
        return { removedLocally: true };
      }
    }
  }
  await outboxAdd(
    makeEntry({
      kind: 'auction_interested_remove',
      method: 'DELETE',
      endpoint: `/auctions/${auctionId}/interested-members/${ticketId}`,
      body: null,
      meta: { auction_id: auctionId, group_ticket_id: ticketId },
    })
  );
  if (notifyFn) await notifyFn();
  return { removedLocally: false, queued: true };
}

// ---------------- PAYMENT EDITS / REVERSALS ----------------

export async function savePaymentOfflineEdit(payment, body, notifyFn = null) {
  const pid = payment.id;
  const all = await outboxAll();

  if (isOffline(pid)) {
    const createUuid = String(pid).replace(/^offline-/, '');
    const createEntry = all.find((e) => e.uuid === createUuid);
    if (createEntry && createEntry.status !== 'failed') {
      await outboxAdd({
        ...createEntry,
        body: {
          ...createEntry.body,
          payment_mode: body.payment_mode,
          bank_account_id: body.bank_account_id ?? null,
          payment_date: body.payment_date,
          transaction_reference: body.transaction_reference || '',
          cheque_number: body.cheque_number || null,
          cheque_date: body.cheque_date || null,
          cheque_bank: body.cheque_bank || null,
        },
      });
      if (notifyFn) await notifyFn();
      return { ...payment, ...body, has_pending_sync: true };
    }
  }

  const existing = all.find(
    (e) => e.kind === 'payment_update' && e.status !== 'failed' && String(e.meta?.payment_id || '') === String(pid)
  );
  if (existing) {
    await outboxAdd({ ...existing, body: { ...existing.body, ...body } });
  } else {
    await outboxAdd(
      makeEntry({
        kind: 'payment_update',
        method: 'PUT',
        endpoint: `/payments/${pid}`,
        body: { ...body },
        meta: { payment_id: pid, receipt_number: payment.receipt_number || '' },
      })
    );
  }
  if (notifyFn) await notifyFn();
  return { ...payment, ...body, has_pending_sync: true };
}

export async function queuePaymentReverse(payment, reason = '', notifyFn = null) {
  const pid = String(payment.id);
  if (isOffline(pid)) {
    const createUuid = pid.replace(/^offline-(?:disb-)?/, '');
    await outboxRemove(createUuid);
    if (notifyFn) await notifyFn();
    return { deletedLocally: true };
  }
  await outboxAdd(
    makeEntry({
      kind: 'payment_reverse',
      method: 'POST',
      endpoint: `/payments/${pid}/reverse`,
      body: { reason },
      meta: {
        payment_id: pid,
        receipt_number: payment.receipt_number || '',
        amount: payment.amount,
        installment_id: payment.installment_id ?? null,
        payment_type: payment.payment_type || 'collection',
      },
    })
  );
  if (notifyFn) await notifyFn();
  return { deletedLocally: false, queued: true };
}

// ---------------- PRIZE PAYMENTS / DISBURSEMENTS ----------------

export async function queuePrizeApprove(auctionId, meta = null, notifyFn = null) {
  const all = await outboxAll();
  const opp = all.find(
    (e) => e.kind === 'prize_revoke' && e.status !== 'failed' && String(e.meta?.auction_id || '') === String(auctionId)
  );
  if (opp) {
    await outboxRemove(opp.uuid);
    if (notifyFn) await notifyFn();
    return;
  }
  await outboxAdd(
    makeEntry({
      kind: 'prize_approve',
      method: 'POST',
      endpoint: `/prize-payments/${auctionId}/approve`,
      body: {},
      meta: { ...(meta || {}), auction_id: auctionId },
    })
  );
  if (notifyFn) await notifyFn();
}

export async function queuePrizeRevokeApproval(auctionId, reason = '', meta = null, notifyFn = null) {
  const all = await outboxAll();
  const opp = all.find(
    (e) => e.kind === 'prize_approve' && e.status !== 'failed' && String(e.meta?.auction_id || '') === String(auctionId)
  );
  if (opp) {
    await outboxRemove(opp.uuid);
    if (notifyFn) await notifyFn();
    return;
  }
  await outboxAdd(
    makeEntry({
      kind: 'prize_revoke',
      method: 'POST',
      endpoint: `/prize-payments/${auctionId}/revoke-approval`,
      body: { reason },
      meta: { ...(meta || {}), auction_id: auctionId },
    })
  );
  if (notifyFn) await notifyFn();
}

export async function queuePrizeDisburse(auctionId, body, meta = null, notifyFn = null) {
  const entry = makeEntry({
    kind: 'prize_disburse',
    method: 'POST',
    endpoint: `/prize-payments/${auctionId}/disburse`,
    body: { ...body, client_uuid: body.client_uuid || makeUuid() },
    meta: { ...(meta || {}), auction_id: auctionId },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

// ---------------- SETTINGS, STAFF, WHATSAPP ----------------

export async function queueSettingsUpdate(payload, notifyFn = null) {
  const all = await outboxAll();
  const existing = all.find((e) => e.kind === 'settings_update' && e.status !== 'failed');
  if (existing) {
    await outboxAdd({ ...existing, body: { ...existing.body, ...payload } });
  } else {
    await outboxAdd(
      makeEntry({
        kind: 'settings_update',
        method: 'PUT',
        endpoint: '/settings',
        body: { ...payload },
        meta: { label: 'Company Settings' },
      })
    );
  }
  if (notifyFn) await notifyFn();
}

export async function queueStaffCreate(body, notifyFn = null) {
  const entry = makeEntry({
    kind: 'user',
    method: 'POST',
    endpoint: '/users',
    body: { ...body },
    meta: { name: body.name, username: body.username },
  });
  await outboxAdd(entry);
  if (notifyFn) await notifyFn();
  return entry;
}

export async function saveStaffOfflineEdit(staff, body, notifyFn = null) {
  const uid = staff.id;
  const all = await outboxAll();
  if (isOffline(uid)) {
    const createUuid = String(uid).replace(/^offline-user-/, '');
    const createEntry = all.find((e) => e.uuid === createUuid && e.kind === 'user');
    if (createEntry && createEntry.status !== 'failed') {
      await outboxAdd({ ...createEntry, body: { ...createEntry.body, ...body } });
      if (notifyFn) await notifyFn();
      return { ...staff, ...body, has_pending_sync: true };
    }
  }
  const existing = all.find(
    (e) => e.kind === 'user_update' && e.status !== 'failed' && String(e.meta?.user_id || '') === String(uid)
  );
  if (existing) {
    await outboxAdd({ ...existing, body: { ...existing.body, ...body } });
  } else {
    await outboxAdd(
      makeEntry({
        kind: 'user_update',
        method: 'PUT',
        endpoint: `/users/${uid}`,
        body: { ...body },
        meta: { user_id: uid, name: body.name || staff.name },
      })
    );
  }
  if (notifyFn) await notifyFn();
  return { ...staff, ...body, has_pending_sync: true };
}

export async function queueStaffStatusChange(staff, active, reason = '', notifyFn = null) {
  const uid = staff.id;
  const targetKind = active ? 'user_activate' : 'user_deactivate';
  const oppositeKind = active ? 'user_deactivate' : 'user_activate';
  const all = await outboxAll();

  const opp = all.find(
    (e) => e.kind === oppositeKind && e.status !== 'failed' && String(e.meta?.user_id || '') === String(uid)
  );
  if (opp) {
    await outboxRemove(opp.uuid);
    if (notifyFn) await notifyFn();
    return;
  }
  const same = all.find(
    (e) => e.kind === targetKind && e.status !== 'failed' && String(e.meta?.user_id || '') === String(uid)
  );
  if (!same) {
    await outboxAdd(
      makeEntry({
        kind: targetKind,
        method: 'POST',
        endpoint: `/users/${uid}/${active ? 'activate' : 'deactivate'}`,
        body: { reason },
        meta: { user_id: uid, name: staff.name },
      })
    );
  }
  if (notifyFn) await notifyFn();
}

export async function queueStaffDelete(staff, reason = '', notifyFn = null) {
  const uid = staff.id;
  const all = await outboxAll();
  if (isOffline(uid)) {
    const createUuid = String(uid).replace(/^offline-user-/, '');
    for (const e of all) {
      if (e.uuid === createUuid || String(e.meta?.user_id || '') === String(uid)) {
        await outboxRemove(e.uuid);
      }
    }
    if (notifyFn) await notifyFn();
    return { deletedLocally: true };
  }
  for (const e of all) {
    if (
      e.status !== 'failed' &&
      ['user_update', 'user_activate', 'user_deactivate'].includes(e.kind) &&
      String(e.meta?.user_id || '') === String(uid)
    ) {
      await outboxRemove(e.uuid);
    }
  }
  await outboxAdd(
    makeEntry({
      kind: 'user_delete',
      method: 'DELETE',
      endpoint: `/users/${uid}`,
      body: { reason },
      meta: { user_id: uid, name: staff.name },
    })
  );
  if (notifyFn) await notifyFn();
  return { deletedLocally: false, queued: true };
}

export async function queueTemplateUpdate(key, body, notifyFn = null) {
  const all = await outboxAll();
  const existing = all.find((e) => e.kind === 'template_update' && e.meta?.key === key && e.status !== 'failed');
  if (existing) {
    await outboxAdd({ ...existing, body: { ...existing.body, ...body } });
  } else {
    await outboxAdd(
      makeEntry({
        kind: 'template_update',
        method: 'PUT',
        endpoint: `/message-templates/${encodeURIComponent(key)}`,
        body: { ...body },
        meta: { key },
      })
    );
  }
  if (notifyFn) await notifyFn();
}

export async function queueTemplateReset(key, reason = '', notifyFn = null) {
  const all = await outboxAll();
  for (const e of all) {
    if (e.kind === 'template_update' && e.meta?.key === key && e.status !== 'failed') {
      await outboxRemove(e.uuid);
    }
  }
  await outboxAdd(
    makeEntry({
      kind: 'template_reset',
      method: 'DELETE',
      endpoint: `/message-templates/${encodeURIComponent(key)}`,
      body: { reason },
      meta: { key },
    })
  );
  if (notifyFn) await notifyFn();
}

export async function queueMessageLogDelete(logId, reason = '', notifyFn = null) {
  await outboxAdd(
    makeEntry({
      kind: 'message_log_delete',
      method: 'DELETE',
      endpoint: `/message-logs/${logId}`,
      body: { reason },
      meta: { log_id: logId },
    })
  );
  if (notifyFn) await notifyFn();
}
