import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import DisburseModal from '../components/DisburseModal';
import WhatsAppModal from '../components/WhatsAppModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GiftIcon } from '../components/ThemeIcons';
import { BanknoteIcon, PrinterIcon, RotateCcwIcon, WhatsAppLogoIcon, XCircleIcon } from '../components/ActionIcons';

const STATUS_LABEL = {
  pending_approval: 'Pending Owner Approval',
  approved_pending_disbursement: 'Approved — Awaiting Disbursement',
  disbursed: 'Disbursed',
};

export default function PrizePayments() {
  const { user } = useAuth();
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
  const [notifyRow, setNotifyRow] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'revoke_approval'|'reverse_disbursement', row }

  const queryStr = buildQuery();

  useEffect(() => {
    api.get('/groups/options').then(setGroups).catch(() => {});
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .getWithMeta(`/prize-payments?${queryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && page > data.pagination.total_pages) {
          setPage(data.pagination.total_pages);
          return;
        }
        setRows(data.items || []);
        setPagination(data.pagination || { page, limit, total_records: 0, total_pages: 0 });
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage]);

  useEffect(load, [load]);

  async function handleApprove(row) {
    setActionError('');
    setBusyId(row.id);
    try {
      await api.post(`/prize-payments/${row.id}/approve`);
      load();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    const { type, row } = confirmAction;
    if (type === 'revoke_approval') {
      await api.post(`/prize-payments/${row.id}/revoke-approval`, { reason });
      setBannerSuccess(`Prize approval for ${row.winning_member_name} (${row.group_name} #${row.winning_ticket_number}) was revoked.`);
    } else if (type === 'reverse_disbursement') {
      await api.post(`/payments/${row.payment_id}/reverse`, { reason });
      setBannerSuccess(`Prize disbursement ${row.receipt_number || ''} (${formatCurrency(row.paid_amount ?? row.prize_amount)}) was reversed.`);
    }
    setConfirmAction(null);
    load();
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
            <label>Search</label>
            <input
              placeholder="Search group, winner name, phone or receipt #..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>Workflow Status</label>
            <select value={filters.workflow_status} onChange={(e) => setFilter('workflow_status', e.target.value)}>
              <option value="">All Statuses</option>
              <option value="pending_approval">Pending Owner Approval</option>
              <option value="approved_pending_disbursement">Approved — Awaiting Disbursement</option>
              <option value="disbursed">Disbursed</option>
            </select>
          </div>
          <div className="field list-toolbar-filter">
            <label>Chit Group</label>
            <select value={filters.group_id} onChange={(e) => setFilter('group_id', e.target.value)}>
              <option value="">All Groups</option>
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
          <div className="empty-state">Loading...</div>
        ) : rows.length === 0 ? (
          <div className="empty-state">No auction winners awaiting prize payment yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh label="Group / Ticket" column="group_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label="Winner" column="winning_member_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label="Prize Amount" column="prize_amount" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>Status</th>
                  <th>Receipt</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.group_name} ({r.group_code}) #{r.winning_ticket_number}</td>
                    <td>{r.winning_member_name} ({r.winning_member_phone})</td>
                    <td>{formatCurrency(r.prize_amount)}</td>
                    <td><span className="badge">{STATUS_LABEL[r.workflow_status]}</span></td>
                    <td>{r.receipt_number || '-'}</td>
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
                      {r.workflow_status === 'approved_pending_disbursement' && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            title="Disburse Prize"
                            aria-label="Disburse Prize"
                            onClick={() => setDisburseRow(r)}
                          >
                            <BanknoteIcon />
                          </button>
                          {user.role === 'owner' && (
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
                              title="Receipt"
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
                            onClick={() => setNotifyRow(r)}
                          >
                            <WhatsAppLogoIcon />
                          </button>
                          {user.role === 'owner' && r.payment_id && r.group_status !== 'completed' && (
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              title="Reverse Disbursement"
                              aria-label="Reverse Disbursement"
                              onClick={() => setConfirmAction({ type: 'reverse_disbursement', row: r })}
                            >
                              <RotateCcwIcon />
                            </button>
                          )}
                        </div>
                      )}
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
          disabled={loading}
        />
      </div>

      {disburseRow && (
        <DisburseModal
          row={disburseRow}
          onClose={() => setDisburseRow(null)}
          onSaved={() => {
            const disbursed = disburseRow;
            setDisburseRow(null);
            load();
            setNotifyRow(disbursed);
          }}
        />
      )}

      {notifyRow && (
        <WhatsAppModal
          templateKey="prize_notification"
          context={{ auction_id: notifyRow.id }}
          memberId={notifyRow.winning_member_id}
          groupTicketId={notifyRow.winning_ticket_id}
          onClose={() => setNotifyRow(null)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.type === 'revoke_approval' ? 'Revoke Prize Approval' : 'Reverse Prize Disbursement'}
          message={
            confirmAction.type === 'revoke_approval'
              ? `Revoke owner approval for ${confirmAction.row.winning_member_name} (${confirmAction.row.group_name} #${confirmAction.row.winning_ticket_number}, ${formatCurrency(confirmAction.row.prize_amount)})?`
              : `Reverse prize disbursement ${confirmAction.row.receipt_number || ''} of ${formatCurrency(confirmAction.row.paid_amount ?? confirmAction.row.prize_amount)} for ${confirmAction.row.winning_member_name}? The payment will be marked cancelled and the auction will return to awaiting disbursement.`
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
