import { Fragment, useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  applyOutboxToGroupTickets,
  applyOutboxToInstallments,
  applyOutboxToMemberOptions,
  getActiveOutboxEntries,
} from '../offline/overlay';
import {
  applyOutboxToGroup,
  applyTicketMutationsToList,
  getOfflineGroup,
} from '../offline/moduleOverlays';
import {
  isOfflineId,
  queueGroupDelete,
  queueGroupStatusChange,
  queueTicketAllocation,
  queueTicketDelete,
  resolveSyncedGroupId,
} from '../offline/sync';
import { formatCurrency, formatDate } from '../utils/format';
import { addMonthsToDateStr, getLocalTodayStr } from '../utils/groupInstallments';
import ConfirmDialog from '../components/ConfirmDialog';
import GroupFormModal from '../components/GroupFormModal';
import GroupMemberAssignModal from '../components/GroupMemberAssignModal';
import TicketReplaceModal from '../components/TicketReplaceModal';
import TransferHistoryModal from '../components/TransferHistoryModal';
import { getTicketReplaceEligibility } from '../utils/ticketReplace';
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
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete_group'|'cancel_group'|'restore_group'|'delete_ticket', ticket? }
  const [replaceTicket, setReplaceTicket] = useState(null);
  const [showTransferHistory, setShowTransferHistory] = useState(false);

  const [expandedTicket, setExpandedTicket] = useState(null);
  const [instState, setInstState] = useState({
    items: [],
    pagination: { page: 1, limit: 10, total_records: 0, total_pages: 0 },
    loading: false,
  });
  const [instPage, setInstPage] = useState(1);
  const [instLimit, setInstLimit] = useState(10);

  const ticketQueryStr = ticketParams.buildQuery();

  const loadGroupAndOptions = useCallback(async () => {
    const activeOutbox = await getActiveOutboxEntries();
    if (isOfflineId(id)) {
      const syncedId = await resolveSyncedGroupId(id);
      if (syncedId) {
        navigate(`/groups/${syncedId}`, { replace: true });
        return;
      }
      const offGroup = getOfflineGroup(id, activeOutbox);
      if (!offGroup) {
        setError('Offline chit group not found or was deleted.');
        setGroup(null);
        return;
      }
      setGroup(offGroup);
      api
        .get('/members/options')
        .then((m) => setMembers(applyOutboxToMemberOptions(m, activeOutbox)))
        .catch(() => setMembers(applyOutboxToMemberOptions([], activeOutbox)));
      return;
    }
    Promise.all([api.get(`/groups/${id}`), api.get('/members/options')])
      .then(([g, m]) => {
        const overlaidGroup = applyOutboxToGroup(g, activeOutbox);
        if (!overlaidGroup) {
          setError('Chit group was deleted offline (pending sync).');
          setGroup(null);
          return;
        }
        setGroup(overlaidGroup);
        setMembers(applyOutboxToMemberOptions(m, activeOutbox));
      })
      .catch((err) => setError(err.message));
  }, [id, navigate]);

  const loadTickets = useCallback(async () => {
    setTicketsLoading(true);
    const activeOutbox = await getActiveOutboxEntries();
    if (isOfflineId(id)) {
      const basePagination = { page: ticketParams.page, limit: ticketParams.limit, total_records: 0, total_pages: 0 };
      const mutated = applyTicketMutationsToList([], basePagination, id, activeOutbox);
      const overlaid = applyOutboxToGroupTickets(mutated.items, mutated.pagination, id, activeOutbox, members);
      setTickets(overlaid.items || []);
      setTicketsPagination(overlaid.pagination || basePagination);
      setCacheInfo({ fromCache: false, cachedAt: null });
      setTicketsLoading(false);
      return;
    }
    api
      .getWithMeta(`/groups/${id}/tickets?${ticketQueryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        const basePagination = data.pagination || { page: ticketParams.page, limit: ticketParams.limit, total_records: 0, total_pages: 0 };
        const mutated = applyTicketMutationsToList(data.items || [], basePagination, id, activeOutbox);
        const overlaid = applyOutboxToGroupTickets(mutated.items, mutated.pagination, id, activeOutbox, members);
        if (overlaid.pagination?.total_pages > 0 && ticketParams.page > overlaid.pagination.total_pages) {
          ticketParams.setPage(overlaid.pagination.total_pages);
          return;
        }
        setTickets(overlaid.items || []);
        setTicketsPagination(overlaid.pagination || basePagination);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setTicketsLoading(false));
  }, [id, ticketQueryStr, ticketParams.page, ticketParams.limit, ticketParams.setPage, members]);

  const loadTicketInstallments = useCallback(async (ticketId, pageNum, limitNum) => {
    if (!ticketId) return;
    if (isOfflineId(ticketId) || isOfflineId(id)) {
      const ticketObj = tickets.find((t) => String(t.id) === String(ticketId));
      const duration = Math.max(1, Number(group?.duration_months || 1));
      const monthly = Number(group?.monthly_installment || 0);
      const startDate = group?.start_date || new Date().toISOString().slice(0, 10);
      const allInsts = [];
      const todayStr = getLocalTodayStr();
      for (let i = 1; i <= duration; i++) {
        const dueDate = addMonthsToDateStr(startDate, i - 1);
        let instId = `offline-inst-${ticketId}-${i}`;
        if (ticketObj?.offline_uuid) {
          if (String(ticketId).startsWith('offline-ticket-grp-')) {
            instId = `offline-inst-grp-${ticketObj.offline_uuid}-${ticketObj.ticket_number}-${i}`;
          } else if (String(ticketId) === `offline-ticket-${ticketObj.offline_uuid}`) {
            instId = `offline-inst-${ticketObj.offline_uuid}-${i}`;
          } else {
            instId = `offline-inst-${ticketObj.offline_uuid}-${ticketObj.ticket_number}-${i}`;
          }
        }
        allInsts.push({
          id: instId,
          group_ticket_id: ticketId,
          installment_number: i,
          due_date: dueDate,
          due_amount: monthly,
          paid_amount: 0,
          status: dueDate < todayStr ? 'overdue' : 'pending',
        });
      }
      const activeOutbox = await getActiveOutboxEntries();
      const overlaid = applyOutboxToInstallments(allInsts, null, activeOutbox, { groupId: id });
      const totalPages = Math.max(1, Math.ceil(overlaid.items.length / limitNum));
      const start = (pageNum - 1) * limitNum;
      setInstState({
        items: overlaid.items.slice(start, start + limitNum),
        pagination: { page: pageNum, limit: limitNum, total_records: overlaid.items.length, total_pages: totalPages },
        loading: false,
      });
      return;
    }
    setInstState((prev) => ({ ...prev, loading: true }));
    api
      .get(`/groups/${id}/installments?group_ticket_id=${ticketId}&page=${pageNum}&limit=${limitNum}`)
      .then(async (data) => {
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToInstallments(data.items || [], null, activeOutbox, { groupId: id });
        setInstState({
          items: overlaid.items || [],
          pagination: data.pagination || { page: pageNum, limit: limitNum, total_records: 0, total_pages: 0 },
          loading: false,
        });
      })
      .catch((err) => {
        setError(err.message);
        setInstState((prev) => ({ ...prev, loading: false }));
      });
  }, [id, group, tickets]);

  useEffect(() => {
    loadGroupAndOptions();
  }, [loadGroupAndOptions]);

  useEffect(() => {
    const onSynced = () => {
      loadGroupAndOptions();
      loadTickets();
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [loadGroupAndOptions, loadTickets]);
  useEffect(() => {
    loadTickets();
  }, [loadTickets]);
  useEffect(() => {
    if (expandedTicket) {
      loadTicketInstallments(expandedTicket, instPage, instLimit);
    }
  }, [expandedTicket, instPage, instLimit, loadTicketInstallments]);

  async function handleAllocate(e) {
    e.preventDefault();
    setAllocateError('');
    setAllocating(true);
    const selectedMember = members.find((m) => String(m.id) === String(allocateForm.member_id));
    const ticketMeta = {
      group_id: isOfflineId(id) ? id : Number(id),
      group_name: group?.name || '',
      group_code: group?.group_code || '',
      chit_value: group?.chit_value || 0,
      monthly_installment: group?.monthly_installment || 0,
      duration_months: group?.duration_months || 0,
      start_date: group?.start_date || '',
      member_name: selectedMember?.name || '',
      member_phone: selectedMember?.phone || '',
      ticket_number: allocateForm.ticket_number || (Number(group?.allocated_tickets || 0) + 1),
    };
    const offlineOnly = isOfflineId(id) || isOfflineId(allocateForm.member_id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueTicketAllocation(id, allocateForm, ticketMeta);
        setAllocateForm({ member_id: '', ticket_number: '' });
        setBannerSuccess('Ticket allocation queued offline for sync.');
        loadGroupAndOptions();
        loadTickets();
        return;
      }
      await api.post(`/groups/${id}/tickets`, allocateForm);
      setAllocateForm({ member_id: '', ticket_number: '' });
      loadGroupAndOptions();
      loadTickets();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueTicketAllocation(id, allocateForm, ticketMeta);
        setAllocateForm({ member_id: '', ticket_number: '' });
        setBannerSuccess('Ticket allocation queued offline for sync.');
        loadGroupAndOptions();
        loadTickets();
        return;
      }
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
    const offlineOnly = isOfflineId(id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (confirmAction.type === 'delete_group') {
      if (offlineOnly) {
        await queueGroupDelete(group, reason);
        navigate('/groups');
        return;
      }
      try {
        await api.delete(`/groups/${id}`, { reason });
        navigate('/groups');
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueGroupDelete(group, reason);
          navigate('/groups');
          return;
        }
        throw err;
      }
    }
    if (confirmAction.type === 'cancel_group') {
      if (offlineOnly) {
        await queueGroupStatusChange(group, 'cancel', reason);
        setBannerSuccess(`Chit group "${group.name}" cancelled (queued for sync).`);
      } else {
        try {
          await api.post(`/groups/${id}/cancel`, { reason });
          setBannerSuccess(`Chit group "${group.name}" was cancelled.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueGroupStatusChange(group, 'cancel', reason);
            setBannerSuccess(`Chit group "${group.name}" cancelled (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
      setConfirmAction(null);
      loadGroupAndOptions();
      loadTickets();
      return;
    }
    if (confirmAction.type === 'restore_group') {
      if (offlineOnly) {
        await queueGroupStatusChange(group, 'restore', reason);
        setBannerSuccess(`Chit group "${group.name}" restored (queued for sync).`);
      } else {
        try {
          await api.post(`/groups/${id}/restore`, { reason });
          setBannerSuccess(`Chit group "${group.name}" was restored to active.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueGroupStatusChange(group, 'restore', reason);
            setBannerSuccess(`Chit group "${group.name}" restored (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
      setConfirmAction(null);
      loadGroupAndOptions();
      loadTickets();
      return;
    }
    if (confirmAction.type === 'delete_ticket') {
      const t = confirmAction.ticket;
      if (offlineOnly || isOfflineId(t.id)) {
        await queueTicketDelete(id, t, reason);
        if (expandedTicket === t.id) setExpandedTicket(null);
        setBannerSuccess(`Ticket #${t.ticket_number} (${t.member_name}) removed (queued for sync).`);
        setConfirmAction(null);
        loadGroupAndOptions();
        loadTickets();
        return;
      }
      try {
        await api.delete(`/groups/${id}/tickets/${t.id}`, { reason });
        if (expandedTicket === t.id) setExpandedTicket(null);
        setBannerSuccess(`Ticket #${t.ticket_number} (${t.member_name}) was removed.`);
        setConfirmAction(null);
        loadGroupAndOptions();
        loadTickets();
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueTicketDelete(id, t, reason);
          if (expandedTicket === t.id) setExpandedTicket(null);
          setBannerSuccess(`Ticket #${t.ticket_number} (${t.member_name}) removed (queued for sync).`);
          setConfirmAction(null);
          loadGroupAndOptions();
          loadTickets();
          return;
        }
        throw err;
      }
    }
  }

  if (error && !group) return <div className="banner-error">{error}</div>;
  if (!group) return <div className="empty-state">Loading...</div>;

  const allocatedCount = Number(group.allocated_tickets ?? ticketsPagination.total_records ?? 0);
  const remainingSlots = Math.max(0, group.ticket_count - allocatedCount);
  const winnerExtra = Number(group.winner_extra_monthly_amount || 0);

  return (
    <div className="group-detail-page">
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

      {/* 4 Summary Cards */}
      <div className="group-summary-cards">
        <div className="card group-summary-card-item">
          <span className="group-summary-label">Chit Value</span>
          <span className="group-summary-value">{formatCurrency(group.chit_value)}</span>
        </div>
        <div className="card group-summary-card-item">
          <span className="group-summary-label">Monthly Installment</span>
          <span className="group-summary-value">{formatCurrency(group.monthly_installment)}</span>
        </div>
        <div className="card group-summary-card-item">
          <span className="group-summary-label">Duration</span>
          <span className="group-summary-value">{group.duration_months} months</span>
        </div>
        <div className="card group-summary-card-item">
          <span className="group-summary-label">Tickets Allocated</span>
          <span className="group-summary-value">
            {allocatedCount} / {group.ticket_count}
          </span>
        </div>
      </div>

      {/* Compact Financial Row */}
      <div className="group-financial-bar" aria-label="Financial Summary">
        <div className="group-financial-item">
          <span className="group-financial-label">Monthly Due Total</span>
          <strong className="group-financial-value">
            {formatCurrency(group.next_monthly_due_total || 0)}
          </strong>
        </div>
        <div className="group-financial-item">
          <span className="group-financial-label">Group Outstanding</span>
          <strong className="group-financial-value group-financial-outstanding">
            {formatCurrency(group.total_outstanding_amount || 0)}
          </strong>
        </div>
      </div>

      {/* Main Section: Assigned Members & Tickets */}
      <div className="card group-tickets-card">
        <div className="group-tickets-header">
          <h3>Assigned Members &amp; Tickets</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowTransferHistory(true)}
            >
              Transfer History
            </button>
            <span className="group-tickets-count">
              {ticketsPagination.total_records} {ticketsPagination.total_records === 1 ? 'ticket' : 'tickets'}
            </span>
          </div>
        </div>

        {group.status === 'active' && remainingSlots > 0 && (
          <form className="group-allocate-inline compact-form" onSubmit={handleAllocate}>
            {allocateError && <div className="banner-error">{allocateError}</div>}
            <div className="group-allocate-row">
              <div className="field group-allocate-member">
                <label>Quick Allocate Member *</label>
                <select
                  value={allocateForm.member_id}
                  onChange={(e) => setAllocateForm((f) => ({ ...f, member_id: e.target.value }))}
                  required
                >
                  <option value="">Select member...</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.member_code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field group-allocate-ticket">
                <label>Ticket # (auto)</label>
                <input
                  type="number"
                  min={1}
                  max={group.ticket_count}
                  placeholder="Auto"
                  value={allocateForm.ticket_number}
                  onChange={(e) => setAllocateForm((f) => ({ ...f, ticket_number: e.target.value }))}
                />
              </div>
              <div className="group-allocate-submit">
                <button className="btn" type="submit" disabled={allocating}>
                  {allocating ? 'Allocating...' : 'Allocate Ticket'}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="list-toolbar compact-form">
          <div className="field list-toolbar-search">
            <input
              placeholder="Search ticket #, member name, code or phone..."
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
            <table className="group-tickets-table">
              <thead>
                <tr>
                  <SortableTh
                    label="Ticket #"
                    column="ticket_number"
                    sortBy={ticketParams.sortBy}
                    sortDir={ticketParams.sortDir}
                    onSort={ticketParams.setSort}
                  />
                  <SortableTh
                    label="Member"
                    column="member_name"
                    sortBy={ticketParams.sortBy}
                    sortDir={ticketParams.sortDir}
                    onSort={ticketParams.setSort}
                  />
                  <th>Phone</th>
                  <SortableTh
                    label="Status"
                    column="status"
                    sortBy={ticketParams.sortBy}
                    sortDir={ticketParams.sortDir}
                    onSort={ticketParams.setSort}
                  />
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const seenMembers = new Set();
                  return tickets.map((t) => {
                    const multiCount = Number(t.member_tickets_in_group || 1);
                    const memberKey = String(t.member_id ?? t.member_code ?? t.member_name ?? t.id);
                    const isFirstMemberRow = !seenMembers.has(memberKey);
                    if (isFirstMemberRow) {
                      seenMembers.add(memberKey);
                    }
                    const showMultiBadge = multiCount > 1 && isFirstMemberRow;
                    return (
                    <Fragment key={t.id}>
                      <tr>
                        <td className="ticket-num-cell">#{t.ticket_number}</td>
                        <td>
                          <div className="ticket-member-cell">
                            <strong>{t.member_name}</strong>
                            <span className="ticket-member-code">{t.member_code}</span>
                            {showMultiBadge && (
                              <span
                                className="ticket-multi-badge"
                                title={`This member holds ${multiCount} tickets in this group`}
                              >
                                {multiCount} tickets
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="ticket-phone-cell">{t.member_phone || '—'}</td>
                        <td>
                          <span
                            className={`badge ${
                              t.status === 'won'
                                ? 'badge-warning'
                                : t.status === 'completed'
                                  ? 'badge-success'
                                  : ''
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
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
                            {(() => {
                              const replaceCheck = getTicketReplaceEligibility(t, group.status);
                              return (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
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
                              );
                            })()}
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
                          <td colSpan={5}>
                            <InstallmentMiniTable
                              rows={instState.items}
                              loading={instState.loading}
                              pagination={instState.pagination}
                              onPageChange={setInstPage}
                              onLimitChange={(newLim) => {
                                setInstLimit(newLim);
                                setInstPage(1);
                              }}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                });
                })()}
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

      {/* Collapsible Group Information */}
      <div className="collapsible-section group-info-section">
        <button
          type="button"
          className="collapsible-toggle"
          aria-expanded={showGroupInfo}
          onClick={() => setShowGroupInfo((prev) => !prev)}
        >
          <span className="collapsible-title">
            <span className={`collapsible-chevron ${showGroupInfo ? 'open' : ''}`}>
              ▸
            </span>
            Group Information
          </span>
        </button>

        {showGroupInfo && (
          <div className="collapsible-body group-info-body">
            <div className="group-info-grid">
              <div className="group-info-item">
                <span className="group-info-label">Winner Extra / Month</span>
                <strong className="group-info-value">
                  {winnerExtra > 0 ? formatCurrency(winnerExtra) : '₹0.00'}
                </strong>
              </div>
              <div className="group-info-item">
                <span className="group-info-label">Auction Day</span>
                <strong className="group-info-value">
                  {group.auction_day_of_month ? `Day ${group.auction_day_of_month}` : '—'}
                </strong>
              </div>
              <div className="group-info-item">
                <span className="group-info-label">Start Date</span>
                <strong className="group-info-value">
                  {group.start_date ? formatDate(group.start_date) : '—'}
                </strong>
              </div>
              {group.notes && (
                <div className="group-info-item group-info-notes">
                  <span className="group-info-label">Notes</span>
                  <span className="group-info-value">{group.notes}</span>
                </div>
              )}
            </div>
          </div>
        )}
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
          onMembersChanged={() => {
            loadGroupAndOptions();
            loadTickets();
          }}
          onSaved={(saved) => {
            setShowEditGroup(false);
            setBannerSuccess(`Chit group "${saved.name}" updated.`);
            loadGroupAndOptions();
            loadTickets();
          }}
        />
      )}

      {replaceTicket && (
        <TicketReplaceModal
          group={group}
          ticket={replaceTicket}
          members={members}
          onClose={() => setReplaceTicket(null)}
          onMemberCreated={(created) => {
            setMembers((prev) => [created, ...prev.filter((m) => String(m.id) !== String(created.id))]);
          }}
          onReplaced={(msg) => {
            setReplaceTicket(null);
            setBannerSuccess(msg);
            loadGroupAndOptions();
            loadTickets();
            if (expandedTicket === replaceTicket.id) {
              loadTicketInstallments(replaceTicket.id, instPage, instLimit);
            }
          }}
        />
      )}

      {showTransferHistory && (
        <TransferHistoryModal
          group={group}
          onClose={() => setShowTransferHistory(false)}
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
              <td>
                <div>{formatCurrency(i.due_amount)}</div>
                {Number(i.winner_extra_amount || 0) > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--color-muted)' }}>
                    incl. +{formatCurrency(i.winner_extra_amount)} winner extra
                  </div>
                )}
              </td>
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
