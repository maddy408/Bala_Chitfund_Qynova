import { cacheGet, cacheGetAllByPrefix, cacheGetEntry, cachePut } from './db.js';
import { findOfflineInstallmentById } from './localQuery.js';
import { applyOutboxToTemplates } from './moduleOverlays.js';
import { applyOutboxToMembers, getActiveOutboxEntries } from './overlay.js';
import { isOfflineId, resolveSyncedInstallmentId, resolveSyncedMemberId, resolveSyncedTicketId } from './sync.js';
import { api } from '../services/api.js';
import { validatePhone } from '../utils/validation.js';

const REMINDER_QUEUE_KEY = 'offline_whatsapp_reminders';

export const DEFAULT_WHATSAPP_TEMPLATES = {
  due_reminder: {
    key: 'due_reminder',
    label: 'Monthly Due Reminder',
    text: 'அன்புள்ள {member_name},\n\n{group_name} (டிக்கெட் #{ticket_number}) குழுவிற்கான உங்கள் தவணை #{installment_number} ({amount}) {due_date} அன்று செலுத்த வேண்டியிருந்தது. தயவுசெய்து விரைவில் செலுத்தவும்.\n\nநன்றி,\n{company_name}',
  },
  overdue_reminder: {
    key: 'overdue_reminder',
    label: 'Overdue Payment Reminder',
    text: 'அன்புள்ள {member_name},\n\n{group_name} (டிக்கெட் #{ticket_number}) குழுவிற்கான உங்கள் தவணை #{installment_number} ({amount}), {due_date} அன்று செலுத்த வேண்டியது காலதாமதமாகி உள்ளது. சிரமத்தைத் தவிர்க்க விரைவில் செலுத்தவும்.\n\nநன்றி,\n{company_name}',
  },
  partial_payment_reminder: {
    key: 'partial_payment_reminder',
    label: 'Partial Payment Outstanding Reminder',
    text: 'அன்புள்ள {member_name},\n\n{group_name} (டிக்கெட் #{ticket_number}) தவணை #{installment_number}-க்கு பகுதி தொகை பெறப்பட்டது. மீதமுள்ள நிலுவைத் தொகை {amount}. தயவுசெய்து விரைவில் செலுத்தவும்.\n\nநன்றி,\n{company_name}',
  },
};

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function buildWaLink(phone, text, defaultCountryCode = '91') {
  if (!phone || validatePhone(phone, { required: true }) !== null) return null;
  let digits = String(phone).replace(/\D/g, '');
  if (digits.length === 10) {
    const code = String(defaultCountryCode || '91').replace(/\D/g, '') || '91';
    digits = `${code}${digits}`;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(text || '')}`;
}

export function updateWaLinkText(waLink, text) {
  if (!waLink) return null;
  if (/text=/.test(waLink)) {
    return waLink.replace(/text=.*/, `text=${encodeURIComponent(text || '')}`);
  }
  const sep = waLink.includes('?') ? '&' : '?';
  return `${waLink}${sep}text=${encodeURIComponent(text || '')}`;
}

function renderTemplateText(template, params) {
  let out = String(template || '');
  for (const [k, v] of Object.entries(params || {})) {
    out = out.split(`{${k}}`).join(String(v ?? ''));
  }
  return out;
}

async function enrichMemberDetails(inst, activeOutbox) {
  if (!inst || (inst.member_phone && inst.member_name)) return inst;
  const memberId = inst.member_id;
  if (!memberId) return inst;

  const memberRows = await cacheGetAllByPrefix('/members?');
  const memberOpt = await cacheGetEntry('/members/options');
  const directMember = await cacheGetEntry(`/members/${memberId}`);
  const map = new Map();
  const addItems = (list) => {
    for (const m of list || []) {
      if (m?.id !== undefined && m?.id !== null && !map.has(String(m.id))) {
        map.set(String(m.id), m);
      }
    }
  };
  if (directMember?.data) addItems([directMember.data]);
  for (const r of memberRows || []) {
    const list = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : [];
    addItems(list);
  }
  if (memberOpt?.data) addItems(Array.isArray(memberOpt.data) ? memberOpt.data : memberOpt.data?.items);

  const overlaid = applyOutboxToMembers(Array.from(map.values()), null, activeOutbox, '', 'all');
  const member = (overlaid.items || []).find((m) => String(m.id) === String(memberId));
  if (!member) return inst;
  return {
    ...inst,
    member_name: inst.member_name || member.name || 'Member',
    member_phone: inst.member_phone || member.phone || '',
    member_code: inst.member_code || member.member_code || '',
  };
}

export async function buildOfflineReminderPreview({
  templateKey,
  installmentId,
  installment = null,
}) {
  const def = DEFAULT_WHATSAPP_TEMPLATES[templateKey];
  if (!def) {
    throw new Error('Unknown template key');
  }

  const activeOutbox = await getActiveOutboxEntries();
  let inst = installment;
  if (!inst && installmentId !== undefined && installmentId !== null && installmentId !== '') {
    const found = await findOfflineInstallmentById(installmentId);
    inst = found?.data || null;
  }
  if (!inst && isOfflineId(installmentId)) {
    const syncedId = await resolveSyncedInstallmentId(installmentId);
    if (syncedId) {
      const found = await findOfflineInstallmentById(syncedId);
      inst = found?.data || null;
    }
  }
  if (!inst) {
    throw new Error('Installment not found in local cache');
  }

  inst = await enrichMemberDetails(inst, activeOutbox);

  const remaining = round2(Number(inst.due_amount || 0) - Number(inst.paid_amount || 0));
  if (inst.status === 'paid' || remaining <= 0) {
    throw new Error('This installment is already fully paid — no reminder needed');
  }

  const cachedTemplates = await cacheGet('/message-templates');
  const baseTemplates = Array.isArray(cachedTemplates) && cachedTemplates.length > 0
    ? cachedTemplates
    : Object.values(DEFAULT_WHATSAPP_TEMPLATES).map((t) => ({ ...t, is_customized: false }));
  const templates = applyOutboxToTemplates(baseTemplates, activeOutbox);
  const tpl = templates.find((t) => t.key === templateKey) || def;

  const publicSettings = (await cacheGet('/settings/public')) || {};
  const fullSettings = (await cacheGet('/settings')) || {};
  const companyName = publicSettings.company_name || fullSettings.company_name || 'Chit Fund';
  const countryCode = fullSettings.default_country_code || publicSettings.default_country_code || '91';

  const formattedAmount = `₹${remaining.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  const templateText = tpl?.is_customized ? (tpl.text || def.text) : def.text;
  const text = renderTemplateText(templateText, {
    company_name: companyName,
    member_name: inst.member_name || 'Member',
    group_name: inst.group_name || '',
    ticket_number: inst.ticket_number ?? '',
    installment_number: inst.installment_number ?? '',
    due_date: inst.due_date || '',
    amount: formattedAmount,
  });

  const phone = inst.member_phone || '';
  const waLink = buildWaLink(phone, text, countryCode);

  return {
    title: tpl.label || def.label,
    text,
    phone,
    wa_link: waLink,
    installment: inst,
    amount_due: remaining,
    offline_preview: true,
  };
}

const listeners = new Set();
const inFlightSent = new Set();

async function notifyQueueChanged(list = null) {
  const items = list ?? (await getReminderQueue());
  listeners.forEach((fn) => fn(items));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('chitfund:reminder-queue-changed', { detail: { count: items.length } }));
  }
}

export async function getReminderQueue() {
  const rows = await cacheGet(REMINDER_QUEUE_KEY);
  return Array.isArray(rows) ? rows : [];
}

async function saveReminderQueue(rows) {
  await cachePut(REMINDER_QUEUE_KEY, rows);
  await notifyQueueChanged(rows);
}

export function subscribeReminderQueue(fn) {
  listeners.add(fn);
  getReminderQueue().then((items) => fn(items));
  const onEvt = () => {
    getReminderQueue().then((items) => fn(items));
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('chitfund:reminder-queue-changed', onEvt);
  }
  return () => {
    listeners.delete(fn);
    if (typeof window !== 'undefined') {
      window.removeEventListener('chitfund:reminder-queue-changed', onEvt);
    }
  };
}

async function matchesInstallment(entry, targetInstallmentId) {
  if (targetInstallmentId === undefined || targetInstallmentId === null) return false;
  const targetStr = String(targetInstallmentId);
  if (String(entry.installment_id) === targetStr) return true;
  if (isOfflineId(entry.installment_id)) {
    const mapped = await resolveSyncedInstallmentId(entry.installment_id);
    if (mapped !== null && String(mapped) === targetStr) return true;
  }
  if (isOfflineId(targetStr)) {
    const mappedTarget = await resolveSyncedInstallmentId(targetStr);
    if (mappedTarget !== null && String(entry.installment_id) === String(mappedTarget)) return true;
  }
  return false;
}

export function findReminderForInstallment(reminders, installmentId, templateKey = null) {
  if (!Array.isArray(reminders) || installmentId === undefined || installmentId === null) return null;
  const targetStr = String(installmentId);
  const matching = reminders.filter((r) => {
    if (templateKey && r.template_key !== templateKey) return false;
    return String(r.installment_id) === targetStr || String(r.synced_installment_id || '') === targetStr;
  });
  if (matching.length === 0) return null;
  return (
    matching.find((r) => r.status === 'pending') ||
    matching.find((r) => r.status === 'opened') ||
    matching[0]
  );
}

export async function queueOfflineReminder({
  installmentId,
  memberId,
  groupTicketId = null,
  templateKey,
  templateTitle,
  installment = null,
  phone,
  text,
  waLink = null,
  amountDue = null,
}) {
  const rows = await getReminderQueue();
  const resolvedWaLink = waLink ? updateWaLinkText(waLink, text) : buildWaLink(phone, text);
  const syncedInstId = isOfflineId(installmentId) ? await resolveSyncedInstallmentId(installmentId) : null;

  let existingIdx = -1;
  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    if (r.template_key !== templateKey || r.status === 'sent') continue;
    if (await matchesInstallment(r, installmentId)) {
      existingIdx = idx;
      break;
    }
  }

  const now = new Date().toISOString();
  if (existingIdx >= 0) {
    const prev = rows[existingIdx];
    const updatedEntry = {
      ...prev,
      synced_installment_id: syncedInstId ?? prev.synced_installment_id ?? null,
      member_id: memberId ?? prev.member_id,
      group_ticket_id: groupTicketId ?? prev.group_ticket_id ?? null,
      template_title: templateTitle || prev.template_title,
      phone: phone || prev.phone,
      message_text: text,
      wa_link: resolvedWaLink,
      amount_due: amountDue ?? prev.amount_due,
      updated_at: now,
    };
    const next = [...rows];
    next[existingIdx] = updatedEntry;
    await saveReminderQueue(next);
    return { entry: updatedEntry, updated: true };
  }

  const entry = {
    uuid: uuid(),
    installment_id: installmentId,
    synced_installment_id: syncedInstId,
    member_id: memberId,
    group_ticket_id: groupTicketId || null,
    template_key: templateKey,
    template_title: templateTitle || DEFAULT_WHATSAPP_TEMPLATES[templateKey]?.label || templateKey,
    member_name: installment?.member_name || 'Member',
    member_code: installment?.member_code || '',
    group_name: installment?.group_name || '',
    group_code: installment?.group_code || '',
    ticket_number: installment?.ticket_number ?? '',
    installment_number: installment?.installment_number ?? '',
    due_date: installment?.due_date || '',
    amount_due: amountDue ?? (installment ? round2(Number(installment.due_amount || 0) - Number(installment.paid_amount || 0)) : null),
    phone: phone || '',
    message_text: text,
    wa_link: resolvedWaLink,
    status: 'pending',
    created_at: now,
    updated_at: now,
    opened_at: null,
    sent_at: null,
    logged_to_server: false,
  };

  await saveReminderQueue([entry, ...rows]);
  return { entry, updated: false };
}

export async function markReminderOpened(entryUuid, updatedText = null) {
  const rows = await getReminderQueue();
  const idx = rows.findIndex((r) => r.uuid === entryUuid);
  if (idx < 0) return null;
  const prev = rows[idx];
  const nextText = updatedText !== null ? updatedText : prev.message_text;
  const nextLink = prev.wa_link ? updateWaLinkText(prev.wa_link, nextText) : buildWaLink(prev.phone, nextText);
  const now = new Date().toISOString();
  const updated = {
    ...prev,
    message_text: nextText,
    wa_link: nextLink,
    status: prev.status === 'sent' ? 'sent' : 'opened',
    opened_at: prev.opened_at || now,
    updated_at: now,
  };
  const next = [...rows];
  next[idx] = updated;
  await saveReminderQueue(next);
  return updated;
}

export async function markReminderSent(entryUuid) {
  if (inFlightSent.has(entryUuid)) return null;
  inFlightSent.add(entryUuid);
  try {
    const rows = await getReminderQueue();
    const idx = rows.findIndex((r) => r.uuid === entryUuid);
    if (idx < 0) return null;
    const entry = rows[idx];

    if (!entry.logged_to_server) {
      let resolvedMemberId = entry.member_id;
      if (isOfflineId(resolvedMemberId)) {
        resolvedMemberId = await resolveSyncedMemberId(resolvedMemberId);
        if (!resolvedMemberId) {
          throw new Error('Customer is still pending sync. Please wait for sync to finish before marking as Sent.');
        }
      }

      let resolvedTicketId = entry.group_ticket_id || null;
      if (resolvedTicketId && isOfflineId(resolvedTicketId)) {
        resolvedTicketId = await resolveSyncedTicketId(resolvedTicketId);
      }

      await api.post('/message-logs', {
        member_id: resolvedMemberId,
        group_ticket_id: resolvedTicketId || null,
        template_key: entry.template_key,
        message_text: entry.message_text,
        phone: entry.phone,
      });
    }

    const now = new Date().toISOString();
    const updated = {
      ...entry,
      status: 'sent',
      sent_at: entry.sent_at || now,
      logged_to_server: true,
      updated_at: now,
    };
    const latestRows = await getReminderQueue();
    const latestIdx = latestRows.findIndex((r) => r.uuid === entryUuid);
    if (latestIdx >= 0) {
      const next = [...latestRows];
      next[latestIdx] = updated;
      await saveReminderQueue(next);
    }
    return updated;
  } finally {
    inFlightSent.delete(entryUuid);
  }
}

export async function markMatchingReminderSent({ installmentId, templateKey }) {
  const rows = await getReminderQueue();
  let changed = false;
  const now = new Date().toISOString();
  const next = [];
  for (const r of rows) {
    if (r.template_key === templateKey && r.status !== 'sent' && (await matchesInstallment(r, installmentId))) {
      changed = true;
      next.push({
        ...r,
        status: 'sent',
        opened_at: r.opened_at || now,
        sent_at: now,
        logged_to_server: true,
        updated_at: now,
      });
    } else {
      next.push(r);
    }
  }
  if (changed) {
    await saveReminderQueue(next);
  }
}

export async function removeReminderFromQueue(entryUuid) {
  const rows = await getReminderQueue();
  await saveReminderQueue(rows.filter((r) => r.uuid !== entryUuid));
}

export async function clearSentReminders() {
  const rows = await getReminderQueue();
  await saveReminderQueue(rows.filter((r) => r.status !== 'sent'));
}
