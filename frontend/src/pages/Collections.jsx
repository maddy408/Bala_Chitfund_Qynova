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

const STATUS_FILTERS = [
  { value: '', label: 'All in Month' },
  { value: 'unpaid', label: 'All Unpaid (Pending/Partial/Overdue)' },
  { value: 'overdue', label: 'Overdue Only' },
  { value: 'pending', label: 'Pending Only' },
  { value: 'partial', label: 'Partially Paid' },
  { value: 'paid', label: 'Paid (Incl. Advance)' },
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
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'reverse_payment'|'discard_outbox', payment?, entry? }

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
    const onSynced = () => loadAll();
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => {
      unsubscribe();
      window.removeEventListener('chitfund:outbox-synced', onSynced);
    };
  }, [loadAll]);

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

  const isFromCache = dueCache.fromCache || payCache.fromCache;
  const cachedAt = dueCache.cachedAt || payCache.cachedAt;

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <RupeeIcon size={18} />
          </span>
          <h2>Collections</h2>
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
          Payment of {formatCurrency(lastReceipt.amount)} recorded successfully.{' '}
          <Link to={`/payments/${lastReceipt.id}/receipt`} target="_blank">View / Print Receipt</Link>
        </div>
      )}

      {outbox.entries.length > 0 && (
        <div className="card card-section" style={{ marginBottom: 16, borderColor: outbox.failedCount > 0 ? 'var(--color-danger)' : 'var(--color-warning)' }}>
          <div className="card-header-bar">
            <h3 style={{ margin: 0 }}>
              Offline Sync Queue ({outbox.pendingCount} pending, {outbox.failedCount} failed)
            </h3>
            {outbox.pendingCount > 0 && navigator.onLine && (
              <button className="btn btn-secondary" onClick={() => syncOutbox()}>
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
                        <td>{entry.body.payment_mode} · {formatDate(entry.body.payment_date)}</td>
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
                              <button className="btn" style={{ marginRight: 6, padding: '6px 10px' }} onClick={() => handleRetry(entry)}>
                                Retry
                              </button>
                              <button className="btn btn-secondary" style={{ padding: '6px 10px' }} onClick={() => handleDiscard(entry)}>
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

      <div className="collections-tabs" style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'month' ? '' : 'btn-secondary'}`}
          onClick={() => { setActiveTab('month'); dueParams.setPage(1); }}
        >
          This Month
        </button>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'overdue' ? '' : 'btn-secondary'}`}
          onClick={() => { setActiveTab('overdue'); dueParams.setPage(1); }}
        >
          Overdue
        </button>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'history' ? '' : 'btn-secondary'}`}
          onClick={() => setActiveTab('history')}
        >
          Payment History
        </button>
      </div>

      {activeTab !== 'history' && (
        <>
          <div className="stat-grid" style={{ marginBottom: 14 }}>
            <div className="card stat-card">
              <div className="stat-label">{activeTab === 'overdue' ? 'Total Overdue' : `Total Due (${formatMonthHeading(selectedMonth)})`}</div>
              <div className="stat-value">{formatCurrency(dueSummary.total_due)}</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Collected</div>
              <div className="stat-value">{formatCurrency(dueSummary.collected)}</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Balance</div>
              <div className="stat-value">{formatCurrency(dueSummary.balance)}</div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>
                {activeTab === 'overdue' ? 'Overdue Installments' : `Installments — ${formatMonthHeading(selectedMonth)}`}
              </h3>
              {activeTab === 'month' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => { setSelectedMonth((m) => shiftMonth(m, -1)); dueParams.setPage(1); }}
                  >
                    Prev
                  </button>
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => { if (e.target.value) { setSelectedMonth(e.target.value); dueParams.setPage(1); } }}
                    aria-label="Select Month and Year"
                    style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 13 }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => { setSelectedMonth(currentMonthStr()); dueParams.setPage(1); }}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => { setSelectedMonth((m) => shiftMonth(m, 1)); dueParams.setPage(1); }}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>

        <div className="list-toolbar compact-form">
          <div className="field list-toolbar-search">
            <label>Search</label>
            <input
              placeholder="Search member, phone, code or group..."
              value={dueParams.searchInput}
              onChange={(e) => dueParams.setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>Status</label>
            <select value={dueParams.filters.status} onChange={(e) => dueParams.setFilter('status', e.target.value)}>
              {STATUS_FILTERS.map((s) => (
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
          <div className="empty-state empty-state-compact">Loading...</div>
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
            <span>Nothing due. All caught up!</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh label="Member" column="member_name" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                  <SortableTh label="Group / Ticket" column="group_name" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                  <SortableTh label="Installment #" column="installment_number" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                  <SortableTh label="Due Date" column="due_date" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                  <SortableTh label="Remaining" column="due_amount" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                  <SortableTh label="Status" column="status" sortBy={dueParams.sortBy} sortDir={dueParams.sortDir} onSort={dueParams.setSort} />
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {due.map((i) => {
                  const rem = Math.max(0, Number(i.due_amount) - Number(i.paid_amount));
                  const isPaid = i.status === 'paid' || rem <= 0;
                  return (
                    <tr key={i.id}>
                      <td>{i.member_name} ({i.member_phone})</td>
                      <td>{i.group_name} #{i.ticket_number}</td>
                      <td>{i.installment_number}</td>
                      <td>{formatDate(i.due_date)}</td>
                      <td>{formatCurrency(rem)}</td>
                      <td>
                        <span className={`badge ${isPaid ? 'badge-success' : i.status === 'overdue' ? 'badge-danger' : ''}`}>
                          {i.status}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {isPaid ? (
                          <span style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>Paid</span>
                        ) : (
                          <div className="row-actions">
                            <button className="btn btn-sm" onClick={() => setSelectedInstallment(i)}>
                              Collect
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Send WhatsApp Message"
                              aria-label={`Send WhatsApp reminder to ${i.member_name}`}
                              onClick={() =>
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
                                })
                              }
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
        )}

        <Pagination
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
<div className="card">
  <h3>Recent Collections &amp; Transactions</h3>

  <div className="list-toolbar compact-form">
    <div className="field list-toolbar-search">
      <label>Search</label>
      <input
        placeholder="Search receipt #, member, group or reference..."
        value={payParams.searchInput}
        onChange={(e) => payParams.setSearchInput(e.target.value)}
      />
    </div>

    <div className="field list-toolbar-filter">
      <label>Transaction Type</label>
      <select
        value={payParams.filters.payment_type}
        onChange={(e) =>
          payParams.setFilter('payment_type', e.target.value)
        }
      >
        <option value="collection">Collections</option>
        <option value="prize">Prize Payouts</option>
      </select>
    </div>

    <div className="field list-toolbar-filter">
      <label>Mode</label>
      <select
        value={payParams.filters.payment_mode}
        onChange={(e) =>
          payParams.setFilter('payment_mode', e.target.value)
        }
      >
        <option value="">All Modes</option>
        <option value="cash">Cash</option>
        <option value="upi">UPI</option>
        <option value="bank_transfer">Bank Transfer</option>
      </select>
    </div>
  </div>

  {payLoading ? (
    <div className="empty-state">Loading transactions...</div>
  ) : payments.length === 0 ? (
    <div className="empty-state">
      No collections recorded yet.
    </div>
  ) : (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <SortableTh
              label="Receipt #"
              column="receipt_number"
              sortBy={payParams.sortBy}
              sortDir={payParams.sortDir}
              onSort={payParams.setSort}
            />
            <th>Member</th>
            <th>Group / Ticket</th>
            <SortableTh
              label="Amount"
              column="amount"
              sortBy={payParams.sortBy}
              sortDir={payParams.sortDir}
              onSort={payParams.setSort}
            />
            <SortableTh
              label="Mode"
              column="payment_mode"
              sortBy={payParams.sortBy}
              sortDir={payParams.sortDir}
              onSort={payParams.setSort}
            />
            <SortableTh
              label="Date"
              column="payment_date"
              sortBy={payParams.sortBy}
              sortDir={payParams.sortDir}
              onSort={payParams.setSort}
            />
            <th>Status</th>
            <th className="collections-actions-heading">Actions</th>
          </tr>
        </thead>

        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td>{p.receipt_number}</td>
              <td>{p.member_name}</td>
              <td>
                {p.group_name
                  ? `${p.group_name} #${p.ticket_number}`
                  : '-'}
              </td>
              <td>{formatCurrency(p.amount)}</td>
              <td>{p.payment_mode}</td>
              <td>{formatDate(p.payment_date)}</td>
              <td>
                <span
                  className={`badge ${
                    p.status === 'cancelled'
                      ? 'badge-danger'
                      : 'badge-success'
                  }`}
                >
                  {p.status}
                </span>
              </td>
              <td>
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
                      title="Send WhatsApp Message"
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
  )}

  <Pagination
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
