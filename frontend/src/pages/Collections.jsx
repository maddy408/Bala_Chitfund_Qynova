import { useEffect, useState, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { formatChequeSummary, formatCurrency, formatDate, formatPaymentMode } from '../utils/format';
import {
  isOfflineId,
  queuePaymentReverse,
} from '../offline/sync';
import {
  applyOutboxToDueInstallments,
  applyOutboxToInstallments,
  applyOutboxToPayments,
  getActiveOutboxEntries,
} from '../offline/overlay';
import { applyOutboxToGroupOptions } from '../offline/moduleOverlays';
import {
  clearSentReminders,
  findReminderForInstallment,
  markReminderOpened,
  markReminderSent,
  removeReminderFromQueue,
  subscribeReminderQueue,
} from '../offline/reminderQueue';
import PaymentModal from '../components/PaymentModal';
import InstallmentHistoryModal from '../components/InstallmentHistoryModal';
import InstallmentRefundModal from '../components/InstallmentRefundModal';
import PaymentEditModal from '../components/PaymentEditModal';
import WhatsAppModal from '../components/WhatsAppModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import SearchableSelect from '../components/SearchableSelect';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { getEffectiveInstallmentStatus } from '../utils/groupInstallments';
import { RupeeIcon } from '../components/ThemeIcons';
import { ArrowLeftIcon, DownloadIcon, EyeIcon, HistoryIcon, PencilIcon, PrinterIcon, RotateCcwIcon, WhatsAppLogoIcon } from '../components/ActionIcons';

const STATUS_FILTERS = [
  { value: '', labelKey: 'common.all' },
  { value: 'collected', labelKey: 'collections.collectedFilter' },
  { value: 'unpaid', labelKey: 'collections.pendingDues' },
  { value: 'pending', labelKey: 'collections.pending' },
  { value: 'partial', labelKey: 'collections.partial' },
  { value: 'overdue', labelKey: 'collections.overdue' },
  { value: 'paid', labelKey: 'collections.paid' },
];

const VIEW_OPTIONS = [
  { value: 'installments', labelKey: 'collections.installmentsTab' },
  { value: 'history', labelKey: 'collections.historyTab' },
];

const QUICK_STATUS_PILLS = [
  { value: '', labelKey: 'common.all' },
  { value: 'pending', labelKey: 'collections.pending' },
  { value: 'overdue', labelKey: 'collections.overdue' },
  { value: 'partial', labelKey: 'collections.partial' },
  { value: 'paid', labelKey: 'collections.paid' },
];

function currentMonthStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthHeading(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function formatInstallmentMonth(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function formatTicketSummary(item) {
  const count = Number(item.ticket_count || (Array.isArray(item.tickets) ? item.tickets.length : 1));
  if (count <= 1) {
    const num = item.ticket_number ?? item.tickets?.[0]?.ticket_number ?? '';
    return num !== '' ? `Ticket #${num}` : '';
  }
  const nums = (item.ticket_numbers || item.tickets?.map((t) => t.ticket_number) || []).filter(
    (n) => n !== undefined && n !== null && n !== ''
  );
  const preview = nums.slice(0, 4).map((n) => `#${n}`).join(', ');
  const more = nums.length > 4 ? ` +${nums.length - 4} more` : '';
  return preview ? `${count} Tickets (${preview}${more})` : `${count} Tickets`;
}

function getTargetTicketInstallment(item) {
  if (!Array.isArray(item?.tickets) || item.tickets.length === 0) return item;
  const unpaid = item.tickets.find(
    (t) => t.status !== 'paid' && Number(t.due_amount || 0) - Number(t.paid_amount || 0) > 0.009
  );
  return unpaid || item.tickets[0];
}

function statusBadgeClass(status, isPaid) {
  if (isPaid || status === 'paid') return 'badge-success';
  if (status === 'partial') return 'badge-warning';
  if (status === 'overdue') return 'badge-danger';
  return 'badge-pending';
}

function statusLabel(status, isPaid, t) {
  if (isPaid || status === 'paid') return t ? t('collections.paid') : 'Paid';
  if (status === 'partial') return t ? t('collections.partial') : 'Partial';
  if (status === 'overdue') return t ? t('collections.overdue') : 'Overdue';
  return t ? t('collections.pending') : 'Pending';
}

function formatModeLabel(mode, t) {
  return formatPaymentMode(mode, t);
}

function paymentStatusLabel(p) {
  if (p.is_offline) return p.sync_status || 'Pending Sync';
  if (p.display_status) return p.display_status;
  if (p.status === 'pending_approval' || p.status === 'pending') return 'Pending';
  if (p.status === 'cancelled') return 'Cancelled';
  if (p.status === 'completed') return 'Completed';
  return p.status || '-';
}

function paymentStatusBadgeClass(p) {
  const label = paymentStatusLabel(p);
  if (label === 'Failed Sync' || label === 'Cancelled') return 'badge-danger';
  if (label === 'Pending') return 'badge-pending';
  if (label === 'Pending Sync' || label === 'Refunded' || label === 'Partially Refunded') return 'badge-warning';
  return 'badge-success';
}

export default function Collections() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const isOwner = user?.role === 'owner';
  const [searchParams, setSearchParams] = useSearchParams();

  const rawView = searchParams.get('view') || (searchParams.get('tab') === 'history' ? 'history' : 'installments');
  const activeView = rawView === 'history' ? 'history' : 'installments';
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);

  const dueParams = usePaginatedParams({
    prefix: 'due_',
    defaultSortBy: 'due_date',
    defaultSortDir: 'asc',
    defaultLimit: 10,
    defaultFilters: { status: '', group_id: '', to_date: '' },
  });

  const payParams = usePaginatedParams({
    prefix: 'pay_',
    defaultSortBy: 'created_at',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { payment_type: '', payment_mode: '', group_id: '', from_date: '', to_date: '', status: '' },
  });

  const [due, setDue] = useState([]);
  const [dueSummary, setDueSummary] = useState({ total_due: 0, collected: 0, balance: 0, total_count: 0, paid_count: 0 });
  const [duePagination, setDuePagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [dueLoading, setDueLoading] = useState(true);
  const [dueCache, setDueCache] = useState({ fromCache: false, cachedAt: null });

  const [payments, setPayments] = useState([]);
  const [payPagination, setPayPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [payLoading, setPayLoading] = useState(true);
  const [payCache, setPayCache] = useState({ fromCache: false, cachedAt: null });

  const [groups, setGroups] = useState([]);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [selectedInstallment, setSelectedInstallment] = useState(null);
  const [historyInstallment, setHistoryInstallment] = useState(null);
  const [refundInstallment, setRefundInstallment] = useState(null);
  const [editInstallment, setEditInstallment] = useState(null);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [lastRefund, setLastRefund] = useState(null);
  const [whatsAppCtx, setWhatsAppCtx] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [reminderQueue, setReminderQueue] = useState([]);
  const [copiedReminderUuid, setCopiedReminderUuid] = useState(null);
  const [busyReminderUuid, setBusyReminderUuid] = useState(null);
  const [isOnline, setIsOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [activeSummaryCard, setActiveSummaryCard] = useState(null);
  const [exportingCsv, setExportingCsv] = useState(false);

  useEffect(() => subscribeReminderQueue(setReminderQueue), []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

  return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const dueQueryStr = dueParams.buildQuery();
  const payQueryStr = payParams.buildQuery();

  const refreshGroups = useCallback(() => {
    Promise.all([api.get('/groups/options'), getActiveOutboxEntries()])
      .then(([g, activeOutbox]) => setGroups(applyOutboxToGroupOptions(g, activeOutbox)))
      .catch(() => { });
  }, []);

  useEffect(() => {
    refreshGroups();
    window.addEventListener('chitfund:outbox-synced', refreshGroups);

  return () => window.removeEventListener('chitfund:outbox-synced', refreshGroups);
  }, [refreshGroups]);

  const loadDue = useCallback(() => {
    setDueLoading(true);
    setError('');
    const dueToDate = dueParams.filters.to_date || '';
    const monthParam = dueToDate ? '' : `&view=month&month=${encodeURIComponent(selectedMonth)}`;
    api
      .getWithMeta(`/installments/due?${dueQueryStr}${monthParam}&grouped=1`)
      .then(async ({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && dueParams.page > data.pagination.total_pages) {
          dueParams.setPage(data.pagination.total_pages);
          return;
        }
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page: dueParams.page, limit: dueParams.limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToDueInstallments(
          data.items || [],
          data.summary || null,
          basePagination,
          activeOutbox,
          {
            month: dueToDate ? '' : selectedMonth,
            groupId: dueParams.filters.group_id,
            status: dueParams.filters.status,
            search: dueParams.search,
            grouped: true,
          }
        );
        let filteredItems =
          dueParams.filters.status === 'collected'
            ? overlaid.items.filter((item) => item.is_paid || item.status === 'paid' || Number(item.paid_amount || 0) > 0.009)
            : overlaid.items;
        if (dueToDate) {
          filteredItems = filteredItems.filter((item) => !item.due_date || item.due_date <= dueToDate);
        }
        setDue(filteredItems);
        if (overlaid.summary) {
          setDueSummary(overlaid.summary);
        }
        setDuePagination(overlaid.pagination || basePagination);
        setDueCache({ fromCache, cachedAt });
      })
      .catch(async (err) => {
        if (err instanceof ApiError && err.status === 0) {
          const activeOutbox = await getActiveOutboxEntries();
          const basePagination = { page: dueParams.page, limit: dueParams.limit, total_records: 0, total_pages: 0 };
          const baseSummary = { total_due: 0, collected: 0, balance: 0, total_count: 0, paid_count: 0 };
          const overlaid = applyOutboxToDueInstallments([], baseSummary, basePagination, activeOutbox, {
            month: dueToDate ? '' : selectedMonth,
            groupId: dueParams.filters.group_id,
            status: dueParams.filters.status,
            search: dueParams.search,
            grouped: true,
          });
          setDue(overlaid.items);
          setDueSummary(overlaid.summary);
          setDuePagination(overlaid.pagination);
          return;
        }
        setError(err.message);
      })
      .finally(() => setDueLoading(false));
  }, [selectedMonth, dueQueryStr, dueParams.page, dueParams.limit, dueParams.setPage]);

  const loadPayments = useCallback(() => {
    setPayLoading(true);
    setError('');
    api
      .getWithMeta(`/payments?${payQueryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page: payParams.page, limit: payParams.limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToPayments(
          data.items || [],
          basePagination,
          activeOutbox,
          payParams.filters,
          payParams.search
        );
        if (overlaid.pagination?.total_pages > 0 && payParams.page > overlaid.pagination.total_pages) {
          payParams.setPage(overlaid.pagination.total_pages);
          return;
        }
        const filteredPayItems =
          payParams.filters.status === 'completed'
            ? (overlaid.items || []).filter((item) => item.status !== 'cancelled' && item.sync_status !== 'Failed Sync')
            : (overlaid.items || []);
        setPayments(filteredPayItems);
        setPayPagination(overlaid.pagination);
        setPayCache({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setPayLoading(false));
  }, [payQueryStr, payParams.page, payParams.limit, payParams.setPage]);

  const loadAll = useCallback(() => {
    loadDue();
    loadPayments();
  }, [loadDue, loadPayments]);

  useEffect(loadDue, [loadDue]);
  useEffect(loadPayments, [loadPayments]);

  useEffect(() => {
    const onSynced = () => {
      setLastReceipt((prev) => (prev?.queued ? null : prev));
      setLastRefund((prev) => (prev?.queued ? null : prev));
      loadAll();
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    window.addEventListener('chitfund:outbox-changed', loadAll);

  return () => {
      window.removeEventListener('chitfund:outbox-synced', onSynced);
      window.removeEventListener('chitfund:outbox-changed', loadAll);
    };
  }, [loadAll]);

  function handleViewChange(nextView) {
    setActiveSummaryCard(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('tab');
      if (nextView === 'history') {
        next.set('view', 'history');
        next.delete('pay_page');
      } else {
        next.delete('view');
        next.delete('due_page');
      }
      return next;
    });
  }

  function handleDueStatusChange(nextStatus) {
    setActiveSummaryCard(null);
    dueParams.setFilter('status', nextStatus);
  }

  function handleTotalDueClick() {
    setActiveSummaryCard('due');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('tab');
      next.delete('view');
      next.delete('due_page');
      next.set('due_status', 'unpaid');
      return next;
    });
  }

  function handleCollectedClick() {
    setActiveSummaryCard('collected');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('tab');
      next.set('view', 'history');
      next.set('pay_payment_type', 'collection');
      next.delete('pay_page');
      return next;
    });
  }

  function handleBalanceClick() {
    setActiveSummaryCard('balance');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('tab');
      next.delete('view');
      next.delete('due_page');
      next.set('due_status', 'unpaid');
      return next;
    });
  }

  function handleGroupChange(val) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (val === '' || val === null || val === undefined) {
        next.delete('due_group_id');
        next.delete('pay_group_id');
      } else {
        const groupId = String(val);
        next.set('due_group_id', groupId);
        next.set('pay_group_id', groupId);
      }
      next.delete('due_page');
      next.delete('pay_page');
      return next;
    });
  }

  function handleSaved(payment, meta = null) {
    const inst = meta?.installment || selectedInstallment;
    setSelectedInstallment(null);
    setLastReceipt(payment);
    loadAll();
    const paidAfter = inst ? Number(inst.paid_amount || 0) + Number(payment.amount || 0) : 0;
    const isPartialAfter = Boolean(
      inst && (meta?.isPartial || (!meta && Number(inst.due_amount || 0) - paidAfter > 0.009))
    );
    if (isPartialAfter && inst) {
      const updatedInst = payment.queued
        ? {
            ...inst,
            paid_amount: Math.round((paidAfter + Number.EPSILON) * 100) / 100,
            status: 'partial',
            has_pending_sync: true,
          }
        : inst;
      setWhatsAppCtx({
        templateKey: 'partial_payment_reminder',
        context: { installment_id: payment.installment_id || inst.id },
        memberId: inst.member_id,
        groupTicketId: inst.group_ticket_id,
        installment: updatedInst,
      });
    }
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    if (confirmAction.type === 'reverse_payment') {
      const p = confirmAction.payment;
      const offlineOnly = isOfflineId(p.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
      if (offlineOnly) {
        const res = await queuePaymentReverse(p, reason);
        setBannerSuccess(
          res.deletedLocally
            ? `Offline payment (${formatCurrency(p.amount)}) removed from queue.`
            : `Payment ${p.receipt_number || `#${p.id}`} (${formatCurrency(p.amount)}) reversed (queued for sync).`
        );
      } else {
        try {
          await api.post(`/payments/${p.id}/reverse`, { reason });
          setBannerSuccess(`Payment ${p.receipt_number || `#${p.id}`} (${formatCurrency(p.amount)}) was reversed.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queuePaymentReverse(p, reason);
            setBannerSuccess(`Payment ${p.receipt_number || `#${p.id}`} (${formatCurrency(p.amount)}) reversed (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
      setConfirmAction(null);
      loadAll();
    }
  }

  function openReminderWhatsApp(i) {
    const target = getTargetTicketInstallment(i);
    const targetStatus = getEffectiveInstallmentStatus(target);
    const templateKey =
      Number(target.paid_amount || 0) > 0.009 && targetStatus !== 'paid'
        ? 'partial_payment_reminder'
        : targetStatus === 'overdue'
          ? 'overdue_reminder'
          : 'due_reminder';
    const existingQueued = findReminderForInstallment(reminderQueue, target.id, templateKey);
    setWhatsAppCtx({
      templateKey,
      context: { installment_id: target.id },
      memberId: target.member_id,
      groupTicketId: target.group_ticket_id,
      installment: target,
      queuedReminder: existingQueued && existingQueued.status !== 'sent' ? existingQueued : null,
    });
  }

  async function handleQueueCopy(reminder) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(reminder.message_text || '');
      }
      setCopiedReminderUuid(reminder.uuid);
      setTimeout(() => setCopiedReminderUuid(null), 2000);
    } catch {
      setError('Failed to copy reminder message.');
    }
  }

  async function handleQueueOpenWhatsApp(reminder) {
    if (!isOnline || !reminder?.wa_link) return;
    window.open(reminder.wa_link, '_blank');
    await markReminderOpened(reminder.uuid);
  }

  async function handleQueueMarkSent(reminder) {
    if (!isOnline || reminder.status === 'sent') return;
    setBusyReminderUuid(reminder.uuid);
    setError('');
    try {
      await markReminderSent(reminder.uuid);
    } catch (err) {
      setError(err?.message || 'Failed to mark reminder as sent.');
    } finally {
      setBusyReminderUuid(null);
    }
  }

  const groupOptions = useMemo(
    () => [
      { value: '', label: 'All Groups' },
      ...groups.map((g) => ({
        value: String(g.id),
        label: `${g.name} (${g.group_code})${g.status && g.status !== 'active' ? ` — ${g.status}` : ''}`,
      })),
    ],
    [groups]
  );

  const isFromCache = dueCache.fromCache || payCache.fromCache;
  const cachedAt = dueCache.cachedAt || payCache.cachedAt;
  const isCurrentMonth = selectedMonth === currentMonthStr();
  const selectedGroupId = activeView === 'history' ? payParams.filters.group_id : dueParams.filters.group_id;
  const selectedGroup = useMemo(
    () => groups.find((g) => String(g.id) === String(selectedGroupId)) || null,
    [groups, selectedGroupId]
  );
  const selectedGroupLabel = selectedGroup ? `${selectedGroup.name} (${selectedGroup.group_code})` : 'All Groups';
  const dueToDate = dueParams.filters.to_date || '';
  const scopeLabel = dueToDate && activeView === 'installments'
    ? `${formatDate(dueToDate)} · ${selectedGroupLabel}`
    : `${formatMonthHeading(selectedMonth)} · ${selectedGroupLabel}`;

  const emptyDueMessage = useMemo(() => {
    const monthLabel = formatMonthHeading(selectedMonth);
    const hasSearch = Boolean(dueParams.search?.trim());
    const statusFilter = dueParams.filters.status;

    if (hasSearch || statusFilter) {
      const statusText = statusFilter ? `${statusFilter} ` : '';
      return `No ${statusText}installments found${selectedGroup ? ` for ${selectedGroupLabel}` : ''} in ${monthLabel}${hasSearch ? ` matching "${dueParams.search.trim()}"` : ''}.`;
    }

    if (selectedGroup) {
      if (selectedGroup.status === 'cancelled') {
        return `${selectedGroupLabel} is cancelled, so no installments are due.`;
      }
      if (Number(selectedGroup.allocated_tickets ?? 0) === 0) {
        return `${selectedGroupLabel} has no allocated tickets yet. Allocate members to generate installment dues.`;
      }
      if (selectedGroup.start_date) {
        const startMonth = String(selectedGroup.start_date).slice(0, 7);
        const duration = Math.max(1, Number(selectedGroup.duration_months || 1));
        const endMonth = shiftMonth(startMonth, duration - 1);
        if (selectedMonth < startMonth) {
          return `${selectedGroupLabel} starts on ${formatDate(selectedGroup.start_date)}. No installments are due for ${monthLabel} before its start period.`;
        }
        if (selectedMonth > endMonth) {
          return `${selectedGroupLabel} completed its ${duration}-month schedule in ${formatMonthHeading(endMonth)}. No installments are due for ${monthLabel}.`;
        }
      }
      return `No installments are scheduled for ${selectedGroupLabel} in ${monthLabel}.`;
    }

    return `No installments are scheduled or due for ${monthLabel}.`;
  }, [selectedMonth, selectedGroup, selectedGroupLabel, dueParams.search, dueParams.filters.status]);

  const hasHistoryFilters = Boolean(
    payParams.search ||
    payParams.filters.group_id ||
    payParams.filters.payment_type ||
    payParams.filters.payment_mode ||
    payParams.filters.from_date ||
    payParams.filters.to_date ||
    payParams.filters.status
  );

  async function handleExportCsv() {
    setExportingCsv(true);
    setError('');
    try {
      const exportQuery = payParams.buildQuery({ page: 1, limit: 1000 });
      const [data, activeOutbox] = await Promise.all([
        api.get(`/payments?${exportQuery}`),
        getActiveOutboxEntries(),
      ]);
      const basePagination = data?.pagination || { page: 1, limit: 1000, total_records: 0, total_pages: 1 };
      const overlaid = applyOutboxToPayments(
        data?.items || [],
        basePagination,
        activeOutbox,
        payParams.filters,
        payParams.search
      );
      const exportItems =
        payParams.filters.status === 'completed'
          ? (overlaid.items || []).filter((item) => item.status !== 'cancelled' && item.sync_status !== 'Failed Sync')
          : (overlaid.items || []);

      const headers = [
        'Receipt #',
        'Type',
        'Member',
        'Member Phone',
        'Group',
        'Ticket #',
        'Installment #',
        'Amount',
        'Payment Mode',
        'Reference / Cheque',
        'Payment Date',
        'Status',
      ];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = exportItems.map((p) => {
        const typeLabel =
          p.payment_type === 'refund'
            ? 'Refund'
            : p.payment_type === 'prize'
              ? 'Prize Payout'
              : 'Collection';
        const refDetail =
          p.payment_mode === 'cheque'
            ? formatChequeSummary(p)
            : p.transaction_reference || '';
        const signedAmount =
          p.payment_type === 'refund'
            ? -Math.abs(Number(p.amount || 0))
            : Number(p.amount || 0);
        return [
          p.receipt_number || '',
          typeLabel,
          p.member_name || '',
          p.member_phone || '',
          p.group_name || '',
          p.ticket_number ?? '',
          p.installment_number ?? '',
          signedAmount.toFixed(2),
          formatModeLabel(p.payment_mode, t),
          refDetail,
          p.payment_date || '',
          paymentStatusLabel(p),
        ]
          .map(esc)
          .join(',');
      });
      const csv = `\uFEFF${[headers.map(esc).join(','), ...rows].join('\n')}`;
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `collection-history-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err?.message || 'Failed to export CSV.');
    } finally {
      setExportingCsv(false);
    }
  }

  const isDueCardActive = activeView === 'installments' && dueParams.filters.status === 'unpaid' && activeSummaryCard === 'due';
  const isCollectedCardActive = activeView === 'history' && payParams.filters.payment_type === 'collection' && (activeSummaryCard === 'collected' || !activeSummaryCard);
  const isBalanceCardActive = activeView === 'installments' && dueParams.filters.status === 'unpaid' && activeSummaryCard === 'balance';

  return (
    <div className="collections-page">
      {activeView === 'history' ? (
        <div className="collections-header">
          <div className="page-header-title">
            <span className="page-header-icon">
              <HistoryIcon size={18} />
            </span>
            <h2>{t('collections.collectionHistory')}</h2>
          </div>

          <div className="collections-header-actions">
            <button
              type="button"
              className="btn btn-secondary month-nav-btn"
              onClick={handleExportCsv}
              disabled={exportingCsv || payLoading}
              title={t('collections.exportCsv')}
            >
              <DownloadIcon size={15} />
              <span>{exportingCsv ? t('collections.exportingCsv') : t('collections.exportCsv')}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary month-nav-btn"
              onClick={() => handleViewChange('installments')}
            >
              <ArrowLeftIcon size={15} />
              <span>{t('collections.backToCollections')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="collections-header">
          <div className="page-header-title">
            <span className="page-header-icon">
              <RupeeIcon size={18} />
            </span>
            <h2>{t('collections.title')}</h2>
          </div>

          <div className="collections-header-actions">
            <div className="month-nav-controls" role="group" aria-label="Month navigation">
              <button
                type="button"
                className="btn btn-secondary month-nav-btn"
                onClick={() => { if (dueToDate) dueParams.setFilter('to_date', ''); setSelectedMonth((m) => shiftMonth(m, -1)); dueParams.setPage(1); }}
                title={t('common.prev')}
              >
                &lsaquo; {t('common.prev')}
              </button>
              <input
                type="month"
                className="month-nav-input"
                value={selectedMonth}
                onChange={(e) => { if (e.target.value) { if (dueToDate) dueParams.setFilter('to_date', ''); setSelectedMonth(e.target.value); dueParams.setPage(1); } }}
                aria-label={t('collections.month')}
              />
              <button
                type="button"
                className="btn btn-secondary month-nav-btn"
                onClick={() => { if (dueToDate) dueParams.setFilter('to_date', ''); setSelectedMonth((m) => shiftMonth(m, 1)); dueParams.setPage(1); }}
                title={t('common.next')}
              >
                {t('common.next')} &rsaquo;
              </button>
              <button
                type="button"
                className={`btn month-nav-btn ${isCurrentMonth && !dueToDate ? 'btn-secondary' : ''}`}
                onClick={() => { if (dueToDate) dueParams.setFilter('to_date', ''); setSelectedMonth(currentMonthStr()); dueParams.setPage(1); }}
                disabled={isCurrentMonth && !dueToDate}
              >
                Today
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary month-nav-btn collections-history-btn"
              onClick={() => handleViewChange('history')}
              title={t('collections.collectionHistory')}
            >
              <HistoryIcon size={15} />
              <span>{t('collections.collectionHistory')}</span>
            </button>
          </div>
        </div>
      )}

      <CachedDataBanner fromCache={isFromCache} cachedAt={cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      {lastReceipt && lastReceipt.queued && (
        <div className="banner-success">
          Payment of {formatCurrency(lastReceipt.amount)} saved offline and queued for sync.{' '}
          {lastReceipt.offline_uuid && (
            <Link to={`/offline-receipts/${lastReceipt.offline_uuid}`} target="_blank">
              View / Print Provisional Receipt
            </Link>
          )}
        </div>
      )}
      {lastReceipt && !lastReceipt.queued && (
        <div className="banner-success">
          Payment of {formatCurrency(lastReceipt.batch_total ?? lastReceipt.amount)} recorded successfully.{' '}
          <Link to={`/payments/${lastReceipt.id}/receipt`} target="_blank">View / Print Receipt</Link>
        </div>
      )}
      {lastRefund && lastRefund.queued && (
        <div className="banner-success">
          Refund of {formatCurrency(lastRefund.amount)} saved offline and queued for sync.{' '}
          {lastRefund.offline_uuid && (
            <Link to={`/offline-receipts/${lastRefund.offline_uuid}`} target="_blank">
              View / Print Provisional Receipt
            </Link>
          )}
        </div>
      )}
      {lastRefund && !lastRefund.queued && (
        <div className="banner-success">
          Refund of {formatCurrency(lastRefund.amount)} ({lastRefund.receipt_number}) recorded successfully.{' '}
          <Link to={`/payments/${lastRefund.id}/receipt`} target="_blank">View / Print Refund Receipt</Link>
        </div>
      )}

      {activeView === 'installments' && (
        <div className="collections-summary-grid">
          <button
            type="button"
            className={`collections-stat-card collections-stat-card--due${isDueCardActive ? ' is-active' : ''}`}
            onClick={handleTotalDueClick}
            aria-pressed={isDueCardActive}
            title={t('collections.pendingDues')}
          >
            <div className="collections-stat-label">{t('collections.totalDue')} &middot; {scopeLabel}</div>
            <div className="collections-stat-value">{formatCurrency(dueSummary.total_due)}</div>
          </button>
          <button
            type="button"
            className={`collections-stat-card collections-stat-card--collected${isCollectedCardActive ? ' is-active' : ''}`}
            onClick={handleCollectedClick}
            aria-pressed={isCollectedCardActive}
            title={t('collections.historyTab')}
          >
            <div className="collections-stat-label">{t('collections.collected')} &middot; {scopeLabel}</div>
            <div className="collections-stat-value">{formatCurrency(dueSummary.collected)}</div>
          </button>
          <button
            type="button"
            className={`collections-stat-card collections-stat-card--balance${isBalanceCardActive ? ' is-active' : ''}`}
            onClick={handleBalanceClick}
            aria-pressed={isBalanceCardActive}
            title={t('collections.pendingDues')}
          >
            <div className="collections-stat-label">{t('collections.balance')} &middot; {scopeLabel}</div>
            <div className="collections-stat-value">{formatCurrency(dueSummary.balance)}</div>
          </button>
        </div>
      )}

      {activeView === 'installments' && (
        <div className="card collections-main-card">
          <div className="collections-card-top">
            <div className="collections-card-title">
              <h3>{t('collections.installmentsTab')} &middot; {scopeLabel}</h3>
              {dueSummary.total_count > 0 && (
                <span className="collections-count-pill">
                  {t('collections.paidCount', { paid: dueSummary.paid_count, total: dueSummary.total_count })}
                </span>
              )}
            </div>
            <div className="collections-status-pills" role="group" aria-label={t('common.status')}>
              {QUICK_STATUS_PILLS.map((pill) => {
                const isActive = dueParams.filters.status === pill.value;
                return (
                  <button
                    key={pill.value || 'all'}
                    type="button"
                    className={`collections-status-pill${isActive ? ' is-active' : ''}${pill.value ? ` collections-status-pill--${pill.value}` : ''}`}
                    onClick={() => handleDueStatusChange(pill.value)}
                    aria-pressed={isActive}
                  >
                    {t(pill.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="list-toolbar compact-form collections-toolbar collections-due-toolbar">
            <div className="field list-toolbar-search">
              <label>{t('common.search')}</label>
              <input
                placeholder={t('collections.searchPlaceholder')}
                value={dueParams.searchInput}
                onChange={(e) => dueParams.setSearchInput(e.target.value)}
              />
            </div>
            <div className={`field list-toolbar-filter${dueParams.filters.status ? ' filter-active' : ''}`}>
              <label>{t('common.status')}</label>
              <select value={dueParams.filters.status} onChange={(e) => handleDueStatusChange(e.target.value)}>
                {STATUS_FILTERS.map((s) => (
                  <option key={s.value} value={s.value}>{t(s.labelKey)}</option>
                ))}
              </select>
            </div>
            <div className={`field list-toolbar-filter list-toolbar-group${selectedGroupId ? ' filter-active' : ''}`}>
              <label>{t('dashboard.group')}</label>
              <SearchableSelect
                value={selectedGroupId}
                onChange={handleGroupChange}
                options={groupOptions}
                placeholder={t('collections.allGroups')}
                searchPlaceholder={t('groups.searchPlaceholder')}
                emptyText={t('groups.noGroups')}
                ariaLabel={t('dashboard.group')}
              />
            </div>
            <div className="field list-toolbar-filter list-toolbar-view">
              <label>{t('common.view')}</label>
              <select value={activeView} onChange={(e) => handleViewChange(e.target.value)}>
                {VIEW_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>{t(v.labelKey)}</option>
                ))}
              </select>
            </div>
          </div>

          {dueLoading ? (
            <div className="empty-state empty-state-compact">{t('common.loading')}</div>
          ) : due.length === 0 ? (
            <div className="empty-state empty-state-compact">
              <svg
                className="empty-state-icon"
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="m9 12 2 2 4-4" />
              </svg>
              <span>{emptyDueMessage}</span>
            </div>
          ) : (
            <>
              <div className="table-wrap collections-desktop-table">
                <table className="collections-table">
                  <thead>
                    <tr>
                      <th>{t('common.sno')}</th>
                      <SortableTh label={t('dashboard.member')} column="member_name" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                      <SortableTh label={t('dashboard.group')} column="group_name" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                      <SortableTh label={t('collections.installmentNo')} column="installment_number" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                      <SortableTh label={t('collections.dueDate')} column="due_date" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                      <SortableTh label={t('common.amount')} column="due_amount" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} align="right" />
                      <th style={{ textAlign: 'right' }}>{t('collections.paid')}</th>
                      <th style={{ textAlign: 'right' }}>{t('collections.balance')}</th>
                      <SortableTh label={t('common.status')} column="status" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                      <th style={{ textAlign: 'right' }}>{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {due.map((i, idx) => {
                      const rem = Math.max(0, Number(i.due_amount) - Number(i.paid_amount));
                      const effectiveStatus = getEffectiveInstallmentStatus(i);
                      const isPaid = effectiveStatus === 'paid';
                      const instMonth = formatInstallmentMonth(i.due_date);
                      const rowReminder = (i.tickets || [i])
                        .map((tk) => findReminderForInstallment(reminderQueue, tk.id))
                        .find(Boolean);
                      const ticketSummary = formatTicketSummary(i);

  return (
                        <tr key={i.id}>
                          <td>{(duePagination.page - 1) * duePagination.limit + idx + 1}</td>
                          <td>
                            <div className="collections-member-name">{i.member_name}</div>
                            <div className="collections-member-sub">
                              {i.member_code ? `${i.member_code}${i.member_phone ? ` · ${i.member_phone}` : ''}` : i.member_phone}
                            </div>
                          </td>
                          <td>
                            <div className="collections-member-name">
                              {i.group_name}{i.group_code ? ` (${i.group_code})` : ''}
                            </div>
                            <div className="collections-member-sub">{ticketSummary}</div>
                          </td>
                          <td>
                            <div className="collections-member-name">#{i.installment_number}</div>
                            {instMonth && <div className="collections-member-sub">{instMonth}</div>}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{formatDate(i.due_date)}</td>
                          <td className="collections-amount-cell">
                            <div>{formatCurrency(i.due_amount)}</div>
                            {Number(i.winner_extra_amount || 0) > 0 && (
                              <div className="collections-amount-sub">
                                incl. +{formatCurrency(i.winner_extra_amount)} winner extra
                              </div>
                            )}
                          </td>
                          <td className="collections-amount-cell">
                            <div>{formatCurrency(i.paid_amount)}</div>
                          </td>
                          <td className="collections-amount-cell">
                            <div>{formatCurrency(isPaid ? 0 : rem)}</div>
                          </td>
                          <td>
                            <button
                              type="button"
                              className={`badge ${statusBadgeClass(effectiveStatus, isPaid)} badge-clickable`}
                              onClick={() => handleDueStatusChange(dueParams.filters.status === effectiveStatus ? '' : effectiveStatus)}
                              title={statusLabel(effectiveStatus, isPaid, t)}
                            >
                              {statusLabel(effectiveStatus, isPaid, t)}
                            </button>
                            {rowReminder && (
                              <div style={{ marginTop: 4 }}>
                                <span
                                  className={`badge ${
                                    rowReminder.status === 'sent'
                                      ? 'badge-success'
                                      : rowReminder.status === 'opened'
                                        ? 'badge-neutral'
                                        : 'badge-warning'
                                  }`}
                                  style={{ fontSize: 10.5 }}
                                >
                                  WA: {rowReminder.status === 'sent' ? 'Sent' : rowReminder.status === 'opened' ? 'Opened' : 'Pending'}
                                </span>
                              </div>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                            <div className="row-actions">
                              {!isPaid && (
                                <>
                                  <button type="button" className="btn btn-collect" title="Collect payment" onClick={() => setSelectedInstallment(i)}>
                                    Collect
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    title="Send WhatsApp Reminder"
                                    aria-label={`Send WhatsApp reminder to ${i.member_name}`}
                                    onClick={() => openReminderWhatsApp(i)}
                                  >
                                    <WhatsAppLogoIcon />
                                  </button>
                                </>
                              )}
                              {Number(i.paid_amount) > 0 && (
                                <>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    title="Edit Payment Details"
                                    aria-label={`Edit payment details for ${i.member_name} installment #${i.installment_number}`}
                                    onClick={() => setEditInstallment(i)}
                                  >
                                    <PencilIcon />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn-danger"
                                    title="Refund Installment"
                                    aria-label={`Refund ${i.member_name} installment #${i.installment_number}`}
                                    onClick={() => setRefundInstallment(i)}
                                  >
                                    <RotateCcwIcon />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="icon-btn"
                                title="View History"
                                aria-label={`View history for ${i.member_name} installment #${i.installment_number}`}
                                onClick={() => setHistoryInstallment(i)}
                              >
                                <EyeIcon />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="collections-mobile-list">
                {due.map((i) => {
                  const rem = Math.max(0, Number(i.due_amount) - Number(i.paid_amount));
                  const effectiveStatus = getEffectiveInstallmentStatus(i);
                  const isPaid = effectiveStatus === 'paid';
                  const instMonth = formatInstallmentMonth(i.due_date);
                  const rowReminder = (i.tickets || [i])
                    .map((tk) => findReminderForInstallment(reminderQueue, tk.id))
                    .find(Boolean);
                  const ticketSummary = formatTicketSummary(i);

  return (
                    <div key={i.id} className="collection-mobile-card">
                      <div className="collection-mobile-top">
                        <div>
                          <div className="collections-member-name">{i.member_name}</div>
                          <div className="collections-member-sub">
                            {i.member_code ? `${i.member_code}${i.member_phone ? ` · ${i.member_phone}` : ''}` : i.member_phone}
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                          <button
                            type="button"
                            className={`badge ${statusBadgeClass(effectiveStatus, isPaid)} badge-clickable`}
                            onClick={() => handleDueStatusChange(dueParams.filters.status === effectiveStatus ? '' : effectiveStatus)}
                            title={statusLabel(effectiveStatus, isPaid, t)}
                          >
                            {statusLabel(effectiveStatus, isPaid, t)}
                          </button>
                          {rowReminder && (
                            <span
                              className={`badge ${
                                rowReminder.status === 'sent'
                                  ? 'badge-success'
                                  : rowReminder.status === 'opened'
                                    ? 'badge-neutral'
                                    : 'badge-warning'
                              }`}
                              style={{ fontSize: 10.5 }}
                            >
                              WA: {rowReminder.status === 'sent' ? 'Sent' : rowReminder.status === 'opened' ? 'Opened' : 'Pending'}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="collection-mobile-meta">
                        <span>{i.group_name}{i.group_code ? ` (${i.group_code})` : ''} · {ticketSummary}</span>
                        <span>Inst #{i.installment_number}{instMonth ? ` (${instMonth})` : ''}</span>
                        <span>Due {formatDate(i.due_date)}</span>
                      </div>
                      <div className="collection-mobile-bottom">
                        <div className="collection-mobile-amount">
                          <span>Balance</span>
                          <strong>{formatCurrency(isPaid ? 0 : rem)}</strong>
                          <span style={{ fontSize: 11, color: 'var(--color-muted)' }}>
                            Amt {formatCurrency(i.due_amount)} · Paid {formatCurrency(i.paid_amount)}
                          </span>
                          {Number(i.winner_extra_amount || 0) > 0 && (
                            <span style={{ fontSize: 11, color: 'var(--color-muted)' }}>
                              incl. +{formatCurrency(i.winner_extra_amount)} winner extra
                            </span>
                          )}
                        </div>
                        <div className="row-actions">
                          {!isPaid && (
                            <>
                              <button type="button" className="btn btn-collect" title="Collect payment" onClick={() => setSelectedInstallment(i)}>
                                Collect
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title="Send WhatsApp Reminder"
                                aria-label={`Send WhatsApp reminder to ${i.member_name}`}
                                onClick={() => openReminderWhatsApp(i)}
                              >
                                <WhatsAppLogoIcon />
                              </button>
                            </>
                          )}
                          {Number(i.paid_amount) > 0 && (
                            <>
                              <button
                                type="button"
                                className="icon-btn"
                                title="Edit Payment Details"
                                aria-label={`Edit payment details for ${i.member_name} installment #${i.installment_number}`}
                                onClick={() => setEditInstallment(i)}
                              >
                                <PencilIcon />
                              </button>
                              <button
                                type="button"
                                className="icon-btn icon-btn-danger"
                                title="Refund Installment"
                                aria-label={`Refund ${i.member_name} installment #${i.installment_number}`}
                                onClick={() => setRefundInstallment(i)}
                              >
                                <RotateCcwIcon />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="icon-btn"
                            title="View History"
                            aria-label={`View history for ${i.member_name} installment #${i.installment_number}`}
                            onClick={() => setHistoryInstallment(i)}
                          >
                            <EyeIcon />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <Pagination
            compact
            page={duePagination.page}
            limit={duePagination.limit}
            totalRecords={duePagination.total_records}
            totalPages={duePagination.total_pages}
            onPageChange={dueParams.setPage}
            onLimitChange={dueParams.setLimit}
            disabled={dueLoading}
          />

          {reminderQueue.length > 0 && (
            <div className="card" style={{ marginTop: 16 }}>
              <div className="collections-card-top" style={{ marginBottom: 12 }}>
                <div className="collections-card-title">
                  <h3>Offline WhatsApp Reminder Queue</h3>
                  <span className="collections-count-pill">
                    {reminderQueue.filter((r) => r.status === 'pending').length} Pending ·{' '}
                    {reminderQueue.filter((r) => r.status === 'opened').length} Opened ·{' '}
                    {reminderQueue.filter((r) => r.status === 'sent').length} Sent
                  </span>
                </div>
                {reminderQueue.some((r) => r.status === 'sent') && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => clearSentReminders()}
                  >
                    Clear Sent
                  </button>
                )}
              </div>
              {!isOnline && (
                <div className="banner-warning" style={{ marginBottom: 12 }}>
                  Offline mode: Copy reminder messages now or open them in WhatsApp once reconnected.
                </div>
              )}
              <div className="table-wrap">
                <table className="collections-table">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Installment</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reminderQueue.map((r) => (
                      <tr key={r.uuid}>
                        <td>
                          <div className="collections-member-name">{r.member_name}</div>
                          <div className="collections-member-sub">{r.phone || '-'}</div>
                        </td>
                        <td>
                          <div className="collections-member-name">
                            {r.group_name ? `${r.group_name} #${r.ticket_number}` : `Inst #${r.installment_number}`}
                          </div>
                          <div className="collections-member-sub">
                            Inst #{r.installment_number}
                            {r.amount_due !== null && r.amount_due !== undefined ? ` · ${formatCurrency(r.amount_due)}` : ''}
                          </div>
                        </td>
                        <td>{r.template_title || r.template_key}</td>
                        <td>
                          <span
                            className={`badge ${
                              r.status === 'sent'
                                ? 'badge-success'
                                : r.status === 'opened'
                                  ? 'badge-neutral'
                                  : 'badge-warning'
                            }`}
                          >
                            {r.status === 'sent' ? 'Sent' : r.status === 'opened' ? 'Opened' : 'Pending'}
                          </span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleQueueCopy(r)}
                            >
                              {copiedReminderUuid === r.uuid ? 'Copied!' : 'Copy'}
                            </button>
                            {isOnline && r.status !== 'sent' && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => handleQueueOpenWhatsApp(r)}
                                disabled={!r.wa_link || busyReminderUuid === r.uuid}
                              >
                                Open WhatsApp
                              </button>
                            )}
                            {isOnline && r.status !== 'sent' && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => handleQueueMarkSent(r)}
                                disabled={busyReminderUuid === r.uuid}
                              >
                                Mark as Sent
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                setWhatsAppCtx({
                                  templateKey: r.template_key,
                                  context: { installment_id: r.installment_id },
                                  memberId: r.member_id,
                                  groupTicketId: r.group_ticket_id,
                                  queuedReminder: r,
                                })
                              }
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-outline btn-sm"
                              onClick={() => removeReminderFromQueue(r.uuid)}
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {activeView === 'history' && (
        <div className="card collections-main-card">
          <div className="collections-card-top">
            <div className="collections-card-title">
              <h3>{t('collections.transactionRecords')}</h3>
              {payPagination.total_records > 0 && (
                <span className="collections-count-pill">{payPagination.total_records}</span>
              )}
            </div>
            {hasHistoryFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => payParams.resetAll()}
              >
                {t('collections.clearFilters')}
              </button>
            )}
          </div>

          <div className="list-toolbar compact-form collections-toolbar">
            <div className="field list-toolbar-search">
              <label>{t('common.search')}</label>
              <input
                placeholder={t('collections.searchPlaceholder')}
                value={payParams.searchInput}
                onChange={(e) => payParams.setSearchInput(e.target.value)}
              />
            </div>

            <div className={`field list-toolbar-filter list-toolbar-group${selectedGroupId ? ' filter-active' : ''}`}>
              <label>{t('dashboard.group')}</label>
              <SearchableSelect
                value={selectedGroupId}
                onChange={handleGroupChange}
                options={groupOptions}
                placeholder={t('collections.allGroups')}
                searchPlaceholder={t('groups.searchPlaceholder')}
                emptyText={t('groups.noGroups')}
                ariaLabel={t('dashboard.group')}
              />
            </div>

            <div className={`field list-toolbar-filter${payParams.filters.payment_type ? ' filter-active' : ''}`}>
              <label>{t('dashboard.type')}</label>
              <select
                value={payParams.filters.payment_type}
                onChange={(e) => payParams.setFilter('payment_type', e.target.value)}
              >
                <option value="">{t('collections.allTypes')}</option>
                <option value="collection">{t('collections.collectionType')}</option>
                <option value="refund">{t('collections.refundType')}</option>
                <option value="prize">{t('collections.prizeType')}</option>
              </select>
            </div>

            <div className={`field list-toolbar-filter${payParams.filters.payment_mode ? ' filter-active' : ''}`}>
              <label>{t('common.mode')}</label>
              <select
                value={payParams.filters.payment_mode}
                onChange={(e) => payParams.setFilter('payment_mode', e.target.value)}
              >
                <option value="">{t('collections.allModes')}</option>
                <option value="cash">{t('common.cash')}</option>
                <option value="upi">{t('common.upi')}</option>
                <option value="bank_transfer">{t('common.bankTransfer')}</option>
                <option value="cheque">{t('common.cheque')}</option>
              </select>
            </div>

            <div className={`field list-toolbar-filter${payParams.filters.from_date ? ' filter-active' : ''}`}>
              <label>From Date</label>
              <input
                type="date"
                value={payParams.filters.from_date}
                onChange={(e) => payParams.setFilter('from_date', e.target.value)}
              />
            </div>

            <div className={`field list-toolbar-filter${payParams.filters.to_date ? ' filter-active' : ''}`}>
              <label>To Date</label>
              <input
                type="date"
                value={payParams.filters.to_date}
                onChange={(e) => payParams.setFilter('to_date', e.target.value)}
              />
            </div>
          </div>

          {payLoading ? (
            <div className="empty-state empty-state-compact">Loading transactions...</div>
          ) : payments.length === 0 ? (
            <div className="empty-state empty-state-compact">
              No collections recorded yet.
            </div>
          ) : (
            <>
              <div className="table-wrap collections-desktop-table">
                <table className="collections-table">
                  <thead>
                    <tr>
                      <th>{t('common.sno')}</th>
                      <SortableTh label="Receipt #" column="receipt_number" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} />
                      <th>Member</th>
                      <th>Group / Ticket</th>
                      <SortableTh label="Amount" column="amount" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} align="right" />
                      <SortableTh label="Mode" column="payment_mode" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} />
                      <SortableTh label="Date" column="payment_date" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} />
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p, idx) => (
                      <tr key={p.id}>
                        <td>{(payPagination.page - 1) * payPagination.limit + idx + 1}</td>
                        <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          <div>{p.receipt_number}</div>
                          <div style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--color-muted)' }}>
                            {p.payment_type === 'refund'
                              ? `Refund${p.refund_of_receipt_number ? ` · Against ${p.refund_of_receipt_number}` : ''}`
                              : p.payment_type === 'prize'
                                ? 'Prize Payout'
                                : 'Collection'}
                          </div>
                        </td>
                        <td>
                          <div className="collections-member-name">{p.member_name}</div>
                          {p.member_phone && (
                            <div className="collections-member-sub">{p.member_phone}</div>
                          )}
                        </td>
                        <td>
                          <div className="collections-member-name">{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</div>
                          {p.installment_number && (
                            <div className="collections-member-sub">Inst #{p.installment_number}</div>
                          )}
                        </td>
                        <td className="collections-amount-cell">
                          {p.payment_type === 'refund' ? `-${formatCurrency(p.amount)}` : formatCurrency(p.amount)}
                        </td>
                        <td>
                          <div>{formatModeLabel(p.payment_mode, t)}</div>
                          {p.payment_mode === 'cheque' && formatChequeSummary(p) && (
                            <div style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>
                              {formatChequeSummary(p)}
                            </div>
                          )}
                          {p.payment_mode !== 'cheque' && p.transaction_reference && (
                            <div style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>
                              Ref: {p.transaction_reference}
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(p.payment_date)}</td>
                        <td>
                          <span className={`badge ${paymentStatusBadgeClass(p)}`}>
                            {paymentStatusLabel(p)}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="row-actions">
                            <Link
                              className="icon-btn"
                              title="Receipt"
                              aria-label="View Receipt"
                              to={p.is_offline ? `/offline-receipts/${p.offline_uuid}` : `/payments/${p.id}/receipt`}
                              target="_blank"
                            >
                              <PrinterIcon />
                            </Link>

                            {!p.is_offline && isOwner && p.status === 'completed' && p.payment_type !== 'refund' && (
                              <button
                                type="button"
                                className="icon-btn icon-btn-danger"
                                title="Reverse Payment"
                                aria-label="Reverse Payment"
                                onClick={() =>
                                  setConfirmAction({
                                    type: 'reverse_payment',
                                    payment: p,
                                  })
                                }
                              >
                                <RotateCcwIcon />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="collections-mobile-list">
                {payments.map((p) => (
                  <div key={p.id} className="collection-mobile-card">
                    <div className="collection-mobile-top">
                      <div>
                        <div className="collections-member-name">{p.member_name}</div>
                        <div className="collections-member-sub">
                          {p.receipt_number} ·{' '}
                          {p.payment_type === 'refund'
                            ? `Refund${p.refund_of_receipt_number ? ` · Against ${p.refund_of_receipt_number}` : ''}`
                            : p.payment_type === 'prize'
                              ? 'Prize Payout'
                              : 'Collection'}
                        </div>
                      </div>
                      <span className={`badge ${paymentStatusBadgeClass(p)}`}>
                        {paymentStatusLabel(p)}
                      </span>
                    </div>
                    <div className="collection-mobile-meta">
                      <span>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</span>
                      <span>{formatModeLabel(p.payment_mode, t)}</span>
                      <span>{formatDate(p.payment_date)}</span>
                    </div>
                    <div className="collection-mobile-bottom">
                      <div className="collection-mobile-amount">
                        <span>{p.payment_type === 'refund' ? 'Refund' : 'Amount'}</span>
                        <strong>{p.payment_type === 'refund' ? `-${formatCurrency(p.amount)}` : formatCurrency(p.amount)}</strong>
                      </div>
                      <div className="row-actions">
                        <Link
                          className="icon-btn"
                          title="Receipt"
                          aria-label="View Receipt"
                          to={p.is_offline ? `/offline-receipts/${p.offline_uuid}` : `/payments/${p.id}/receipt`}
                          target="_blank"
                        >
                          <PrinterIcon />
                        </Link>
                        {!p.is_offline && isOwner && p.status === 'completed' && p.payment_type !== 'refund' && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="Reverse Payment"
                            aria-label="Reverse Payment"
                            onClick={() =>
                              setConfirmAction({
                                type: 'reverse_payment',
                                payment: p,
                              })
                            }
                          >
                            <RotateCcwIcon />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <Pagination
            compact
            page={payPagination.page}
            limit={payPagination.limit}
            totalRecords={payPagination.total_records}
            totalPages={payPagination.total_pages}
            onPageChange={payParams.setPage}
            onLimitChange={payParams.setLimit}
            disabled={payLoading}
          />
        </div>
      )}

      {selectedInstallment && (
        <PaymentModal
          installment={selectedInstallment}
          onClose={() => setSelectedInstallment(null)}
          onSaved={handleSaved}
        />
      )}

      {historyInstallment && (
        <InstallmentHistoryModal
          installment={historyInstallment}
          onClose={() => setHistoryInstallment(null)}
          onEdit={() => {
            const target = historyInstallment;
            setHistoryInstallment(null);
            setEditInstallment(target);
          }}
          onRefund={() => {
            const target = historyInstallment;
            setHistoryInstallment(null);
            setRefundInstallment(target);
          }}
        />
      )}

      {refundInstallment && (
        <InstallmentRefundModal
          installment={refundInstallment}
          onClose={() => setRefundInstallment(null)}
          onSaved={(refund) => {
            setRefundInstallment(null);
            setLastRefund(refund);
            loadAll();
          }}
        />
      )}

      {editInstallment && (
        <PaymentEditModal
          installment={editInstallment}
          onClose={() => setEditInstallment(null)}
          onSaved={(updated) => {
            setEditInstallment(null);
            setBannerSuccess(`Updated payment details for ${updated.receipt_number}.`);
            loadAll();
          }}
        />
      )}

      {whatsAppCtx && (
        <WhatsAppModal
          templateKey={whatsAppCtx.templateKey}
          context={whatsAppCtx.context}
          memberId={whatsAppCtx.memberId}
          groupTicketId={whatsAppCtx.groupTicketId}
          installment={whatsAppCtx.installment || null}
          queuedReminder={whatsAppCtx.queuedReminder || null}
          onClose={() => setWhatsAppCtx(null)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title="Reverse Payment"
          message={`Reverse payment ${confirmAction.payment.receipt_number || `#${confirmAction.payment.id}`} for ${confirmAction.payment.member_name} (${formatCurrency(
            confirmAction.payment.amount
          )})? This marks the receipt cancelled and restores the installment balance.`}
          confirmLabel="Reverse Payment"
          showReason
          requireReason
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
