import { useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatChequeSummary, formatCurrency, formatDate, formatPaymentMode } from '../utils/format';
import { useLanguage } from '../context/LanguageContext';
import ConfirmDialog from '../components/ConfirmDialog';
import MemberFormModal from '../components/MemberFormModal';
import PaymentModal from '../components/PaymentModal';
import TicketReplaceModal from '../components/TicketReplaceModal';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { getTicketReplaceEligibility } from '../utils/ticketReplace';
import {
  applyOutboxToMember,
  applyOutboxToMemberLedger,
  applyOutboxToMemberOptions,
  getActiveOutboxEntries,
  getOfflineMember,
} from '../offline/overlay';
import {
  isOfflineId,
  queueMemberDelete,
  queueMemberStatusChange,
  queuePaymentReverse,
  resolveSyncedMemberId,
} from '../offline/sync';
import { MembersIcon } from '../components/ThemeIcons';
import { PrinterIcon, RotateCcwIcon } from '../components/ActionIcons';

export default function MemberLedger() {
  const { t } = useLanguage();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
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
    defaultSortBy: 'payment_date',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { payment_type: '', payment_mode: '' },
  });

  const [member, setMember] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [payments, setPayments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [loadingLedger, setLoadingLedger] = useState(true);
  const [editMemberModal, setEditMemberModal] = useState(false);
  const [collectInstallment, setCollectInstallment] = useState(null);
  const [replaceTicket, setReplaceTicket] = useState(null);
  const [memberOptions, setMemberOptions] = useState([]);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [deleteBlockedNotice, setDeleteBlockedNotice] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);

  const queryStr = buildQuery();

  const loadMember = useCallback(async () => {
    const activeOutbox = await getActiveOutboxEntries();
    api
      .get('/members/options')
      .then((m) => setMemberOptions(applyOutboxToMemberOptions(m, activeOutbox)))
      .catch(() => setMemberOptions(applyOutboxToMemberOptions([], activeOutbox)));
    if (isOfflineId(id)) {
      const syncedId = await resolveSyncedMemberId(id);
      if (syncedId) {
        navigate(`/members/${syncedId}/ledger`, { replace: true });
        return;
      }
      const offMember = getOfflineMember(id, activeOutbox);
      if (!offMember) {
        setError('Offline customer not found or was deleted.');
        setMember(null);
        return;
      }
      setMember(offMember);
      return;
    }
    api
      .get(`/members/${id}`)
      .then((data) => {
        const overlaid = applyOutboxToMember(data, activeOutbox);
        if (!overlaid) {
          setError('Customer was deleted offline (pending sync).');
          setMember(null);
          return;
        }
        setMember(overlaid);
      })
      .catch((err) => setError(err.message));
  }, [id, navigate]);

  useEffect(() => {
    loadMember();
  }, [loadMember]);

  const loadLedger = useCallback(async () => {
    setLoadingLedger(true);
    setError('');
    if (isOfflineId(id)) {
      try {
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToMemberLedger(null, id, activeOutbox, filters, searchInput);
        setTickets(overlaid.tickets || []);
        setPayments(overlaid.payments?.items || []);
        setPagination(overlaid.payments?.pagination || { page: 1, limit, total_records: 0, total_pages: 1 });
        setCacheInfo({ fromCache: false, cachedAt: null });
      } catch (err) {
        setError(err.message);
      } finally {
        setLoadingLedger(false);
      }
      return;
    }
    api
      .getWithMeta(`/members/${id}/ledger?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToMemberLedger(data, id, activeOutbox, filters, searchInput);
        const payPage = overlaid.payments;
        if (payPage?.pagination?.total_pages > 0 && page > payPage.pagination.total_pages) {
          setPage(payPage.pagination.total_pages);
          return;
        }
        setTickets(overlaid.tickets || []);
        setPayments(payPage?.items || []);
        setPagination(payPage?.pagination || { page, limit, total_records: 0, total_pages: 0 });
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoadingLedger(false));
  }, [id, queryStr, page, limit, setPage]);

  useEffect(() => {
    loadLedger();
    const onSynced = () => {
      loadMember();
      loadLedger();
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [loadLedger, loadMember]);

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    const offlineOnly = isOfflineId(member.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (confirmAction.type === 'delete_member') {
      if (offlineOnly) {
        await queueMemberDelete(member, reason);
        navigate('/members');
        return;
      }
      try {
        await api.delete(`/members/${member.id}`, { reason });
        navigate('/members');
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueMemberDelete(member, reason);
          navigate('/members');
          return;
        }
        throw err;
      }
    }
    if (confirmAction.type === 'deactivate_member') {
      if (offlineOnly) {
        await queueMemberStatusChange(member, false, reason);
        setBannerSuccess(`Member "${member.name}" was deactivated (queued for sync).`);
        setConfirmAction(null);
        loadMember();
        return;
      }
      try {
        await api.post(`/members/${member.id}/deactivate`, { reason });
        setBannerSuccess(`Member "${member.name}" was deactivated.`);
        setConfirmAction(null);
        loadMember();
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueMemberStatusChange(member, false, reason);
          setBannerSuccess(`Member "${member.name}" was deactivated (queued for sync).`);
          setConfirmAction(null);
          loadMember();
          return;
        }
        throw err;
      }
    }
    if (confirmAction.type === 'activate_member') {
      if (offlineOnly) {
        await queueMemberStatusChange(member, true, reason);
        setBannerSuccess(`Member "${member.name}" was activated (queued for sync).`);
        setConfirmAction(null);
        loadMember();
        return;
      }
      try {
        await api.post(`/members/${member.id}/activate`, { reason });
        setBannerSuccess(`Member "${member.name}" was activated.`);
        setConfirmAction(null);
        loadMember();
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueMemberStatusChange(member, true, reason);
          setBannerSuccess(`Member "${member.name}" was activated (queued for sync).`);
          setConfirmAction(null);
          loadMember();
          return;
        }
        throw err;
      }
    }
    if (confirmAction.type === 'reverse_payment') {
      const p = confirmAction.payment;
      if (offlineOnly || isOfflineId(p.id)) {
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
      loadMember();
      loadLedger();
    }
  }

  if (error && !member) return <div className="banner-error">{error}</div>;
  if (!member) return <div className="empty-state">Loading...</div>;

  const isActive = Boolean(Number(member.is_active));
  const deleteBlockedReason = member.can_delete
    ? ''
    : member.delete_blocked_reason ||
      (member.has_active_participation
        ? 'Cannot permanently delete: member has active chit group participation or unpaid dues.'
        : 'Cannot permanently delete: member has chit, payment, auction, or dependent history. Deactivate the member instead.');

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <MembersIcon size={18} />
          </span>
          <h2>
            {member.name}&apos;s Ledger{' '}
            <span className={`badge ${isActive ? 'badge-success' : 'badge-neutral'}`}>
              {isActive ? 'Active' : 'Inactive'}
            </span>
          </h2>
        </div>
        <div className="table-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setEditMemberModal(true)}
          >
            Edit Customer
          </button>
          {isOwner && (
            member.can_delete ? (
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => setConfirmAction({ type: 'delete_member' })}
              >
                Delete Member
              </button>
            ) : (
              <span
                className="icon-btn-disabled-wrap"
                title={deleteBlockedReason}
                onClick={() => setDeleteBlockedNotice(deleteBlockedReason)}
              >
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  disabled
                  title={deleteBlockedReason}
                  aria-label={`Delete ${member.name} unavailable: ${deleteBlockedReason}`}
                >
                  Delete Member
                </button>
              </span>
            )
          )}
          {isOwner && !member.can_delete && member.can_deactivate && (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setConfirmAction({ type: 'deactivate_member' })}
            >
              Deactivate Member
            </button>
          )}
          {isOwner && !isActive && (
            <button
              type="button"
              className="btn btn-success-outline"
              onClick={() => setConfirmAction({ type: 'activate_member' })}
            >
              Activate Member
            </button>
          )}
          <Link to="/members" className="btn btn-secondary">
            Back to Members
          </Link>
        </div>
      </div>

      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}
      {deleteBlockedNotice && (
        <div
          className="banner-warning"
          role="status"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
        >
          <span>{deleteBlockedNotice}</span>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setDeleteBlockedNotice('')}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <strong>{member.member_code}</strong> · {member.phone} {member.email ? `· ${member.email}` : ''}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Tickets</h3>
        {tickets.length === 0 ? (
          <div className="empty-state">No tickets allocated yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Ticket #</th>
                  <th>Chit Value</th>
                  <th>Normal Monthly</th>
                  <th>Winner Extra</th>
                  <th>Monthly Payable</th>
                  <th>Total Due / Balance</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => {
                  const extra = Number(t.winner_extra_monthly_amount || 0);
                  const firstUnpaid = Array.isArray(t.installments)
                    ? t.installments.find((i) => Number(i.due_amount) - Number(i.paid_amount) > 0.009)
                    : null;
                  const payable = Number(firstUnpaid?.due_amount ?? t.current_monthly_payable ?? t.monthly_installment);
                  const replaceCheck = getTicketReplaceEligibility(
                    { ...t, member_id: t.member_id ?? member.id },
                    t.group_status,
                    member.id
                  );
                  return (
                    <tr key={t.id}>
                      <td>{t.group_name} ({t.group_code})</td>
                      <td>#{t.ticket_number}</td>
                      <td>{formatCurrency(t.chit_value)}</td>
                      <td>{formatCurrency(t.monthly_installment)}</td>
                      <td>{extra > 0 ? `+${formatCurrency(extra)}` : '-'}</td>
                      <td><strong>{formatCurrency(payable)}</strong></td>
                      <td>
                        <div>{formatCurrency(t.total_due ?? 0)}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>
                          Bal: {formatCurrency(t.balance_due ?? 0)}
                        </div>
                      </td>
                      <td>
                        <span className="badge">{t.status}</span>
                        {t.is_offline && (
                          <span className="badge badge-warning" style={{ marginLeft: 6, fontSize: 10 }}>
                            Pending Sync
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                          {Number(t.balance_due ?? 0) > 0.009 && firstUnpaid && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                setCollectInstallment({
                                  ...firstUnpaid,
                                  member_id: member.id,
                                  member_name: member.name,
                                  member_code: member.member_code,
                                  group_id: t.group_id,
                                  group_name: t.group_name,
                                  group_code: t.group_code,
                                  ticket_number: t.ticket_number,
                                  schedule: t.installments,
                                })
                              }
                            >
                              Collect
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={!replaceCheck.eligible}
                            title={replaceCheck.reason}
                            aria-label={
                              replaceCheck.eligible
                                ? `Replace member on ticket #${t.ticket_number}`
                                : `Replace unavailable: ${replaceCheck.reason}`
                            }
                            onClick={() => setReplaceTicket(t)}
                          >
                            Replace
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>Payment History</h3>

        <div className="list-toolbar compact-form">
          <div className="field list-toolbar-search">
            <label>Search</label>
            <input
              placeholder="Receipt #, reference, or group..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>Type</label>
            <select value={filters.payment_type} onChange={(e) => setFilter('payment_type', e.target.value)}>
              <option value="">All Types</option>
              <option value="collection">Collection</option>
              <option value="refund">Refund</option>
              <option value="prize">Prize</option>
            </select>
          </div>
          <div className="field list-toolbar-filter">
            <label>Mode</label>
            <select value={filters.payment_mode} onChange={(e) => setFilter('payment_mode', e.target.value)}>
              <option value="">All Modes</option>
              <option value="cash">{t('common.cash')}</option>
              <option value="upi">{t('common.upi')}</option>
              <option value="bank_transfer">{t('common.bankTransfer')}</option>
              <option value="cheque">{t('common.cheque')}</option>
            </select>
          </div>
        </div>

        {loadingLedger ? (
          <div className="empty-state">Loading payment history...</div>
        ) : payments.length === 0 ? (
          <div className="empty-state">No payments recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh label="Date" column="payment_date" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>Group / Ticket</th>
                  <SortableTh label="Type" column="payment_type" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label="Amount" column="amount" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label="Mode" column="payment_mode" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDate(p.payment_date)}</td>
                    <td>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</td>
                    <td>{p.payment_type}</td>
                    <td>{p.payment_type === 'refund' ? `-${formatCurrency(p.amount)}` : formatCurrency(p.amount)}</td>
                    <td>
                      <div>{formatPaymentMode(p.payment_mode, t)}</div>
                      {p.payment_mode === 'cheque' && formatChequeSummary(p) && (
                        <div style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>
                          {formatChequeSummary(p)}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          p.is_offline
                            ? 'badge-warning'
                            : p.display_status === 'Refunded' || p.display_status === 'Partially Refunded'
                              ? 'badge-warning'
                              : p.status === 'cancelled'
                                ? 'badge-danger'
                                : p.status === 'pending_approval' || p.status === 'pending'
                                  ? 'badge-pending'
                                  : 'badge-success'
                        }`}
                      >
                        {p.is_offline ? p.sync_status || 'Pending Sync' : p.display_status || (p.status === 'pending_approval' ? 'Pending' : p.status)}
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
                            onClick={() => setConfirmAction({ type: 'reverse_payment', payment: p })}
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
          page={pagination.page}
          limit={pagination.limit}
          totalRecords={pagination.total_records}
          totalPages={pagination.total_pages}
          onPageChange={setPage}
          onLimitChange={setLimit}
          disabled={loadingLedger}
        />
      </div>

      {editMemberModal && (
        <MemberFormModal
          member={member}
          onClose={() => setEditMemberModal(false)}
          onSaved={() => {
            setEditMemberModal(false);
            setBannerSuccess(`Customer "${member.name}" updated.`);
            loadMember();
          }}
        />
      )}

      {collectInstallment && (
        <PaymentModal
          installment={collectInstallment}
          onClose={() => setCollectInstallment(null)}
          onSaved={(res) => {
            setCollectInstallment(null);
            setBannerSuccess(
              res?.queued
                ? `Payment of ${formatCurrency(res.amount)} queued offline.`
                : `Payment of ${formatCurrency(res.batch_total ?? res.amount)} recorded.`
            );
            loadMember();
            loadLedger();
          }}
        />
      )}

      {replaceTicket && (
        <TicketReplaceModal
          group={{
            id: replaceTicket.group_id,
            name: replaceTicket.group_name,
            group_code: replaceTicket.group_code,
            status: replaceTicket.group_status || 'active',
          }}
          ticket={{
            ...replaceTicket,
            member_id: replaceTicket.member_id ?? member.id,
            member_name: member.name,
            member_code: member.member_code,
            member_phone: member.phone,
          }}
          members={memberOptions}
          onClose={() => setReplaceTicket(null)}
          onMemberCreated={(created) => {
            setMemberOptions((prev) => [created, ...prev.filter((m) => String(m.id) !== String(created.id))]);
          }}
          onReplaced={(msg) => {
            setReplaceTicket(null);
            setBannerSuccess(msg);
            loadMember();
            loadLedger();
          }}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete_member'
              ? 'Delete Member'
              : confirmAction.type === 'deactivate_member'
                ? 'Deactivate Member'
                : confirmAction.type === 'activate_member'
                  ? 'Activate Member'
                  : 'Reverse Payment'
          }
          message={
            confirmAction.type === 'delete_member'
              ? `Permanently delete member "${member.name}" (${member.member_code})?`
              : confirmAction.type === 'deactivate_member'
                ? `Deactivate member "${member.name}" (${member.member_code})? They will be hidden from active lists while keeping their financial history.`
                : confirmAction.type === 'activate_member'
                  ? `Reactivate member "${member.name}" (${member.member_code})?`
                  : `Reverse payment ${confirmAction.payment.receipt_number || `#${confirmAction.payment.id}`} of ${formatCurrency(confirmAction.payment.amount)}? This marks the transaction cancelled in audit history and restores any linked installment due.`
          }
          confirmLabel={
            confirmAction.type === 'delete_member'
              ? 'Delete Member'
              : confirmAction.type === 'deactivate_member'
                ? 'Deactivate'
                : confirmAction.type === 'activate_member'
                  ? 'Activate'
                  : 'Reverse Payment'
          }
          confirmVariant={confirmAction.type === 'activate_member' ? 'primary' : 'danger'}
          requireReason={confirmAction.type === 'reverse_payment'}
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
