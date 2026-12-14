import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { getActiveOutboxEntries } from '../offline/overlay';
import { applyOutboxToGroupOptions, applyOutboxToPrizePayments } from '../offline/moduleOverlays';
import {
  isOfflineId,
  queuePaymentReverse,
  queuePrizeApprove,
  queuePrizeRevokeApproval,
} from '../offline/sync';
import DisburseModal from '../components/DisburseModal';
import WhatsAppModal from '../components/WhatsAppModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GiftIcon } from '../components/ThemeIcons';
import { BanknoteIcon, PrinterIcon, RotateCcwIcon, WhatsAppLogoIcon, XCircleIcon } from '../components/ActionIcons';

const STATUS_LABEL_KEY = {
  pending_approval: 'prizes.pendingApproval',
  approved_pending_disbursement: 'prizes.approvedPending',
  partially_paid: 'prizes.partiallyPaid',
  disbursed: 'prizes.fullyPaid',
};

const STATUS_BADGE = {
  pending_approval: 'badge badge-neutral',
  approved_pending_disbursement: 'badge badge-warning',
  partially_paid: 'badge badge-warning',
  disbursed: 'badge badge-success',
};

export default function PrizePayments() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const {
    page,
    limit,
    searchInput,
    setSearchInput,
    sortBy,
    sortDir,
    filters,
    setPage,
    setLimit,
    setFilter,
    setSort,
    buildQuery,
  } = usePaginatedParams({
    defaultSortBy: 'finalized_at',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { workflow_status: '', group_id: '' },
  });

  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [disburseRow, setDisburseRow] = useState(null);
  const [notifyContext, setNotifyContext] = useState(null);
  const [expandedRows, setExpandedRows] = useState({});
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'revoke_approval'|'reverse_disbursement', row, payment? }

  const queryStr = buildQuery();

  const refreshGroups = useCallback(() => {
    Promise.all([api.get('/groups/options'), getActiveOutboxEntries()])
      .then(([g, activeOutbox]) => setGroups(applyOutboxToGroupOptions(g, activeOutbox)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshGroups();
    window.addEventListener('chitfund:outbox-synced', refreshGroups);
    return () => window.removeEventListener('chitfund:outbox-synced', refreshGroups);
  }, [refreshGroups]);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .getWithMeta(`/prize-payments?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page, limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToPrizePayments(
          data.items || [],
          basePagination,
          activeOutbox,
          filters,
          searchInput
        );
        if (overlaid.pagination?.total_pages > 0 && page > overlaid.pagination.total_pages) {
          setPage(overlaid.pagination.total_pages);
          return;
        }
        setRows(overlaid.items || []);
        setPagination(overlaid.pagination || basePagination);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage, filters, searchInput]);

  useEffect(load, [load]);

  useEffect(() => {
    const onSynced = () => load();
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [load]);

  async function handleApprove(row) {
    setActionError('');
    setBusyId(row.id);
    const offlineOnly = isOfflineId(row.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queuePrizeApprove(row.id, { group_name: row.group_name, winning_member_name: row.winning_member_name });
        setBannerSuccess(`Prize approved for ${row.winning_member_name} (queued for sync).`);
        load();
        return;
      }
      await api.post(`/prize-payments/${row.id}/approve`);
      load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queuePrizeApprove(row.id, { group_name: row.group_name, winning_member_name: row.winning_member_name });
        setBannerSuccess(`Prize approved for ${row.winning_member_name} (queued for sync).`);
        load();
        return;
      }
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    const { type, row, payment } = confirmAction;
    const offlineOnly = isOfflineId(row.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (type === 'revoke_approval') {
      if (offlineOnly) {
        await queuePrizeRevokeApproval(row.id, reason, { group_name: row.group_name });
        setBannerSuccess(`Prize approval for ${row.winning_member_name} revoked (queued for sync).`);
      } else {
        try {
          await api.post(`/prize-payments/${row.id}/revoke-approval`, { reason });
          setBannerSuccess(`Prize approval for ${row.winning_member_name} (${row.group_name} #${row.winning_ticket_number}) was revoked.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queuePrizeRevokeApproval(row.id, reason, { group_name: row.group_name });
            setBannerSuccess(`Prize approval for ${row.winning_member_name} revoked (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    } else if (type === 'reverse_disbursement') {
      const targetPaymentId = payment?.id ?? row.payment_id;
      const targetReceipt = payment?.receipt_number ?? row.receipt_number ?? '';
      const targetAmount = payment?.amount ?? row.last_paid_amount ?? row.paid_amount ?? row.prize_amount;
      if (offlineOnly || isOfflineId(targetPaymentId)) {
        await queuePaymentReverse({ id: targetPaymentId, receipt_number: targetReceipt, amount: targetAmount, payment_type: 'prize' }, reason);
        setBannerSuccess(`Prize disbursement ${targetReceipt} (${formatCurrency(targetAmount)}) reversed (queued for sync).`);
      } else {
        try {
          await api.post(`/payments/${targetPaymentId}/reverse`, { reason });
          setBannerSuccess(`Prize disbursement ${targetReceipt} (${formatCurrency(targetAmount)}) was reversed.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queuePaymentReverse({ id: targetPaymentId, receipt_number: targetReceipt, amount: targetAmount, payment_type: 'prize' }, reason);
            setBannerSuccess(`Prize disbursement ${targetReceipt} (${formatCurrency(targetAmount)}) reversed (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    }
    setConfirmAction(null);
    load();
  }

  function toggleExpanded(auctionId) {
    setExpandedRows((prev) => ({ ...prev, [auctionId]: !prev[auctionId] }));
  }

  function openWhatsAppForPayment(row, payment) {
    const isFullyPaid = Number(row.remaining_balance ?? 0) <= 0;
    const isLatest = payment && row.payment_id && Number(payment.id) === Number(row.payment_id);
    const useFullTemplate = isFullyPaid && (!payment || isLatest);
    setNotifyContext({
      auctionId: row.id,
      paymentId: payment?.id ?? row.payment_id ?? null,
      memberId: row.winning_member_id,
      groupTicketId: row.winning_ticket_id,
      templateKey: useFullTemplate ? 'prize_notification' : 'prize_partial_notification',
    });
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <GiftIcon size={18} />
          </span>
          <h2>Prize Payments</h2>
        </div>
      </div>

      <div className="card compact-form" style={{ marginBottom: 16, padding: '12px 16px' }}>
        <div className="list-toolbar" style={{ marginBottom: 0 }}>
          <div className="field list-toolbar-search">
            <label>{t('common.search')}</label>
            <input
              placeholder={t('prizes.searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('common.status')}</label>
            <select value={filters.workflow_status} onChange={(e) => setFilter('workflow_status', e.target.value)}>
              <option value="">{t('common.all')}</option>
              <option value="pending_approval">{t('prizes.pendingApproval')}</option>
              <option value="approved_pending_disbursement">{t('prizes.approvedPending')}</option>
              <option value="partially_paid">{t('prizes.partiallyPaid')}</option>
              <option value="disbursed">{t('prizes.fullyPaid')}</option>
            </select>
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('dashboard.group')}</label>
            <select value={filters.group_id} onChange={(e) => setFilter('group_id', e.target.value)}>
              <option value="">{t('collections.allGroups')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name} ({g.group_code})</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {actionError && <div className="banner-error">{actionError}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="card">
        {loading ? (
          <div className="empty-state">{t('common.loading')}</div>
        ) : rows.length === 0 ? (
          <div className="empty-state">{t('prizes.noPrizes')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.sno')}</th>
                  <SortableTh label={t('dashboard.group')} column="group_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('auctions.winner')} column="winning_member_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('prizes.netPrize')} column="prize_amount" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>{t('common.status')}</th>
                  <th>{t('collections.historyTab')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const payments = Array.isArray(r.payments) ? r.payments : [];
                  const isExpanded = Boolean(expandedRows[r.id]);
                  const paidAmount = Number(r.paid_amount ?? 0);
                  const remainingBalance = Number(r.remaining_balance ?? Math.max(0, Number(r.prize_amount || 0) - paidAmount));

                  return (
                    <>
                      <tr key={r.id}>
                        <td>{(pagination.page - 1) * pagination.limit + idx + 1}</td>
                        <td>{r.group_name} ({r.group_code}) #{r.winning_ticket_number}</td>
                        <td>{r.winning_member_name} ({r.winning_member_phone})</td>
                        <td>
                          <div><strong>{formatCurrency(r.prize_amount)}</strong></div>
                          <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                            Paid: {formatCurrency(paidAmount)} · Bal: <strong>{formatCurrency(remainingBalance)}</strong>
                          </div>
                        </td>
                        <td>
                          <span className={STATUS_BADGE[r.workflow_status] || 'badge'}>
                            {STATUS_LABEL_KEY[r.workflow_status] ? t(STATUS_LABEL_KEY[r.workflow_status]) : r.workflow_status}
                          </span>
                        </td>
                        <td>
                          {payments.length === 0 ? (
                            '-'
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <span>{r.receipt_number || `${payments.length} payment(s)`}</span>
                              <button
                                type="button"
                                className="btn-link"
                                style={{ fontSize: 12, padding: 0, textAlign: 'left', background: 'none', border: 'none', color: 'var(--color-primary)', cursor: 'pointer' }}
                                onClick={() => toggleExpanded(r.id)}
                              >
                                {isExpanded ? 'Hide' : 'View'} {payments.length} {payments.length === 1 ? 'transaction' : 'transactions'}
                              </button>
                            </div>
                          )}
                        </td>
                        <td>
                          {r.workflow_status === 'pending_approval' && (
                            user.role === 'owner' ? (
                              <button className="btn" disabled={busyId === r.id} onClick={() => handleApprove(r)}>
                                Approve
                              </button>
                            ) : (
                              <span style={{ color: 'var(--color-muted)', fontSize: 13 }}>Needs owner</span>
                            )
                          )}
                          {(r.workflow_status === 'approved_pending_disbursement' || r.workflow_status === 'partially_paid') && (
                            <div className="row-actions">
                              <button
                                type="button"
                                className="icon-btn"
                                title={r.workflow_status === 'partially_paid' ? 'Disburse Remaining / Partial Prize' : 'Disburse Prize'}
                                aria-label="Disburse Prize"
                                onClick={() => setDisburseRow(r)}
                              >
                                <BanknoteIcon />
                              </button>
                              {r.payment_id && (
                                <>
                                  <Link
                                    className="icon-btn"
                                    title="Latest Receipt"
                                    aria-label="View Latest Receipt"
                                    to={`/payments/${r.payment_id}/receipt`}
                                    target="_blank"
                                  >
                                    <PrinterIcon />
                                  </Link>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    title="Send WhatsApp Message"
                                    aria-label="Send WhatsApp Message"
                                    onClick={() => openWhatsAppForPayment(r, payments[payments.length - 1])}
                                  >
                                    <WhatsAppLogoIcon />
                                  </button>
                                </>
                              )}
                              {r.workflow_status === 'approved_pending_disbursement' && user.role === 'owner' && (
                                <button
                                  type="button"
                                  className="icon-btn icon-btn-danger"
                                  title="Revoke Approval"
                                  aria-label="Revoke Approval"
                                  onClick={() => setConfirmAction({ type: 'revoke_approval', row: r })}
                                >
                                  <XCircleIcon />
                                </button>
                              )}
                            </div>
                          )}
                          {r.workflow_status === 'disbursed' && (
                            <div className="row-actions">
                              <span>{formatDate(r.payment_date)} · {r.payment_mode}</span>
                              {r.payment_id && (
                                <Link
                                  className="icon-btn"
                                  title="Latest Receipt"
                                  aria-label="View Receipt"
                                  to={`/payments/${r.payment_id}/receipt`}
                                  target="_blank"
                                >
                                  <PrinterIcon />
                                </Link>
                              )}
                              <button
                                type="button"
                                className="icon-btn"
                                title="Send WhatsApp Message"
                                aria-label="Send WhatsApp Message"
                                onClick={() => openWhatsAppForPayment(r, payments[payments.length - 1])}
                              >
                                <WhatsAppLogoIcon />
                              </button>
                              {user.role === 'owner' && r.payment_id && payments.length === 1 && r.group_status !== 'completed' && (
                                <button
                                  type="button"
                                  className="icon-btn icon-btn-danger"
                                  title="Reverse Disbursement"
                                  aria-label="Reverse Disbursement"
                                  onClick={() => setConfirmAction({ type: 'reverse_disbursement', row: r, payment: payments[0] })}
                                >
                                  <RotateCcwIcon />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                      {isExpanded && payments.length > 0 && (
                        <tr key={`${r.id}-history`} style={{ background: 'var(--color-surface-subtle, #f8fafc)' }}>
                          <td colSpan={6} style={{ padding: '10px 16px' }}>
                            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>
                              Disbursement History — Computed Prize: {formatCurrency(r.prize_amount)} | Total Paid: {formatCurrency(paidAmount)} | Remaining Balance: {formatCurrency(remainingBalance)}
                            </div>
                            <table style={{ width: '100%', fontSize: 12.5 }}>
                              <thead>
                                <tr>
                                  <th>Receipt #</th>
                                  <th>Date</th>
                                  <th>Mode</th>
                                  <th>Reference</th>
                                  <th>Amount Disbursed</th>
                                  <th></th>
                                </tr>
                              </thead>
                              <tbody>
                                {payments.map((p) => (
                                  <tr key={p.id}>
                                    <td>{p.receipt_number || `#${p.id}`}</td>
                                    <td>{formatDate(p.payment_date)}</td>
                                    <td>{p.payment_mode}</td>
                                    <td>{p.transaction_reference || '-'}</td>
                                    <td><strong>{formatCurrency(p.amount)}</strong></td>
                                    <td>
                                      <div className="row-actions">
                                        <Link
                                          className="icon-btn"
                                          title="View Receipt"
                                          aria-label="View Receipt"
                                          to={`/payments/${p.id}/receipt`}
                                          target="_blank"
                                        >
                                          <PrinterIcon />
                                        </Link>
                                        <button
                                          type="button"
                                          className="icon-btn"
                                          title="Send WhatsApp Notification"
                                          aria-label="Send WhatsApp Notification"
                                          onClick={() => openWhatsAppForPayment(r, p)}
                                        >
                                          <WhatsAppLogoIcon />
                                        </button>
                                        {user.role === 'owner' && r.group_status !== 'completed' && (
                                          <button
                                            type="button"
                                            className="icon-btn icon-btn-danger"
                                            title="Reverse This Disbursement"
                                            aria-label="Reverse This Disbursement"
                                            onClick={() => setConfirmAction({ type: 'reverse_disbursement', row: r, payment: p })}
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
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={pagination.page}
          limit={pagination.limit}
          totalRecords={pagination.total_records}
          totalPages={pagination.total_pages}
          onPageChange={setPage}
          onLimitChange={setLimit}
          disabled={loading}
        />
      </div>

      {disburseRow && (
        <DisburseModal
          row={disburseRow}
          onClose={() => setDisburseRow(null)}
          onSaved={(payment) => {
            const disbursed = disburseRow;
            setDisburseRow(null);
            load();
            setNotifyContext({
              auctionId: disbursed.id,
              paymentId: payment?.id ?? null,
              memberId: disbursed.winning_member_id,
              groupTicketId: disbursed.winning_ticket_id,
              templateKey: payment?.is_fully_paid ? 'prize_notification' : 'prize_partial_notification',
            });
          }}
        />
      )}

      {notifyContext && (
        <WhatsAppModal
          templateKey={notifyContext.templateKey}
          context={{ auction_id: notifyContext.auctionId, payment_id: notifyContext.paymentId }}
          memberId={notifyContext.memberId}
          groupTicketId={notifyContext.groupTicketId}
          onClose={() => setNotifyContext(null)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.type === 'revoke_approval' ? 'Revoke Prize Approval' : 'Reverse Prize Disbursement'}
          message={
            confirmAction.type === 'revoke_approval'
              ? `Revoke owner approval for ${confirmAction.row.winning_member_name} (${confirmAction.row.group_name} #${confirmAction.row.winning_ticket_number}, ${formatCurrency(confirmAction.row.prize_amount)})?`
              : `Reverse prize disbursement ${confirmAction.payment?.receipt_number || confirmAction.row.receipt_number || ''} of ${formatCurrency(confirmAction.payment?.amount ?? confirmAction.row.last_paid_amount ?? confirmAction.row.paid_amount ?? confirmAction.row.prize_amount)} for ${confirmAction.row.winning_member_name}? The payment will be marked cancelled and the remaining prize balance will be updated.`
          }
          confirmLabel={confirmAction.type === 'revoke_approval' ? 'Revoke Approval' : 'Reverse Disbursement'}
          requireReason={confirmAction.type === 'reverse_disbursement'}
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
