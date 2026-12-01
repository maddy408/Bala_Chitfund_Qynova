import { Fragment, useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate } from '../utils/format';
import ConfirmDialog from '../components/ConfirmDialog';
import GroupFormModal from '../components/GroupFormModal';
import GroupMemberAssignModal from '../components/GroupMemberAssignModal';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GroupsIcon } from '../components/ThemeIcons';
import { EyeIcon, EyeOffIcon, LockIcon, PencilIcon, RotateCcwIcon, TrashIcon, UserPlusIcon } from '../components/ActionIcons';

export default function GroupDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const ticketParams = usePaginatedParams({
    prefix: 't_',
    defaultSortBy: 'ticket_number',
    defaultSortDir: 'asc',
    defaultLimit: 10,
    defaultFilters: { status: '' },
  });

  const [group, setGroup] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [ticketsPagination, setTicketsPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });

  const [members, setMembers] = useState([]);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [allocateForm, setAllocateForm] = useState({ member_id: '', ticket_number: '' });
  const [allocating, setAllocating] = useState(false);
  const [allocateError, setAllocateError] = useState('');
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showEditGroup, setShowEditGroup] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete_group'|'cancel_group'|'restore_group'|'delete_ticket', ticket? }

  const [expandedTicket, setExpandedTicket] = useState(null);
  const [instState, setInstState] = useState({
    items: [],
    pagination: { page: 1, limit: 10, total_records: 0, total_pages: 0 },
    loading: false,
  });
  const [instPage, setInstPage] = useState(1);
  const [instLimit, setInstLimit] = useState(10);

  const ticketQueryStr = ticketParams.buildQuery();

  const loadGroupAndOptions = useCallback(() => {
    Promise.all([api.get(`/groups/${id}`), api.get('/members/options')])
      .then(([g, m]) => {
        setGroup(g);
        setMembers(m);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  const loadTickets = useCallback(() => {
    setTicketsLoading(true);
    api
      .getWithMeta(`/groups/${id}/tickets?${ticketQueryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && ticketParams.page > data.pagination.total_pages) {
          ticketParams.setPage(data.pagination.total_pages);
          return;
        }
        setTickets(data.items || []);
        setTicketsPagination(data.pagination || { page: ticketParams.page, limit: ticketParams.limit, total_records: 0, total_pages: 0 });
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setTicketsLoading(false));
  }, [id, ticketQueryStr, ticketParams.page, ticketParams.limit, ticketParams.setPage]);

  const loadTicketInstallments = useCallback((ticketId, pageNum, limitNum) => {
    if (!ticketId) return;
    setInstState((prev) => ({ ...prev, loading: true }));
    api
      .get(`/groups/${id}/installments?group_ticket_id=${ticketId}&page=${pageNum}&limit=${limitNum}`)
      .then((data) => {
        setInstState({
          items: data.items || [],
          pagination: data.pagination || { page: pageNum, limit: limitNum, total_records: 0, total_pages: 0 },
          loading: false,
        });
      })
      .catch((err) => {
        setError(err.message);
        setInstState((prev) => ({ ...prev, loading: false }));
      });
  }, [id]);

  useEffect(loadGroupAndOptions, [loadGroupAndOptions]);
  useEffect(loadTickets, [loadTickets]);
  useEffect(() => {
    if (expandedTicket) {
      loadTicketInstallments(expandedTicket, instPage, instLimit);
    }
  }, [expandedTicket, instPage, instLimit, loadTicketInstallments]);

  async function handleAllocate(e) {
    e.preventDefault();
    setAllocateError('');
    setAllocating(true);
    try {
      await api.post(`/groups/${id}/tickets`, allocateForm);
      setAllocateForm({ member_id: '', ticket_number: '' });
      loadGroupAndOptions();
      loadTickets();
    } catch (err) {
      setAllocateError(err.message);
    } finally {
      setAllocating(false);
    }
  }

  function toggleExpand(ticketId) {
    if (expandedTicket === ticketId) {
      setExpandedTicket(null);
      return;
    }
    setInstPage(1);
    setExpandedTicket(ticketId);
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    if (confirmAction.type === 'delete_group') {
      await api.delete(`/groups/${id}`, { reason });
      navigate('/groups');
      return;
    }
    if (confirmAction.type === 'cancel_group') {
      await api.post(`/groups/${id}/cancel`, { reason });
      setBannerSuccess(`Chit group "${group.name}" was cancelled.`);
      setConfirmAction(null);
      loadGroupAndOptions();
      loadTickets();
      return;
    }
    if (confirmAction.type === 'restore_group') {
      await api.post(`/groups/${id}/restore`, { reason });
      setBannerSuccess(`Chit group "${group.name}" was restored to active.`);
      setConfirmAction(null);
      loadGroupAndOptions();
      loadTickets();
      return;
    }
    if (confirmAction.type === 'delete_ticket') {
      const t = confirmAction.ticket;
      await api.delete(`/groups/${id}/tickets/${t.id}`, { reason });
      if (expandedTicket === t.id) setExpandedTicket(null);
      setBannerSuccess(`Ticket #${t.ticket_number} (${t.member_name}) was removed.`);
      setConfirmAction(null);
      loadGroupAndOptions();
      loadTickets();
    }
  }

  if (error && !group) return <div className="banner-error">{error}</div>;
  if (!group) return <div className="empty-state">Loading...</div>;

  const allocatedCount = Number(group.allocated_tickets ?? ticketsPagination.total_records ?? 0);
  const remainingSlots = group.ticket_count - allocatedCount;

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <GroupsIcon size={18} />
          </span>
          <h2>
            {group.name} <span className="badge">{group.group_code}</span>{' '}
            <span className={`badge ${group.status === 'cancelled' ? 'badge-danger' : group.status === 'completed' ? 'badge-success' : ''}`}>
              {group.status}
            </span>
          </h2>
        </div>
        <div className="table-actions">
          {group.status === 'active' && remainingSlots > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => setShowAssignModal(true)}
            >
              <UserPlusIcon />
              <span>Add Members</span>
            </button>
          )}
          {group.status === 'active' && (
            <button
              type="button"
              className="icon-btn"
              title="Edit Group"
              aria-label="Edit Group"
              onClick={() => setShowEditGroup(true)}
            >
              <PencilIcon />
            </button>
          )}
          {isOwner && group.status === 'cancelled' && (
            <button
              type="button"
              className="icon-btn"
              title="Restore Group"
              aria-label="Restore Group"
              onClick={() => setConfirmAction({ type: 'restore_group' })}
            >
              <RotateCcwIcon />
            </button>
          )}
          {isOwner && group.can_delete && (
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              title="Delete Group"
              aria-label="Delete Group"
              onClick={() => setConfirmAction({ type: 'delete_group' })}
            >
              <TrashIcon />
            </button>
          )}
          {isOwner && !group.can_delete && group.can_cancel && (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setConfirmAction({ type: 'cancel_group' })}
            >
              Cancel Group
            </button>
          )}
          <Link to="/groups" className="btn btn-secondary">Back to Groups</Link>
        </div>
      </div>

      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="stat-grid">
        <Stat label="Chit Value" value={formatCurrency(group.chit_value)} />
        <Stat label="Monthly Installment" value={formatCurrency(group.monthly_installment)} />
        <Stat label="Duration" value={`${group.duration_months} months`} />
        <Stat label="Tickets Allocated" value={`${allocatedCount} / ${group.ticket_count}`} />
        <Stat label="Remaining Tickets" value={Math.max(0, remainingSlots)} />
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Assigned Members &amp; Tickets</h3>

          <div className="list-toolbar compact-form">
            <div className="field list-toolbar-search">
              <input
                placeholder="Search ticket #, member name or code..."
                value={ticketParams.searchInput}
                onChange={(e) => ticketParams.setSearchInput(e.target.value)}
              />
            </div>
            <div className="field list-toolbar-filter">
              <select
                value={ticketParams.filters.status}
                onChange={(e) => ticketParams.setFilter('status', e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="won">Won</option>
                <option value="completed">Completed</option>
              </select>
            </div>
          </div>

          {ticketsLoading ? (
            <div className="empty-state">Loading tickets...</div>
          ) : tickets.length === 0 ? (
            <div className="empty-state">No tickets found.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <SortableTh label="#" column="ticket_number" sortBy={ticketParams.sortBy} sortDir={ticketParams.sortDir} onSort={ticketParams.setSort} />
                    <SortableTh label="Member" column="member_name" sortBy={ticketParams.sortBy} sortDir={ticketParams.sortDir} onSort={ticketParams.setSort} />
                    <SortableTh label="Status" column="status" sortBy={ticketParams.sortBy} sortDir={ticketParams.sortDir} onSort={ticketParams.setSort} />
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => (
                    <Fragment key={t.id}>
                      <tr>
                        <td>#{t.ticket_number}</td>
                        <td>
                          <div><strong>{t.member_name}</strong> <span style={{ color: 'var(--color-muted)', fontSize: 12 }}>({t.member_code})</span></div>
                          {t.member_phone && <div style={{ color: 'var(--color-muted)', fontSize: 12 }}>{t.member_phone}</div>}
                        </td>
                        <td><span className="badge">{t.status}</span></td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              title={expandedTicket === t.id ? 'Hide Installments' : 'View Installments'}
                              aria-label={expandedTicket === t.id ? 'Hide Installments' : 'View Installments'}
                              onClick={() => toggleExpand(t.id)}
                            >
                              {expandedTicket === t.id ? <EyeOffIcon /> : <EyeIcon />}
                            </button>
                            {isOwner && t.can_delete && (
                              <button
                                type="button"
                                className="icon-btn icon-btn-danger"
                                title="Remove Ticket"
                                aria-label={`Remove ticket #${t.ticket_number}`}
                                onClick={() => setConfirmAction({ type: 'delete_ticket', ticket: t })}
                              >
                                <TrashIcon />
                              </button>
                            )}
                            {isOwner && !t.can_delete && (
                              <button
                                type="button"
                                className="icon-btn"
                                disabled
                                title="Cannot remove: ticket has recorded payments, auction bids, or dividends"
                                aria-label="Ticket locked due to financial or auction history"
                              >
                                <LockIcon />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {expandedTicket === t.id && (
                        <tr>
                          <td colSpan={4}>
                            <InstallmentMiniTable
                              rows={instState.items}
                              loading={instState.loading}
                              pagination={instState.pagination}
                              onPageChange={setInstPage}
                              onLimitChange={(newLim) => { setInstLimit(newLim); setInstPage(1); }}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            page={ticketsPagination.page}
            limit={ticketsPagination.limit}
            totalRecords={ticketsPagination.total_records}
            totalPages={ticketsPagination.total_pages}
            onPageChange={ticketParams.setPage}
            onLimitChange={ticketParams.setLimit}
            disabled={ticketsLoading}
            compact
          />
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>Allocate Ticket</h3>
            {group.status === 'active' && remainingSlots > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowAssignModal(true)}
              >
                + Add Members
              </button>
            )}
          </div>
          {group.status !== 'active' ? (
            <div className="empty-state">Tickets cannot be allocated to a {group.status} group.</div>
          ) : remainingSlots <= 0 ? (
            <div className="empty-state">All {group.ticket_count} tickets are allocated.</div>
          ) : (
            <form className="compact-form" onSubmit={handleAllocate}>
              {allocateError && <div className="banner-error">{allocateError}</div>}
              <div className="form-grid form-grid-2">
                <div className="field">
                  <label>Member *</label>
                  <select
                    value={allocateForm.member_id}
                    onChange={(e) => setAllocateForm((f) => ({ ...f, member_id: e.target.value }))}
                    required
                  >
                    <option value="">Select member...</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>{m.name} ({m.member_code})</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Ticket # (optional — auto)</label>
                  <input
                    type="number"
                    min={1}
                    max={group.ticket_count}
                    value={allocateForm.ticket_number}
                    onChange={(e) => setAllocateForm((f) => ({ ...f, ticket_number: e.target.value }))}
                  />
                </div>
              </div>
              <div className="form-actions">
                <button className="btn" type="submit" disabled={allocating}>
                  {allocating ? 'Allocating...' : 'Allocate Ticket'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {showAssignModal && group && (
        <GroupMemberAssignModal
          group={group}
          onClose={() => setShowAssignModal(false)}
          onSaved={(count) => {
            setShowAssignModal(false);
            setBannerSuccess(`Assigned ${count} member ticket(s) to "${group.name}".`);
            loadGroupAndOptions();
            loadTickets();
          }}
        />
      )}

      {showEditGroup && group && (
        <GroupFormModal
          group={group}
          onClose={() => setShowEditGroup(false)}
          onSaved={(saved) => {
            setShowEditGroup(false);
            setBannerSuccess(`Chit group "${saved.name}" updated.`);
            loadGroupAndOptions();
          }}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete_group'
              ? 'Delete Chit Group'
              : confirmAction.type === 'cancel_group'
                ? 'Cancel Chit Group'
                : confirmAction.type === 'restore_group'
                  ? 'Restore Chit Group'
                  : 'Remove Ticket Allocation'
          }
          message={
            confirmAction.type === 'delete_group'
              ? `Permanently delete chit group "${group.name}" (${group.group_code})?`
              : confirmAction.type === 'cancel_group'
                ? `Cancel chit group "${group.name}" (${group.group_code})? Any scheduled auctions will also be cancelled.`
                : confirmAction.type === 'restore_group'
                  ? `Restore cancelled chit group "${group.name}" (${group.group_code}) back to active status? Existing tickets and records will be preserved.`
                  : `Remove Ticket #${confirmAction.ticket.ticket_number} assigned to ${confirmAction.ticket.member_name} (${confirmAction.ticket.member_code}) and its unpaid installment schedule?`
          }
          confirmLabel={
            confirmAction.type === 'delete_group'
              ? 'Delete Group'
              : confirmAction.type === 'cancel_group'
                ? 'Cancel Group'
                : confirmAction.type === 'restore_group'
                  ? 'Restore Group'
                  : 'Remove Ticket'
          }
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}

function InstallmentMiniTable({ rows, loading, pagination, onPageChange, onLimitChange }) {
  if (loading) return <div className="empty-state">Loading schedule...</div>;
  if (rows.length === 0) return <div className="empty-state">No schedule found.</div>;
  return (
    <div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Due Date</th>
            <th>Due</th>
            <th>Paid</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id}>
              <td>{i.installment_number}</td>
              <td>{formatDate(i.due_date)}</td>
              <td>{formatCurrency(i.due_amount)}</td>
              <td>{formatCurrency(i.paid_amount)}</td>
              <td><span className="badge">{i.status}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination
        page={pagination.page}
        limit={pagination.limit}
        totalRecords={pagination.total_records}
        totalPages={pagination.total_pages}
        onPageChange={onPageChange}
        onLimitChange={onLimitChange}
        compact
      />
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="card stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
