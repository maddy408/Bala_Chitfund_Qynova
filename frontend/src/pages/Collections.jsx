import { useEffect, useState, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { formatCurrency, formatDate } from '../utils/format';
import {
  subscribeOutboxState,
  retryOutboxEntry,
  discardOutboxEntry,
  syncOutbox,
  isOfflineId,
  queuePaymentReverse,
} from '../offline/sync';
import {
  applyOutboxToInstallments,
  applyOutboxToPayments,
  getActiveOutboxEntries,
  isRefundEntry,
} from '../offline/overlay';
import { applyOutboxToGroupOptions } from '../offline/moduleOverlays';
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
import { RupeeIcon } from '../components/ThemeIcons';
import { EyeIcon, PencilIcon, PrinterIcon, RotateCcwIcon, WhatsAppLogoIcon } from '../components/ActionIcons';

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

function statusBadgeClass(status, isPaid) {
  if (isPaid || status === 'paid') return 'badge-success';
  if (status === 'partial') return 'badge-warning';
  if (status === 'overdue') return 'badge-danger';
  return 'badge-pending';
}

function statusLabel(status, isPaid) {
  if (isPaid || status === 'paid') return 'Paid';
  if (status === 'partial') return 'Partial';
  if (status === 'overdue') return 'Overdue';
  return 'Pending';
}

function formatModeLabel(mode) {
  if (mode === 'upi') return 'UPI';
  if (mode === 'bank_transfer') return 'Bank Transfer';
  if (mode === 'cash') return 'Cash';
  return mode || '-';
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
    defaultFilters: { status: '', group_id: '' },
  });

  const payParams = usePaginatedParams({
    prefix: 'pay_',
    defaultSortBy: 'created_at',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { payment_type: '', payment_mode: '', group_id: '', from_date: '', to_date: '' },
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
  const [outbox, setOutbox] = useState({ entries: [], pendingCount: 0, failedCount: 0 });
  const [retryAmounts, setRetryAmounts] = useState({});
  const [syncError, setSyncError] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);

  const dueQueryStr = dueParams.buildQuery();
  const payQueryStr = payParams.buildQuery();

  useEffect(() => {
    Promise.all([api.get('/groups/options'), getActiveOutboxEntries()])
      .then(([g, activeOutbox]) => setGroups(applyOutboxToGroupOptions(g, activeOutbox)))
      .catch(() => { });
  }, []);

  const loadDue = useCallback(() => {
    setDueLoading(true);
    setError('');
    const monthParam = `&month=${encodeURIComponent(selectedMonth)}`;
    api
      .getWithMeta(`/installments/due?${dueQueryStr}&view=month${monthParam}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && dueParams.page > data.pagination.total_pages) {
          dueParams.setPage(data.pagination.total_pages);
          return;
        }
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToInstallments(data.items || [], data.summary || null, activeOutbox);
        const filteredItems =
          dueParams.filters.status === 'collected'
            ? overlaid.items.filter((item) => item.is_paid || item.status === 'paid' || item.status === 'partial')
            : overlaid.items;
        setDue(filteredItems);
        if (overlaid.summary) {
          setDueSummary(overlaid.summary);
        }
        setDuePagination(data.pagination || { page: dueParams.page, limit: dueParams.limit, total_records: 0, total_pages: 0 });
        setDueCache({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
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
        setPayments(overlaid.items);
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
    const unsubscribe = subscribeOutboxState(setOutbox);
    const onSynced = (e) => {
      const syncedCount = e?.detail?.syncedCount || 0;
      setLastReceipt((prev) => (prev?.queued ? null : prev));
      if (syncedCount > 0) {
        setBannerSuccess(`${syncedCount} queued offline payment${syncedCount > 1 ? 's' : ''} synced successfully.`);
      }
      loadAll();
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => {
      unsubscribe();
      window.removeEventListener('chitfund:outbox-synced', onSynced);
    };
  }, [loadAll]);

  function handleViewChange(nextView) {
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
    if (!payment.queued) {
      if (meta?.isPartial && inst) {
        setWhatsAppCtx({
          templateKey: 'partial_payment_reminder',
          context: { installment_id: payment.installment_id || inst.id },
          memberId: inst.member_id,
          groupTicketId: inst.group_ticket_id,
        });
      } else if (!meta && inst && Number(inst.due_amount) - Number(inst.paid_amount) - Number(payment.amount) > 0.009) {
        setWhatsAppCtx({
          templateKey: 'partial_payment_reminder',
          context: { installment_id: payment.installment_id || inst.id },
          memberId: inst.member_id,
          groupTicketId: inst.group_ticket_id,
        });
      } else if (payment.id) {
        setWhatsAppCtx({
          templateKey: 'payment_confirmation',
          context: { payment_id: payment.id },
          memberId: payment.member_id || inst?.member_id,
          groupTicketId: payment.group_ticket_id || inst?.group_ticket_id,
        });
      }
    }
  }

  async function handleRetry(entry) {
    setSyncError('');
    try {
      const customAmount = retryAmounts[entry.uuid];
      const nextAmt = customAmount !== undefined && customAmount !== String(entry.body.amount)
        ? customAmount
        : null;
      await retryOutboxEntry(entry.uuid, nextAmt);
      loadAll();
    } catch (err) {
      setSyncError(err.message || 'Retry failed');
    }
  }

  async function handleDiscard(entry) {
    setConfirmAction({ type: 'discard_outbox', entry });
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    if (confirmAction.type === 'discard_outbox') {
      await discardOutboxEntry(confirmAction.entry.uuid);
      setBannerSuccess('Discarded failed offline queue item.');
      setConfirmAction(null);
      return;
    }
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
    setWhatsAppCtx({
      templateKey:
        i.status === 'partial'
          ? 'partial_payment_reminder'
          : i.status === 'overdue'
            ? 'overdue_reminder'
            : 'due_reminder',
      context: { installment_id: i.id },
      memberId: i.member_id,
      groupTicketId: i.group_ticket_id,
    });
  }

  const groupOptions = useMemo(
    () => [
      { value: '', label: 'All Groups' },
      ...groups.map((g) => ({ value: String(g.id), label: `${g.name} (${g.group_code})` })),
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
  const scopeLabel = `${formatMonthHeading(selectedMonth)} · ${selectedGroupLabel}`;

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

  return (
    <div className="collections-page">
      <div className="collections-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <RupeeIcon size={18} />
          </span>
          <h2>{t('collections.title')}</h2>
        </div>

        <div className="month-nav-controls" role="group" aria-label="Month navigation">
          <button
            type="button"
            className="btn btn-secondary month-nav-btn"
            onClick={() => { setSelectedMonth((m) => shiftMonth(m, -1)); dueParams.setPage(1); }}
            title={t('common.prev')}
          >
            &lsaquo; {t('common.prev')}
          </button>
          <input
            type="month"
            className="month-nav-input"
            value={selectedMonth}
            onChange={(e) => { if (e.target.value) { setSelectedMonth(e.target.value); dueParams.setPage(1); } }}
            aria-label={t('collections.month')}
          />
          <button
            type="button"
            className="btn btn-secondary month-nav-btn"
            onClick={() => { setSelectedMonth((m) => shiftMonth(m, 1)); dueParams.setPage(1); }}
            title={t('common.next')}
          >
            {t('common.next')} &rsaquo;
          </button>
          <button
            type="button"
            className={`btn month-nav-btn ${isCurrentMonth ? 'btn-secondary' : ''}`}
            onClick={() => { setSelectedMonth(currentMonthStr()); dueParams.setPage(1); }}
            disabled={isCurrentMonth}
          >
            Today
          </button>
        </div>
      </div>

      <CachedDataBanner fromCache={isFromCache} cachedAt={cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      {lastReceipt && lastReceipt.queued && (
        <div className="banner-warning">
          You&apos;re offline — payment of {formatCurrency(lastReceipt.amount)} has been queued and will sync automatically once you&apos;re back online.{' '}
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
        <div className="banner-warning">
          You&apos;re offline — refund of {formatCurrency(lastRefund.amount)} has been queued and will sync automatically once you&apos;re back online.{' '}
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

      {outbox.entries.length > 0 && (
        <div className="card card-section" style={{ borderColor: outbox.failedCount > 0 ? 'var(--color-danger)' : 'var(--color-warning)' }}>
          <div className="card-header-bar">
            <h3 style={{ margin: 0 }}>
              Offline Sync Queue ({outbox.pendingCount} pending, {outbox.failedCount} failed)
            </h3>
            {outbox.pendingCount > 0 && navigator.onLine && (
              <button className="btn btn-secondary btn-sm" onClick={() => syncOutbox()}>
                Sync Pending Now
              </button>
            )}
          </div>
          <div className="card-section-body">
            {syncError && <div className="banner-error">{syncError}</div>}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('common.sno')}</th>
                    <th>Status</th>
                    <th>Member / Group</th>
                    <th>Amount (₹)</th>
                    <th>Mode / Date</th>
                    <th>Details / Reason</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {outbox.entries.map((entry, idx) => {
                    const isFailed = entry.status === 'failed';
                    const isPay = !entry.kind || entry.kind === 'collection' || entry.kind === 'refund';
                    const displayAmt = retryAmounts[entry.uuid] ?? String(entry.body?.amount ?? '');
                    const kindLabel =
                      entry.kind === 'member'
                        ? 'New Customer'
                        : entry.kind === 'member_update'
                          ? 'Edit Customer'
                          : entry.kind === 'member_activate'
                            ? 'Activate Customer'
                            : entry.kind === 'member_deactivate'
                              ? 'Deactivate Customer'
                              : entry.kind === 'member_delete'
                                ? 'Delete Customer'
                                : entry.kind === 'ticket_allocate' || entry.kind === 'ticket_allocate_bulk'
                                  ? 'Allocate Ticket'
                                  : isRefundEntry(entry)
                                    ? 'Refund'
                                    : 'Collection';
                    return (
                      <tr key={entry.uuid} className={isFailed ? 'row-danger' : 'row-warning'}>
                        <td>{idx + 1}</td>
                        <td>
                          <span className={`badge ${isFailed ? 'badge-danger' : 'badge-warning'}`}>
                            {isFailed ? 'Failed / Needs Attention' : 'Pending Sync'}
                          </span>
                        </td>
                        <td>
                          <strong>{kindLabel}</strong> ·{' '}
                          {entry.meta?.member_name || entry.meta?.name || entry.body?.name || (entry.body?.installment_id ? `Installment #${entry.body.installment_id}` : 'Record')}
                          {entry.meta?.group_name ? ` · ${entry.meta.group_name}${entry.meta?.ticket_number ? ` #${entry.meta.ticket_number}` : ''}` : ''}
                        </td>
                        <td>
                          {!isPay ? (
                            '—'
                          ) : isFailed ? (
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              style={{ width: 110, padding: '6px 8px' }}
                              value={displayAmt}
                              onChange={(e) => setRetryAmounts((m) => ({ ...m, [entry.uuid]: e.target.value }))}
                              aria-label="Adjusted retry amount"
                            />
                          ) : (
                            formatCurrency(entry.body.amount)
                          )}
                        </td>
                        <td>{isPay ? `${formatModeLabel(entry.body.payment_mode)} · ${formatDate(entry.body.payment_date)}` : formatDate(entry.created_at?.slice(0, 10))}</td>
                        <td style={{ fontSize: 13 }}>
                          {isFailed ? (
                            <span style={{ color: 'var(--color-danger)' }}>
                              {entry.error_message || 'Rejected by server'} (HTTP {entry.error_status})
                            </span>
                          ) : (
                            <span style={{ color: 'var(--color-muted)' }}>
                              {entry.error_message ? `Waiting (${entry.error_message})` : 'Queued locally'}
                            </span>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {isPay && (
                            <Link to={`/offline-receipts/${entry.uuid}`} target="_blank" style={{ marginRight: 8 }}>
                              Receipt
                            </Link>
                          )}
                          {isFailed && (
                            <>
                              <button className="btn btn-sm" style={{ marginRight: 6 }} onClick={() => handleRetry(entry)}>
                                Retry
                              </button>
                              <button className="btn btn-secondary btn-sm" onClick={() => handleDiscard(entry)}>
                                Discard
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <div className="collections-summary-grid">
        <div className="collections-stat-card collections-stat-card--due">
          <div className="collections-stat-label">{t('collections.totalDue')} &middot; {scopeLabel}</div>
          <div className="collections-stat-value">{formatCurrency(dueSummary.total_due)}</div>
        </div>
        <div className="collections-stat-card collections-stat-card--collected">
          <div className="collections-stat-label">{t('collections.collected')} &middot; {scopeLabel}</div>
          <div className="collections-stat-value">{formatCurrency(dueSummary.collected)}</div>
        </div>
        <div className="collections-stat-card collections-stat-card--balance">
          <div className="collections-stat-label">{t('collections.balance')} &middot; {scopeLabel}</div>
          <div className="collections-stat-value">{formatCurrency(dueSummary.balance)}</div>
        </div>
      </div>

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
              <select value={dueParams.filters.status} onChange={(e) => dueParams.setFilter('status', e.target.value)}>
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
                      const isPaid = i.status === 'paid' || rem <= 0;
                      const instMonth = formatInstallmentMonth(i.due_date);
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
                            <div className="collections-member-sub">Ticket #{i.ticket_number}</div>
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
                            <span className={`badge ${statusBadgeClass(i.status, isPaid)}`}>
                              {statusLabel(i.status, isPaid)}
                            </span>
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
                  const isPaid = i.status === 'paid' || rem <= 0;
                  const instMonth = formatInstallmentMonth(i.due_date);
                  return (
                    <div key={i.id} className="collection-mobile-card">
                      <div className="collection-mobile-top">
                        <div>
                          <div className="collections-member-name">{i.member_name}</div>
                          <div className="collections-member-sub">
                            {i.member_code ? `${i.member_code}${i.member_phone ? ` · ${i.member_phone}` : ''}` : i.member_phone}
                          </div>
                        </div>
                        <span className={`badge ${statusBadgeClass(i.status, isPaid)}`}>
                          {statusLabel(i.status, isPaid)}
                        </span>
                      </div>
                      <div className="collection-mobile-meta">
                        <span>{i.group_name}{i.group_code ? ` (${i.group_code})` : ''} #{i.ticket_number}</span>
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
        </div>
      )}

      {activeView === 'history' && (
        <div className="card collections-main-card">
          <div className="collections-card-top">
            <div className="collections-card-title">
              <h3>{t('collections.historyTab')}</h3>
              {payPagination.total_records > 0 && (
                <span className="collections-count-pill">{payPagination.total_records}</span>
              )}
            </div>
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

            <div className="field list-toolbar-filter list-toolbar-view">
              <label>{t('common.view')}</label>
              <select value={activeView} onChange={(e) => handleViewChange(e.target.value)}>
                {VIEW_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>{t(v.labelKey)}</option>
                ))}
              </select>
            </div>

            <div className="field list-toolbar-filter">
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

            <div className="field list-toolbar-filter">
              <label>{t('common.mode')}</label>
              <select
                value={payParams.filters.payment_mode}
                onChange={(e) => payParams.setFilter('payment_mode', e.target.value)}
              >
                <option value="">{t('collections.allModes')}</option>
                <option value="cash">{t('common.cash')}</option>
                <option value="upi">{t('common.upi')}</option>
                <option value="bank_transfer">{t('common.bankTransfer')}</option>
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
                        <td>{p.member_name}</td>
                        <td>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</td>
                        <td className="collections-amount-cell">
                          {p.payment_type === 'refund' ? `-${formatCurrency(p.amount)}` : formatCurrency(p.amount)}
                        </td>
                        <td>{formatModeLabel(p.payment_mode)}</td>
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

                            {!p.is_offline && p.status === 'completed' && p.payment_type === 'collection' && (
                              <button
                                type="button"
                                className="icon-btn"
                                title="Send WhatsApp Confirmation"
                                aria-label={`Send WhatsApp confirmation to ${p.member_name}`}
                                onClick={() =>
                                  setWhatsAppCtx({
                                    templateKey: 'payment_confirmation',
                                    context: { payment_id: p.id },
                                    memberId: p.member_id,
                                    groupTicketId: p.group_ticket_id,
                                  })
                                }
                              >
                                <WhatsAppLogoIcon />
                              </button>
                            )}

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
                      <span>{formatModeLabel(p.payment_mode)}</span>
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
                        {!p.is_offline && p.status === 'completed' && p.payment_type === 'collection' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Send WhatsApp Confirmation"
                            aria-label={`Send WhatsApp confirmation to ${p.member_name}`}
                            onClick={() =>
                              setWhatsAppCtx({
                                templateKey: 'payment_confirmation',
                                context: { payment_id: p.id },
                                memberId: p.member_id,
                                groupTicketId: p.group_ticket_id,
                              })
                            }
                          >
                            <WhatsAppLogoIcon />
                          </button>
                        )}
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
          onClose={() => setWhatsAppCtx(null)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'discard_outbox'
              ? 'Discard Offline Transaction'
              : 'Reverse Payment'
          }
          message={
            confirmAction.type === 'discard_outbox'
              ? `Discard failed offline transaction (${confirmAction.entry.meta?.member_name ||
              `Installment #${confirmAction.entry.body.installment_id}`
              }, ${formatCurrency(confirmAction.entry.body.amount)}) from the local queue? It will not be sent to the server.`
              : `Reverse payment ${confirmAction.payment.receipt_number ||
              `#${confirmAction.payment.id}`
              } for ${confirmAction.payment.member_name} (${formatCurrency(
                confirmAction.payment.amount
              )})? This marks the receipt cancelled and restores the installment balance.`
          }
          confirmLabel={
            confirmAction.type === 'discard_outbox'
              ? 'Discard'
              : 'Reverse Payment'
          }
          showReason={confirmAction.type === 'reverse_payment'}
          requireReason={confirmAction.type === 'reverse_payment'}
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
