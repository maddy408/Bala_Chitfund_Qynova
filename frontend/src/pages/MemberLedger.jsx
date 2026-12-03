import { useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate } from '../utils/format';
import ConfirmDialog from '../components/ConfirmDialog';
import WhatsAppModal from '../components/WhatsAppModal';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { applyOutboxToMemberLedger, getActiveOutboxEntries } from '../offline/overlay';
import { MembersIcon } from '../components/ThemeIcons';
import { PrinterIcon, RotateCcwIcon, WhatsAppLogoIcon } from '../components/ActionIcons';

export default function MemberLedger() {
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
  const [whatsAppPayment, setWhatsAppPayment] = useState(null);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [deleteBlockedNotice, setDeleteBlockedNotice] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);

  const queryStr = buildQuery();

  const loadMember = useCallback(() => {
    api
      .get(`/members/${id}`)
      .then(setMember)
      .catch((err) => setError(err.message));
  }, [id]);

  useEffect(() => {
    loadMember();
  }, [loadMember]);

  const loadLedger = useCallback(() => {
    setLoadingLedger(true);
    setError('');
    api
      .getWithMeta(`/members/${id}/ledger?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToMemberLedger(data, id, activeOutbox, filters, '');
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
    if (confirmAction.type === 'delete_member') {
      await api.delete(`/members/${member.id}`, { reason });
      navigate('/members');
      return;
    }
    if (confirmAction.type === 'deactivate_member') {
      await api.post(`/members/${member.id}/deactivate`, { reason });
      setBannerSuccess(`Member "${member.name}" was deactivated.`);
      setConfirmAction(null);
      loadMember();
      return;
    }
    if (confirmAction.type === 'activate_member') {
      await api.post(`/members/${member.id}/activate`, { reason });
      setBannerSuccess(`Member "${member.name}" was activated.`);
      setConfirmAction(null);
      loadMember();
      return;
    }
    if (confirmAction.type === 'reverse_payment') {
      const p = confirmAction.payment;
      await api.post(`/payments/${p.id}/reverse`, { reason });
      setBannerSuccess(`Payment ${p.receipt_number || `#${p.id}`} (${formatCurrency(p.amount)}) was reversed.`);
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
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => {
                  const extra = Number(t.winner_extra_monthly_amount || 0);
                  const payable = Number(t.current_monthly_payable ?? t.monthly_installment);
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
                      <td><span className="badge">{t.status}</span></td>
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
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank_transfer">Bank Transfer</option>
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
                    <td>{p.payment_mode}</td>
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
                        {!p.is_offline && p.status === 'completed' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Send WhatsApp Message"
                            aria-label="Send WhatsApp Payment Confirmation"
                            onClick={() => setWhatsAppPayment(p)}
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

      {whatsAppPayment && (
        <WhatsAppModal
          templateKey="payment_confirmation"
          context={{ payment_id: whatsAppPayment.id }}
          memberId={member?.id}
          groupTicketId={whatsAppPayment.group_ticket_id || null}
          onClose={() => setWhatsAppPayment(null)}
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
