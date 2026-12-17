import { outboxAdd, outboxAll, outboxGet, outboxRemove } from './db.js';
import { api, ApiError } from '../services/api.js';
import * as mq from './moduleQueues.js';

const ID_MAP_STORAGE_KEY = 'chitfund_offline_id_map';
let memoryIdMap = null;

export function isOfflineId(id) {
  return typeof id === 'string' && id.startsWith('offline-');
}

export function extractOfflineUuid(id) {
  return isOfflineId(id) ? String(id).slice('offline-'.length) : null;
}

async function loadIdMap() {
  let saved = memoryIdMap;
  if (!saved && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(ID_MAP_STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }
  }
  return {
    members: saved?.members ? { ...saved.members } : {},
    groups: saved?.groups ? { ...saved.groups } : {},
    tickets: saved?.tickets ? { ...saved.tickets } : {},
    installments: saved?.installments ? { ...saved.installments } : {},
    auctions: saved?.auctions ? { ...saved.auctions } : {},
    bids: saved?.bids ? { ...saved.bids } : {},
    payments: saved?.payments ? { ...saved.payments } : {},
    users: saved?.users ? { ...saved.users } : {},
  };
}

async function saveIdMap(idMap) {
  memoryIdMap = {
    members: { ...idMap.members },
    groups: { ...idMap.groups },
    tickets: { ...idMap.tickets },
    installments: { ...idMap.installments },
    auctions: { ...idMap.auctions },
    bids: { ...idMap.bids },
    payments: { ...idMap.payments },
    users: { ...idMap.users },
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ID_MAP_STORAGE_KEY, JSON.stringify(memoryIdMap));
    } catch {
      // Ignore quota errors
    }
  }
}

export async function resolveSyncedMemberId(offlineId) {
  const map = await loadIdMap();
  return map.members[String(offlineId)] ?? null;
}

export async function resolveSyncedGroupId(offlineId) {
  const map = await loadIdMap();
  return map.groups[String(offlineId)] ?? null;
}

export async function resolveSyncedAuctionId(offlineId) {
  const map = await loadIdMap();
  return map.auctions[String(offlineId)] ?? null;
}

export async function resolveSyncedTicketId(offlineId) {
  const map = await loadIdMap();
  return map.tickets[String(offlineId)] ?? null;
}

export async function resolveSyncedInstallmentId(offlineId) {
  const map = await loadIdMap();
  return map.installments[String(offlineId)] ?? null;
}

export function getOfflineIdMapSync() {
  if (memoryIdMap) return memoryIdMap;
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(ID_MAP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return {
    members: {},
    groups: {},
    tickets: {},
    installments: {},
    auctions: {},
    bids: {},
    payments: {},
    users: {},
  };
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const countListeners = new Set();
const stateListeners = new Set();
let syncingPromise = null;

async function notify() {
  const entries = await outboxAll();
  const pendingCount = entries.filter((e) => e.status !== 'failed').length;
  const failedCount = entries.filter((e) => e.status === 'failed').length;

  countListeners.forEach((fn) => fn(pendingCount));
  stateListeners.forEach((fn) => fn({ entries, pendingCount, failedCount, isSyncing: Boolean(syncingPromise) }));
}

export function subscribePendingCount(fn) {
  countListeners.add(fn);
  notify();
  return () => countListeners.delete(fn);
}

export function subscribeOutboxState(fn) {
  stateListeners.add(fn);
  notify();
  return () => stateListeners.delete(fn);
}

/**
 * Queues a collection payment while offline. The client_uuid lets the backend
 * de-duplicate safely if this entry gets synced more than once (e.g. retried
 * after a flaky connection).
 */
export async function queuePayment(body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'collection',
    endpoint: '/payments',
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

export async function queueBulkPayment(body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'collection_bulk',
    endpoint: '/payments/bulk',
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

/**
 * Queues an installment refund while offline. The client_uuid ensures
 * idempotent replay when connectivity returns, and the server revalidates
 * refundable balances on sync.
 */
export async function queueRefund(installmentId, body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'refund',
    endpoint: `/installments/${installmentId}/refund`,
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

/**
 * Queues a new member/customer while offline. The client_uuid lets the backend
 * de-duplicate safely and phone uniqueness is enforced on sync.
 */
export async function queueMember(body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'member',
    method: 'POST',
    endpoint: '/members',
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta: { is_active: 1, ...(meta || {}), name: body.name, phone: body.phone, address: body.address || '' },
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

/**
 * Edits either an unsynced offline-created member (coalescing into its pending
 * create entry) or a synced member (coalescing into a pending PUT entry).
 */
export async function saveMemberOfflineEdit(member, body) {
  const memberId = member.id;
  const all = await outboxAll();

  if (isOfflineId(memberId)) {
    const createUuid = extractOfflineUuid(memberId);
    const createEntry = all.find((e) => e.uuid === createUuid && e.kind === 'member');
    if (createEntry && createEntry.status !== 'failed') {
      const updated = {
        ...createEntry,
        body: { ...createEntry.body, ...body, client_uuid: createEntry.body.client_uuid },
        meta: {
          ...(createEntry.meta || {}),
          name: body.name,
          phone: body.phone,
          address: body.address || '',
        },
      };
      await outboxAdd(updated);
      // Keep member_name in any dependent queued entries in sync.
      for (const e of all) {
        if (e.uuid !== createEntry.uuid && String(e.meta?.member_id || '') === String(memberId)) {
          await outboxAdd({
            ...e,
            meta: { ...(e.meta || {}), member_name: body.name, name: body.name },
          });
        }
      }
      await notify();
      return {
        ...member,
        ...body,
        is_offline: true,
        is_active: updated.meta?.is_active ?? member.is_active ?? 1,
        has_pending_sync: true,
      };
    }
  }

  // Coalesce with an existing pending update for the same member if present.
  const existingUpdate = all.find(
    (e) => e.kind === 'member_update' && e.status !== 'failed' && String(e.meta?.member_id || '') === String(memberId)
  );
  if (existingUpdate) {
    await outboxAdd({
      ...existingUpdate,
      body: { ...existingUpdate.body, ...body },
      meta: { ...(existingUpdate.meta || {}), member_id: memberId, name: body.name, phone: body.phone, address: body.address || '' },
    });
  } else {
    await outboxAdd({
      uuid: uuid(),
      kind: 'member_update',
      method: 'PUT',
      endpoint: `/members/${memberId}`,
      body: { ...body },
      meta: { member_id: memberId, name: body.name, phone: body.phone, address: body.address || '', member_code: member.member_code || '' },
      status: 'pending',
      error_message: null,
      error_status: null,
      failed_at: null,
      created_at: new Date().toISOString(),
    });
  }
  await notify();
  return {
    ...member,
    ...body,
    has_pending_sync: true,
  };
}

/**
 * Queues Activate / Deactivate for either an offline-created or synced member.
 * Cancels out opposite pending status transitions so rapid toggles never send
 * redundant or invalid 422 transitions to the server.
 */
export async function queueMemberStatusChange(member, active, reason = '') {
  const memberId = member.id;
  const targetKind = active ? 'member_activate' : 'member_deactivate';
  const oppositeKind = active ? 'member_deactivate' : 'member_activate';
  const all = await outboxAll();

  if (isOfflineId(memberId)) {
    const createUuid = extractOfflineUuid(memberId);
    const createEntry = all.find((e) => e.uuid === createUuid && e.kind === 'member');
    if (createEntry) {
      await outboxAdd({
        ...createEntry,
        meta: { ...(createEntry.meta || {}), is_active: active ? 1 : 0 },
      });
    }
    // POST /members always creates active=1, so only a deactivate step is needed if active===false.
    const opposite = all.filter(
      (e) => (e.kind === oppositeKind || e.kind === targetKind) && String(e.meta?.member_id || '') === String(memberId)
    );
    for (const e of opposite) {
      await outboxRemove(e.uuid);
    }
    if (!active) {
      await outboxAdd({
        uuid: uuid(),
        kind: 'member_deactivate',
        method: 'POST',
        endpoint: `/members/${memberId}/deactivate`,
        body: { reason },
        meta: { member_id: memberId, name: member.name, member_code: member.member_code || 'PENDING' },
        status: 'pending',
        error_message: null,
        error_status: null,
        failed_at: null,
        created_at: new Date().toISOString(),
      });
    }
    await notify();
    return { ...member, is_active: active ? 1 : 0, has_pending_sync: true };
  }

  // Synced member: if an opposite pending status change exists, cancel it out instead of queueing another.
  const oppositePending = all.find(
    (e) => e.kind === oppositeKind && e.status !== 'failed' && String(e.meta?.member_id || '') === String(memberId)
  );
  if (oppositePending) {
    await outboxRemove(oppositePending.uuid);
    await notify();
    return { ...member, is_active: active ? 1 : 0 };
  }

  const samePending = all.find(
    (e) => e.kind === targetKind && e.status !== 'failed' && String(e.meta?.member_id || '') === String(memberId)
  );
  if (!samePending) {
    await outboxAdd({
      uuid: uuid(),
      kind: targetKind,
      method: 'POST',
      endpoint: `/members/${memberId}/${active ? 'activate' : 'deactivate'}`,
      body: { reason },
      meta: { member_id: memberId, name: member.name, member_code: member.member_code || '' },
      status: 'pending',
      error_message: null,
      error_status: null,
      failed_at: null,
      created_at: new Date().toISOString(),
    });
  }
  await notify();
  return { ...member, is_active: active ? 1 : 0, has_pending_sync: true };
}

/**
 * Deletes an unsynced offline member locally (cleaning up its create entry and
 * any dependent queued operations), or queues DELETE /members/{id} for a synced member.
 */
export async function queueMemberDelete(member, reason = '') {
  const memberId = member.id;
  const all = await outboxAll();

  if (isOfflineId(memberId)) {
    const createUuid = extractOfflineUuid(memberId);
    const offlineTicketIds = new Set();
    for (const e of all) {
      if (
        (e.kind === 'ticket_allocate' && String(e.body?.member_id || '') === String(memberId)) ||
        (e.kind === 'ticket_allocate_bulk' && Array.isArray(e.body?.assignments) && e.body.assignments.some((a) => String(a.member_id) === String(memberId)))
      ) {
        offlineTicketIds.add(`offline-ticket-${e.uuid}`);
      }
    }
    for (const e of all) {
      const isCreate = e.uuid === createUuid;
      const targetsMember =
        String(e.meta?.member_id || '') === String(memberId) ||
        String(e.body?.member_id || '') === String(memberId);
      const targetsTicket = e.meta?.group_ticket_id && offlineTicketIds.has(String(e.meta.group_ticket_id));
      if (isCreate || targetsMember || targetsTicket) {
        await outboxRemove(e.uuid);
      }
    }
    await notify();
    return { deletedLocally: true };
  }

  // Remove superseded pending edits/status changes for this synced member.
  for (const e of all) {
    if (
      e.status !== 'failed' &&
      ['member_update', 'member_activate', 'member_deactivate'].includes(e.kind) &&
      String(e.meta?.member_id || '') === String(memberId)
    ) {
      await outboxRemove(e.uuid);
    }
  }
  await outboxAdd({
    uuid: uuid(),
    kind: 'member_delete',
    method: 'DELETE',
    endpoint: `/members/${memberId}`,
    body: { reason },
    meta: { member_id: memberId, name: member.name, member_code: member.member_code || '' },
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  });
  await notify();
  return { deletedLocally: false, queued: true };
}

/**
 * Queues a single ticket allocation while offline. Supports both synced and
 * offline-created members.
 */
export async function queueTicketAllocation(groupId, body, meta = null) {
  const entryId = uuid();
  const entry = {
    uuid: entryId,
    kind: 'ticket_allocate',
    method: 'POST',
    endpoint: `/groups/${groupId}/tickets`,
    body: { ...body, client_uuid: body.client_uuid || uuid() },
    meta: { ...(meta || {}), group_id: isOfflineId(groupId) ? groupId : Number(groupId), member_id: body.member_id },
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

/**
 * Queues a bulk ticket allocation while offline.
 */
export async function queueTicketAllocationBulk(groupId, assignments, meta = null) {
  const entryId = uuid();
  const normalized = (assignments || []).map((a) => ({
    ...a,
    client_uuid: a.client_uuid || uuid(),
  }));
  const entry = {
    uuid: entryId,
    kind: 'ticket_allocate_bulk',
    method: 'POST',
    endpoint: `/groups/${groupId}/tickets/bulk`,
    body: { assignments: normalized },
    meta: { ...(meta || {}), group_id: isOfflineId(groupId) ? groupId : Number(groupId) },
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
    created_at: new Date().toISOString(),
  };
  await outboxAdd(entry);
  await notify();
  return entry;
}

export async function getPendingOutbox() {
  return outboxAll();
}

function isPermanentError(err) {
  if (!(err instanceof ApiError)) return false;
  // Network (0), Unauthorized (401), Timeout (408), Rate Limit (429), and 5xx are transient/recoverable.
  return err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 408 && err.status !== 429;
}

function isAllowedEntry(entry) {
  const ep = entry.endpoint || '';
  const method = (entry.method || 'POST').toUpperCase();
  // Payments & Refunds
  if (ep === '/payments' && method === 'POST') return true;
  if (ep === '/payments/bulk' && method === 'POST') return true;
  if (/^\/payments\/(offline-[a-zA-Z0-9-]+|\d+)$/.test(ep) && (method === 'PUT' || method === 'DELETE')) return true;
  if (/^\/payments\/(offline-[a-zA-Z0-9-]+|\d+)\/reverse$/.test(ep) && method === 'POST') return true;
  if (/^\/installments\/(offline-inst-[a-zA-Z0-9-]+|\d+)\/refund$/.test(ep) && method === 'POST') return true;
  // Members
  if (ep === '/members' && method === 'POST') return true;
  if (/^\/members\/(offline-[a-zA-Z0-9-]+|\d+)$/.test(ep) && (method === 'PUT' || method === 'DELETE')) return true;
  if (/^\/members\/(offline-[a-zA-Z0-9-]+|\d+)\/(activate|deactivate)$/.test(ep) && method === 'POST') return true;
  // Groups & Tickets
  if (ep === '/groups' && method === 'POST') return true;
  if (/^\/groups\/(offline-group-[a-zA-Z0-9-]+|\d+)$/.test(ep) && (method === 'PUT' || method === 'DELETE')) return true;
  if (/^\/groups\/(offline-group-[a-zA-Z0-9-]+|\d+)\/(cancel|restore)$/.test(ep) && method === 'POST') return true;
  if (/^\/groups\/(offline-group-[a-zA-Z0-9-]+|\d+)\/tickets(\/bulk)?$/.test(ep) && method === 'POST') return true;
  if (/^\/groups\/(offline-group-[a-zA-Z0-9-]+|\d+)\/tickets\/(offline-ticket-[a-zA-Z0-9-]+|\d+)$/.test(ep) && method === 'DELETE') return true;
  if (/^\/groups\/(offline-group-[a-zA-Z0-9-]+|\d+)\/tickets\/(offline-ticket-[a-zA-Z0-9-]+|\d+)\/replace$/.test(ep) && method === 'POST') return true;
  // Auctions & Bids
  if (ep === '/auctions' && method === 'POST') return true;
  if (/^\/auctions\/(offline-auction-[a-zA-Z0-9-]+|\d+)$/.test(ep) && (method === 'PUT' || method === 'DELETE')) return true;
  if (/^\/auctions\/(offline-auction-[a-zA-Z0-9-]+|\d+)\/(cancel|finalize|bids|interested-members)$/.test(ep) && method === 'POST') return true;
  if (/^\/auctions\/(offline-auction-[a-zA-Z0-9-]+|\d+)\/bids\/(offline-bid-[a-zA-Z0-9-]+|\d+)$/.test(ep) && method === 'DELETE') return true;
  if (/^\/auctions\/(offline-auction-[a-zA-Z0-9-]+|\d+)\/interested-members\/(offline-ticket-[a-zA-Z0-9-]+|\d+)$/.test(ep) && method === 'DELETE') return true;
  // Prize Payments
  if (/^\/prize-payments\/(offline-auction-[a-zA-Z0-9-]+|\d+)\/(approve|revoke-approval|disburse)$/.test(ep) && method === 'POST') return true;
  // Settings, Users, WhatsApp
  if (ep === '/settings' && method === 'PUT') return true;
  if (ep === '/users' && method === 'POST') return true;
  if (/^\/users\/(offline-user-[a-zA-Z0-9-]+|\d+)$/.test(ep) && (method === 'PUT' || method === 'DELETE')) return true;
  if (/^\/users\/(offline-user-[a-zA-Z0-9-]+|\d+)\/(activate|deactivate)$/.test(ep) && method === 'POST') return true;
  if (/^\/message-templates\/[^/]+$/.test(ep) && (method === 'PUT' || method === 'DELETE')) return true;
  if (/^\/message-logs\/\d+$/.test(ep) && method === 'DELETE') return true;
  return false;
}

function resolveEntityId(val, map, label) {
  if (typeof val !== 'string' || !isOfflineId(val)) return val;
  const realId = map[val];
  if (!realId) {
    throw new ApiError(`Waiting for ${label} to sync first.`, 0, null);
  }
  return realId;
}

function resolveEntryForSync(entry, idMap) {
  let endpoint = entry.endpoint || '';
  let body = entry.body ? { ...entry.body } : undefined;

  endpoint = endpoint.replace(/\/members\/(offline-[a-zA-Z0-9-]+)/g, (_, offId) => `/members/${resolveEntityId(offId, idMap.members, 'customer creation')}`);
  endpoint = endpoint.replace(/\/groups\/(offline-group-[a-zA-Z0-9-]+)/g, (_, offId) => `/groups/${resolveEntityId(offId, idMap.groups, 'chit group creation')}`);
  endpoint = endpoint.replace(/\/tickets\/(offline-ticket-[a-zA-Z0-9-]+)/g, (_, offId) => `/tickets/${resolveEntityId(offId, idMap.tickets, 'ticket allocation')}`);
  endpoint = endpoint.replace(/\/installments\/(offline-inst-[a-zA-Z0-9-]+)/g, (_, offId) => `/installments/${resolveEntityId(offId, idMap.installments, 'ticket allocation')}`);
  endpoint = endpoint.replace(/\/auctions\/(offline-auction-[a-zA-Z0-9-]+)/g, (_, offId) => `/auctions/${resolveEntityId(offId, idMap.auctions, 'auction creation')}`);
  endpoint = endpoint.replace(/\/prize-payments\/(offline-auction-[a-zA-Z0-9-]+)/g, (_, offId) => `/prize-payments/${resolveEntityId(offId, idMap.auctions, 'auction creation')}`);
  endpoint = endpoint.replace(/\/bids\/(offline-bid-[a-zA-Z0-9-]+)/g, (_, offId) => `/bids/${resolveEntityId(offId, idMap.bids, 'bid submission')}`);
  endpoint = endpoint.replace(/\/interested-members\/(offline-ticket-[a-zA-Z0-9-]+)/g, (_, offId) => `/interested-members/${resolveEntityId(offId, idMap.tickets, 'ticket allocation')}`);
  endpoint = endpoint.replace(/\/payments\/(offline-[a-zA-Z0-9-]+)/g, (_, offId) => `/payments/${resolveEntityId(offId, idMap.payments, 'payment')}`);
  endpoint = endpoint.replace(/\/users\/(offline-user-[a-zA-Z0-9-]+)/g, (_, offId) => `/users/${resolveEntityId(offId, idMap.users, 'staff creation')}`);

  if (body) {
    if (body.member_id) body.member_id = resolveEntityId(body.member_id, idMap.members, 'customer creation');
    if (body.new_member_id) body.new_member_id = resolveEntityId(body.new_member_id, idMap.members, 'customer creation');
    if (body.group_id) body.group_id = resolveEntityId(body.group_id, idMap.groups, 'chit group creation');
    if (body.group_ticket_id) body.group_ticket_id = resolveEntityId(body.group_ticket_id, idMap.tickets, 'ticket allocation');
    if (body.installment_id) body.installment_id = resolveEntityId(body.installment_id, idMap.installments, 'ticket allocation');
    if (body.payment_id) body.payment_id = resolveEntityId(body.payment_id, idMap.payments, 'payment');
    if (body.winning_bid_id) body.winning_bid_id = resolveEntityId(body.winning_bid_id, idMap.bids, 'bid submission');
    if (body.winning_ticket_id) body.winning_ticket_id = resolveEntityId(body.winning_ticket_id, idMap.tickets, 'ticket allocation');
    if (Array.isArray(body.interested_ticket_ids)) {
      body.interested_ticket_ids = body.interested_ticket_ids.map((tid) =>
        isOfflineId(tid) ? resolveEntityId(tid, idMap.tickets, 'ticket allocation') : tid
      );
    }
    if (Array.isArray(body.group_ticket_ids)) {
      body.group_ticket_ids = body.group_ticket_ids.map((tid) =>
        isOfflineId(tid) ? resolveEntityId(tid, idMap.tickets, 'ticket allocation') : tid
      );
    }
    if (Array.isArray(body.assignments)) {
      body.assignments = body.assignments.map((a) => ({
        ...a,
        member_id: resolveEntityId(a.member_id, idMap.members, 'customer creation'),
      }));
    }
    if (Array.isArray(body.allocations)) {
      body.allocations = body.allocations.map((a) => ({
        ...a,
        installment_id: resolveEntityId(a.installment_id, idMap.installments, 'ticket allocation'),
      }));
    }
  }

  return { endpoint, body };
}

async function dispatchEntry(method, endpoint, body) {
  const m = (method || 'POST').toUpperCase();
  if (m === 'PUT') return api.put(endpoint, body);
  if (m === 'DELETE') return api.delete(endpoint, body);
  return api.post(endpoint, body);
}

export async function syncOutbox() {
  if (!navigator.onLine) return;
  if (syncingPromise) return syncingPromise;
  let syncedCount = 0;
  syncingPromise = (async () => {
    try {
    const idMap = await loadIdMap();
    const entries = await outboxAll();
    for (const entry of entries) {
      const wasClientBlocked403 =
        entry.status === 'failed' &&
        entry.error_status === 403 &&
        entry.error_message === 'Unauthorized offline operation blocked during synchronization.' &&
        isAllowedEntry(entry);
      if (entry.status === 'failed' && !wasClientBlocked403) {
        continue;
      }
      if (!isAllowedEntry(entry)) {
        await outboxAdd({
          ...entry,
          status: 'failed',
          error_message: 'Unauthorized offline operation blocked during synchronization.',
          error_status: 403,
          failed_at: new Date().toISOString(),
        });
        continue;
      }
      try {
        const { endpoint, body } = resolveEntryForSync(entry, idMap);
        const result = await dispatchEntry(entry.method, endpoint, body);

        // Record temporary-to-server ID mappings for dependent entries.
        if (entry.kind === 'member' && result?.id) {
          idMap.members[`offline-${entry.uuid}`] = Number(result.id);
          await saveIdMap(idMap);
        } else if (entry.kind === 'group' && result?.id) {
          idMap.groups[`offline-group-${entry.uuid}`] = Number(result.id);
          try {
            const tickets = await api.get(`/groups/${result.id}/tickets/all`);
            if (Array.isArray(tickets)) {
              for (const t of tickets) {
                idMap.tickets[`offline-ticket-grp-${entry.uuid}-${t.ticket_number}`] = Number(t.id);
                try {
                  const insts = await api.get(`/tickets/${t.id}/installments`);
                  if (Array.isArray(insts)) {
                    for (const inst of insts) {
                      idMap.installments[`offline-inst-grp-${entry.uuid}-${t.ticket_number}-${inst.installment_number}`] = Number(inst.id);
                    }
                  }
                } catch {
                  // Ignore if installments fetch not needed
                }
              }
            }
          } catch {
            // Ignore if no tickets
          }
          await saveIdMap(idMap);
        } else if ((entry.kind === 'collection' || entry.kind === 'collection_bulk') && result?.id) {
          idMap.payments[`offline-${entry.uuid}`] = Number(result.id);
          await saveIdMap(idMap);
        } else if (entry.kind === 'prize_disburse' && result?.id) {
          idMap.payments[`offline-disb-${entry.uuid}`] = Number(result.id);
          await saveIdMap(idMap);
        } else if (entry.kind === 'auction' && result?.id) {
          idMap.auctions[`offline-auction-${entry.uuid}`] = Number(result.id);
          await saveIdMap(idMap);
        } else if (entry.kind === 'auction_bid' && result?.id) {
          idMap.bids[`offline-bid-${entry.uuid}`] = Number(result.id);
          await saveIdMap(idMap);
        } else if (entry.kind === 'user' && result?.id) {
          idMap.users[`offline-user-${entry.uuid}`] = Number(result.id);
          await saveIdMap(idMap);
        } else if (entry.kind === 'ticket_allocate' && result?.id) {
          const offlineTicketId = `offline-ticket-${entry.uuid}`;
          idMap.tickets[offlineTicketId] = Number(result.id);
          try {
            const insts = await api.get(`/tickets/${result.id}/installments`);
            if (Array.isArray(insts)) {
              for (const inst of insts) {
                idMap.installments[`offline-inst-${entry.uuid}-${inst.installment_number}`] = Number(inst.id);
              }
            }
          } catch {
            // If no dependent payments exist or fetch fails, continue.
          }
          await saveIdMap(idMap);
        } else if (entry.kind === 'ticket_allocate_bulk' && Array.isArray(result)) {
          for (const ticket of result) {
            const offlineTicketId = `offline-ticket-${entry.uuid}-${ticket.ticket_number}`;
            idMap.tickets[offlineTicketId] = Number(ticket.id);
            try {
              const insts = await api.get(`/tickets/${ticket.id}/installments`);
              if (Array.isArray(insts)) {
                for (const inst of insts) {
                  idMap.installments[`offline-inst-${entry.uuid}-${ticket.ticket_number}-${inst.installment_number}`] = Number(inst.id);
                }
              }
            } catch {
              // Ignore if installments fetch not needed
            }
          }
          await saveIdMap(idMap);
        }

        await outboxRemove(entry.uuid);
        syncedCount++;
      } catch (err) {
        if (isPermanentError(err)) {
          // Mark permanently rejected entries (e.g., 422 duplicate/already-paid) as failed
          // without discarding them, and continue syncing subsequent valid pending entries.
          await outboxAdd({
            ...entry,
            status: 'failed',
            error_message: err.message || 'Server rejected this transaction',
            error_status: err.status,
            failed_at: new Date().toISOString(),
          });
          continue;
        }
        // Transient/network/auth failure: preserve chronological order of remaining pending entries.
        await outboxAdd({
          ...entry,
          error_message: err?.message || 'Temporary sync error',
          error_status: err instanceof ApiError ? err.status : 0,
        });
        break;
      }
    }
  } finally {
    syncingPromise = null;
    await notify();
    if (syncedCount > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('chitfund:outbox-synced', { detail: { syncedCount } }));
    }
  }
  })();
  notify();
  return syncingPromise;
}

export async function retryOutboxEntry(entryUuid, updatedAmount = null) {
  const entry = await outboxGet(entryUuid);
  if (!entry) return;

  const nextBody = entry.body ? { ...entry.body } : null;
  const nextMeta = entry.meta ? { ...entry.meta } : null;

  if (updatedAmount !== null && updatedAmount !== '') {
    nextBody.amount = updatedAmount;
    nextBody.client_uuid = uuid();
    if (nextMeta) nextMeta.amount = updatedAmount;
  }

  await outboxAdd({
    ...entry,
    body: nextBody,
    meta: nextMeta,
    status: 'pending',
    error_message: null,
    error_status: null,
    failed_at: null,
  });
  await notify();
  await syncOutbox();
}

export async function discardOutboxEntry(entryUuid) {
  await outboxRemove(entryUuid);
  await notify();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('chitfund:outbox-changed'));
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    syncOutbox();
  });
}

// Re-export module queue helpers bound with notify()
export const queueGroup = (body, meta) => mq.queueGroup(body, meta, notify);
export const saveGroupOfflineEdit = (group, body) => mq.saveGroupOfflineEdit(group, body, notify);
export const queueGroupStatusChange = (group, action, reason) => mq.queueGroupStatusChange(group, action, reason, notify);
export const queueGroupDelete = (group, reason) => mq.queueGroupDelete(group, reason, notify);
export const queueTicketDelete = (groupId, ticket, reason) => mq.queueTicketDelete(groupId, ticket, reason, notify);
export const queueTicketReplace = (groupId, ticket, newMember, optionsOrReason) =>
  mq.queueTicketReplace(groupId, ticket, newMember, optionsOrReason, notify);
export const queueAuction = (body, meta) => mq.queueAuction(body, meta, notify);
export const saveAuctionOfflineEdit = (auction, body) => mq.saveAuctionOfflineEdit(auction, body, notify);
export const queueAuctionCancel = (auction, reason) => mq.queueAuctionCancel(auction, reason, notify);
export const queueAuctionDelete = (auction, reason) => mq.queueAuctionDelete(auction, reason, notify);
export const queueAuctionBid = (auctionId, body, meta) => mq.queueAuctionBid(auctionId, body, meta, notify);
export const queueAuctionBidDelete = (auctionId, bid, reason) => mq.queueAuctionBidDelete(auctionId, bid, reason, notify);
export const queueAuctionFinalize = (auctionId, winningBidId, meta) => mq.queueAuctionFinalize(auctionId, winningBidId, meta, notify);
export const queueAuctionInterestedAdd = (auctionId, ticketIds, metaItems) => mq.queueAuctionInterestedAdd(auctionId, ticketIds, metaItems, notify);
export const queueAuctionInterestedRemove = (auctionId, ticketId) => mq.queueAuctionInterestedRemove(auctionId, ticketId, notify);
export const savePaymentOfflineEdit = (payment, body) => mq.savePaymentOfflineEdit(payment, body, notify);
export const queuePaymentReverse = (payment, reason) => mq.queuePaymentReverse(payment, reason, notify);
export const queuePrizeApprove = (auctionId, meta) => mq.queuePrizeApprove(auctionId, meta, notify);
export const queuePrizeRevokeApproval = (auctionId, reason, meta) => mq.queuePrizeRevokeApproval(auctionId, reason, meta, notify);
export const queuePrizeDisburse = (auctionId, body, meta) => mq.queuePrizeDisburse(auctionId, body, meta, notify);
export const queueSettingsUpdate = (payload) => mq.queueSettingsUpdate(payload, notify);
export const queueStaffCreate = (body) => mq.queueStaffCreate(body, notify);
export const saveStaffOfflineEdit = (staff, body) => mq.saveStaffOfflineEdit(staff, body, notify);
export const queueStaffStatusChange = (staff, active, reason) => mq.queueStaffStatusChange(staff, active, reason, notify);
export const queueStaffDelete = (staff, reason) => mq.queueStaffDelete(staff, reason, notify);
export const queueTemplateUpdate = (key, body) => mq.queueTemplateUpdate(key, body, notify);
export const queueTemplateReset = (key, reason) => mq.queueTemplateReset(key, reason, notify);
export const queueMessageLogDelete = (logId, reason) => mq.queueMessageLogDelete(logId, reason, notify);
