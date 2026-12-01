import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate } from '../utils/format';
import {
  subscribeOutboxState,
  retryOutboxEntry,
  discardOutboxEntry,
  syncOutbox,
} from '../offline/sync';
import PaymentModal from '../components/PaymentModal';
import WhatsAppModal from '../components/WhatsAppModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { RupeeIcon } from '../components/ThemeIcons';
import { PrinterIcon, RotateCcwIcon, WhatsAppLogoIcon } from '../components/ActionIcons';

const MONTH_STATUS_FILTERS = [
  { value: '', label: 'All in Month' },
  { value: 'unpaid', label: 'All Unpaid' },
  { value: 'pending', label: 'Pending' },
  { value: 'partial', label: 'Partial' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid (Incl. Advance)' },
];

const OVERDUE_STATUS_FILTERS = [
  { value: '', label: 'All Overdue' },
  { value: 'overdue', label: 'Overdue Only' },
  { value: 'partial', label: 'Partially Paid' },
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

export default function Collections() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';

  const [activeTab, setActiveTab] = useState('month'); // 'month' | 'overdue' | 'history'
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
    defaultFilters: { payment_type: 'collection', payment_mode: '' },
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
  const [lastReceipt, setLastReceipt] = useState(null);
  const [whatsAppCtx, setWhatsAppCtx] = useState(null);
  const [outbox, setOutbox] = useState({ entries: [], pendingCount: 0, failedCount: 0 });
  const [retryAmounts, setRetryAmounts] = useState({});
  const [syncError, setSyncError] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);

  const dueQueryStr = dueParams.buildQuery();
  const payQueryStr = payParams.buildQuery();

  useEffect(() => {
    api.get('/groups/options').then(setGroups).catch(() => {});
  }, []);

  const loadDue = useCallback(() => {
    if (activeTab === 'history') return;
    setDueLoading(true);
    setError('');
    const viewParam = activeTab === 'overdue' ? 'overdue' : 'month';
    const monthParam = activeTab === 'month' ? `&month=${encodeURIComponent(selectedMonth)}` : '';
    api
      .getWithMeta(`/installments/due?${dueQueryStr}&view=${viewParam}${monthParam}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && dueParams.page > data.pagination.total_pages) {
          dueParams.setPage(data.pagination.total_pages);
          return;
        }
        setDue(data.items || []);
        if (data.summary) {
          setDueSummary(data.summary);
        }
        setDuePagination(data.pagination || { page: dueParams.page, limit: dueParams.limit, total_records: 0, total_pages: 0 });
        setDueCache({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setDueLoading(false));
  }, [activeTab, selectedMonth, dueQueryStr, dueParams.page, dueParams.limit, dueParams.setPage]);

  const loadPayments = useCallback(() => {
    setPayLoading(true);
    setError('');
    api
      .getWithMeta(`/payments?${payQueryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && payParams.page > data.pagination.total_pages) {
          payParams.setPage(data.pagination.total_pages);
          return;
        }
        setPayments(data.items || []);
        setPayPagination(data.pagination || { page: payParams.page, limit: payParams.limit, total_records: 0, total_pages: 0 });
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

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    if (nextTab === 'overdue') {
      if (['pending', 'paid', 'unpaid'].includes(dueParams.filters.status)) {
        dueParams.setFilter('status', '');
      } else {
        dueParams.setPage(1);
      }
    } else if (nextTab === 'month') {
      dueParams.setPage(1);
    }
  }

  function handleSaved(payment, meta = null) {
    const inst = meta?.installment || selectedInstallment;
    setSelectedInstallment(null);
    setLastReceipt(payment);
    if (!payment.queued) {
      loadAll();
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
      await api.post(`/payments/${p.id}/reverse`, { reason });
      setBannerSuccess(`Payment ${p.receipt_number || `#${p.id}`} (${formatCurrency(p.amount)}) was reversed.`);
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

  const isFromCache = dueCache.fromCache || payCache.fromCache;
  const cachedAt = dueCache.cachedAt || payCache.cachedAt;
  const isCurrentMonth = selectedMonth === currentMonthStr();
  const statusOptions = activeTab === 'overdue' ? OVERDUE_STATUS_FILTERS : MONTH_STATUS_FILTERS;

  return (
    <div className="collections-page">
      <div className="collections-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <RupeeIcon size={18} />
          </span>
          <h2>Collections</h2>
        </div>

        <div className="segmented-tabs" role="tablist" aria-label="Collections views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'month'}
            className={`segmented-tab ${activeTab === 'month' ? 'active' : ''}`}
            onClick={() => handleTabChange('month')}
          >
            This Month
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overdue'}
            className={`segmented-tab ${activeTab === 'overdue' ? 'active' : ''}`}
            onClick={() => handleTabChange('overdue')}
          >
            Overdue
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            className={`segmented-tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => handleTabChange('history')}
          >
            Payment History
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
                    <th>Status</th>
                    <th>Member / Group</th>
                    <th>Amount (₹)</th>
                    <th>Mode / Date</th>
                    <th>Details / Reason</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {outbox.entries.map((entry) => {
                    const isFailed = entry.status === 'failed';
                    const displayAmt = retryAmounts[entry.uuid] ?? String(entry.body.amount);
                    return (
                      <tr key={entry.uuid} className={isFailed ? 'row-danger' : 'row-warning'}>
                        <td>
                          <span className={`badge ${isFailed ? 'badge-danger' : 'badge-warning'}`}>
                            {isFailed ? 'Failed / Needs Attention' : 'Pending Sync'}
                          </span>
                        </td>
                        <td>
                          {entry.meta?.member_name || `Installment #${entry.body.installment_id}`}
                          {entry.meta?.group_name ? ` · ${entry.meta.group_name} #${entry.meta.ticket_number}` : ''}
                        </td>
                        <td>
                          {isFailed ? (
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
                        <td>{formatModeLabel(entry.body.payment_mode)} · {formatDate(entry.body.payment_date)}</td>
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
                          <Link to={`/offline-receipts/${entry.uuid}`} target="_blank" style={{ marginRight: 8 }}>
                            Receipt
                          </Link>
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

      {activeTab !== 'history' && (
        <>
          <div className="collections-summary-grid">
            <div className="collections-stat-card collections-stat-card--due">
              <div className="collections-stat-label">
                {activeTab === 'overdue' ? 'Total Overdue' : `Total Due · ${formatMonthHeading(selectedMonth)}`}
              </div>
              <div className="collections-stat-value">{formatCurrency(dueSummary.total_due)}</div>
            </div>
            <div className="collections-stat-card collections-stat-card--collected">
              <div className="collections-stat-label">Collected</div>
              <div className="collections-stat-value">{formatCurrency(dueSummary.collected)}</div>
            </div>
            <div className="collections-stat-card collections-stat-card--balance">
              <div className="collections-stat-label">Balance</div>
              <div className="collections-stat-value">{formatCurrency(dueSummary.balance)}</div>
            </div>
          </div>

          <div className="card collections-main-card">
            <div className="collections-card-top">
              <div className="collections-card-title">
                <h3>
                  {activeTab === 'overdue' ? 'Overdue Installments' : formatMonthHeading(selectedMonth)}
                </h3>
                {dueSummary.total_count > 0 && (
                  <span className="collections-count-pill">
                    {dueSummary.paid_count} / {dueSummary.total_count} paid
                  </span>
                )}
              </div>

              {activeTab === 'month' && (
                <div className="month-nav-controls" role="group" aria-label="Month navigation">
                  <button
                    type="button"
                    className="btn btn-secondary month-nav-btn"
                    onClick={() => { setSelectedMonth((m) => shiftMonth(m, -1)); dueParams.setPage(1); }}
                    title="Previous month"
                  >
                    &lsaquo; Prev
                  </button>
                  <input
                    type="month"
                    className="month-nav-input"
                    value={selectedMonth}
                    onChange={(e) => { if (e.target.value) { setSelectedMonth(e.target.value); dueParams.setPage(1); } }}
                    aria-label="Select Month and Year"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary month-nav-btn"
                    onClick={() => { setSelectedMonth((m) => shiftMonth(m, 1)); dueParams.setPage(1); }}
                    title="Next month"
                  >
                    Next &rsaquo;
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
              )}
            </div>

            <div className="list-toolbar compact-form collections-toolbar">
              <div className="field list-toolbar-search">
                <label>Search</label>
                <input
                  placeholder="Member name, phone, ticket or group..."
                  value={dueParams.searchInput}
                  onChange={(e) => dueParams.setSearchInput(e.target.value)}
                />
              </div>
              <div className="field list-toolbar-filter">
                <label>Status</label>
                <select value={dueParams.filters.status} onChange={(e) => dueParams.setFilter('status', e.target.value)}>
                  {statusOptions.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div className="field list-toolbar-filter">
                <label>Chit Group</label>
                <select value={dueParams.filters.group_id} onChange={(e) => dueParams.setFilter('group_id', e.target.value)}>
                  <option value="">All Groups</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name} ({g.group_code})</option>
                  ))}
                </select>
              </div>
            </div>

            {dueLoading ? (
              <div className="empty-state empty-state-compact">Loading installments...</div>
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
                <span>Nothing due for this view. All caught up!</span>
              </div>
            ) : (
              <>
                <div className="table-wrap collections-desktop-table">
                  <table className="collections-table">
                    <thead>
                      <tr>
                        <SortableTh label="Member" column="member_name" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                        <SortableTh label="Group / Ticket" column="group_name" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                        <SortableTh label="Installment" column="installment_number" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                        <SortableTh label="Due Date" column="due_date" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                        <SortableTh label="Remaining" column="due_amount" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} style={{ textAlign: 'right' }} />
                        <SortableTh label="Status" column="status" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {due.map((i) => {
                        const rem = Math.max(0, Number(i.due_amount) - Number(i.paid_amount));
                        const isPaid = i.status === 'paid' || rem <= 0;
                        const instMonth = formatInstallmentMonth(i.due_date);
                        return (
                          <tr key={i.id}>
                            <td>
                              <div className="collections-member-name">{i.member_name}</div>
                              <div className="collections-member-sub">{i.member_phone}</div>
                            </td>
                            <td>
                              <div className="collections-member-name">{i.group_name}</div>
                              <div className="collections-member-sub">Ticket #{i.ticket_number}</div>
                            </td>
                            <td>
                              <div className="collections-member-name">#{i.installment_number}</div>
                              {instMonth && <div className="collections-member-sub">{instMonth}</div>}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>{formatDate(i.due_date)}</td>
                            <td className="collections-amount-cell">
                              <div>{formatCurrency(isPaid ? 0 : rem)}</div>
                              {i.status === 'partial' && (
                                <div className="collections-amount-sub">of {formatCurrency(i.due_amount)}</div>
                              )}
                            </td>
                            <td>
                              <span className={`badge ${statusBadgeClass(i.status, isPaid)}`}>
                                {statusLabel(i.status, isPaid)}
                              </span>
                            </td>
                            <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                              {isPaid ? (
                                <span style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>Settled</span>
                              ) : (
                                <div className="row-actions">
                                  <button type="button" className="btn btn-collect" onClick={() => setSelectedInstallment(i)}>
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
                                </div>
                              )}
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
                            <div className="collections-member-sub">{i.member_phone}</div>
                          </div>
                          <span className={`badge ${statusBadgeClass(i.status, isPaid)}`}>
                            {statusLabel(i.status, isPaid)}
                          </span>
                        </div>
                        <div className="collection-mobile-meta">
                          <span>{i.group_name} #{i.ticket_number}</span>
                          <span>Inst #{i.installment_number}{instMonth ? ` (${instMonth})` : ''}</span>
                          <span>Due {formatDate(i.due_date)}</span>
                        </div>
                        <div className="collection-mobile-bottom">
                          <div className="collection-mobile-amount">
                            <span>Remaining</span>
                            <strong>{formatCurrency(isPaid ? 0 : rem)}</strong>
                          </div>
                          {isPaid ? (
                            <span style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>Settled</span>
                          ) : (
                            <div className="row-actions">
                              <button type="button" className="btn btn-collect" onClick={() => setSelectedInstallment(i)}>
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
                            </div>
                          )}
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
        </>
      )}

      {activeTab === 'history' && (
        <div className="card collections-main-card">
          <div className="collections-card-top">
            <div className="collections-card-title">
              <h3>Payment History</h3>
              {payPagination.total_records > 0 && (
                <span className="collections-count-pill">{payPagination.total_records} records</span>
              )}
            </div>
          </div>

          <div className="list-toolbar compact-form collections-toolbar">
            <div className="field list-toolbar-search">
              <label>Search</label>
              <input
                placeholder="Receipt #, member, group or reference..."
                value={payParams.searchInput}
                onChange={(e) => payParams.setSearchInput(e.target.value)}
              />
            </div>

            <div className="field list-toolbar-filter">
              <label>Transaction Type</label>
              <select
                value={payParams.filters.payment_type}
                onChange={(e) => payParams.setFilter('payment_type', e.target.value)}
              >
                <option value="collection">Collections</option>
                <option value="prize">Prize Payouts</option>
              </select>
            </div>

            <div className="field list-toolbar-filter">
              <label>Mode</label>
              <select
                value={payParams.filters.payment_mode}
                onChange={(e) => payParams.setFilter('payment_mode', e.target.value)}
              >
                <option value="">All Modes</option>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>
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
                      <SortableTh label="Receipt #" column="receipt_number" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} />
                      <th>Member</th>
                      <th>Group / Ticket</th>
                      <SortableTh label="Amount" column="amount" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} style={{ textAlign: 'right' }} />
                      <SortableTh label="Mode" column="payment_mode" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} />
                      <SortableTh label="Date" column="payment_date" sortBy={payParams.sortBy} sortDir={payParams.sortDir} onSort={payParams.setSort} />
                      <th>Status</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{p.receipt_number}</td>
                        <td>{p.member_name}</td>
                        <td>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</td>
                        <td className="collections-amount-cell">{formatCurrency(p.amount)}</td>
                        <td>{formatModeLabel(p.payment_mode)}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(p.payment_date)}</td>
                        <td>
                          <span className={`badge ${p.status === 'cancelled' ? 'badge-danger' : 'badge-success'}`}>
                            {p.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="row-actions">
                            <Link
                              className="icon-btn"
                              title="Receipt"
                              aria-label="View Receipt"
                              to={`/payments/${p.id}/receipt`}
                              target="_blank"
                            >
                              <PrinterIcon />
                            </Link>

                            {p.status === 'completed' && (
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

                            {isOwner && p.status === 'completed' && (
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
                        <div className="collections-member-sub">{p.receipt_number}</div>
                      </div>
                      <span className={`badge ${p.status === 'cancelled' ? 'badge-danger' : 'badge-success'}`}>
                        {p.status}
                      </span>
                    </div>
                    <div className="collection-mobile-meta">
                      <span>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</span>
                      <span>{formatModeLabel(p.payment_mode)}</span>
                      <span>{formatDate(p.payment_date)}</span>
                    </div>
                    <div className="collection-mobile-bottom">
                      <div className="collection-mobile-amount">
                        <span>Amount</span>
                        <strong>{formatCurrency(p.amount)}</strong>
                      </div>
                      <div className="row-actions">
                        <Link
                          className="icon-btn"
                          title="Receipt"
                          aria-label="View Receipt"
                          to={`/payments/${p.id}/receipt`}
                          target="_blank"
                        >
                          <PrinterIcon />
                        </Link>
                        {p.status === 'completed' && (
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
                        {isOwner && p.status === 'completed' && (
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
              ? `Discard failed offline transaction (${
                  confirmAction.entry.meta?.member_name ||
                  `Installment #${confirmAction.entry.body.installment_id}`
                }, ${formatCurrency(confirmAction.entry.body.amount)}) from the local queue? It will not be sent to the server.`
              : `Reverse payment ${
                  confirmAction.payment.receipt_number ||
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
