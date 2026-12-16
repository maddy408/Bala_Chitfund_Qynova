import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { formatCurrency, formatDate } from '../utils/format';
import { getActiveOutboxEntries } from '../offline/overlay';
import { applyOutboxToGroups } from '../offline/moduleOverlays';
import { isOfflineId, queueGroupDelete, queueGroupStatusChange } from '../offline/sync';
import GroupFormModal from '../components/GroupFormModal';
import GroupMemberAssignModal from '../components/GroupMemberAssignModal';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GroupsIcon } from '../components/ThemeIcons';
import { ChevronRightIcon, PencilIcon, RotateCcwIcon, TrashIcon, UserPlusIcon, XCircleIcon } from '../components/ActionIcons';

export default function ChitGroups() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useLanguage();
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
    defaultSortBy: 'created_at',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { status: '' },
  });

  const [groups, setGroups] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editGroup, setEditGroup] = useState(null);
  const [createdGroupPrompt, setCreatedGroupPrompt] = useState(null);
  const [assignGroup, setAssignGroup] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete'|'cancel', group }

  const queryStr = buildQuery();

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .getWithMeta(`/groups?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page, limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToGroups(
          data.items || [],
          basePagination,
          activeOutbox,
          searchInput,
          filters.status
        );
        if (overlaid.pagination?.total_pages > 0 && page > overlaid.pagination.total_pages) {
          setPage(overlaid.pagination.total_pages);
          return;
        }
        setGroups(overlaid.items || []);
        setPagination(overlaid.pagination || basePagination);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage, searchInput, filters.status]);

  useEffect(load, [load]);

  useEffect(() => {
    const onSynced = () => load();
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [load]);

  async function executeGroupAction(reason) {
    if (!confirmAction) return;
    const { type, group } = confirmAction;
    const offlineOnly = isOfflineId(group.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (type === 'delete') {
      if (offlineOnly) {
        const res = await queueGroupDelete(group, reason);
        setBannerSuccess(
          res.deletedLocally
            ? `Chit group "${group.name}" removed from offline queue.`
            : `Chit group "${group.name}" (${group.group_code}) deleted (queued for sync).`
        );
      } else {
        try {
          await api.delete(`/groups/${group.id}`, { reason });
          setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) was deleted.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueGroupDelete(group, reason);
            setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) deleted (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    } else if (type === 'cancel') {
      if (offlineOnly) {
        await queueGroupStatusChange(group, 'cancel', reason);
        setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) cancelled (queued for sync).`);
      } else {
        try {
          await api.post(`/groups/${group.id}/cancel`, { reason });
          setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) was cancelled.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueGroupStatusChange(group, 'cancel', reason);
            setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) cancelled (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    } else if (type === 'restore') {
      if (offlineOnly) {
        await queueGroupStatusChange(group, 'restore', reason);
        setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) restored (queued for sync).`);
      } else {
        try {
          await api.post(`/groups/${group.id}/restore`, { reason });
          setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) was restored to active.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueGroupStatusChange(group, 'restore', reason);
            setBannerSuccess(`Chit group "${group.name}" (${group.group_code}) restored (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    }
    setConfirmAction(null);
    load();
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <GroupsIcon size={18} />
          </span>
          <h2>{t('groups.title')}</h2>
        </div>
        <button className="btn" onClick={() => setShowModal(true)}>
          {t('groups.addGroup')}
        </button>
      </div>

      <div className="card compact-form" style={{ marginBottom: 16, padding: '12px 16px' }}>
        <div className="list-toolbar" style={{ marginBottom: 0 }}>
          <div className="field list-toolbar-search">
            <label>{t('common.search')}</label>
            <input
              placeholder={t('groups.searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('common.status')}</label>
            <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
              <option value="">{t('common.all')}</option>
              <option value="active">{t('common.active')}</option>
              <option value="completed">{t('groups.completed')}</option>
              <option value="cancelled">{t('groups.cancelled')}</option>
            </select>
          </div>
        </div>
      </div>

      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="card">
        {loading ? (
          <div className="empty-state">{t('common.loading')}</div>
        ) : groups.length === 0 ? (
          <div className="empty-state">{t('groups.noGroups')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.sno')}</th>
                  <SortableTh label={t('groups.groupCode')} column="group_code" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('groups.groupName')} column="name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('groups.chitValue')} column="chit_value" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>{t('groups.ticketCount')}</th>
                  <th>{t('groups.duration')}</th>
                  <SortableTh label={t('groups.startDate')} column="start_date" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('common.status')} column="status" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th style={{ textAlign: 'right' }}>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g, idx) => (
                  <tr
                    key={g.id}
                    className="clickable-row"
                    tabIndex={0}
                    onClick={() => navigate(`/groups/${g.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/groups/${g.id}`);
                      }
                    }}
                  >
                    <td>{(pagination.page - 1) * pagination.limit + idx + 1}</td>
                    <td>{g.group_code}</td>
                    <td>{g.name}</td>
                    <td>{formatCurrency(g.chit_value)}</td>
                    <td>{g.allocated_tickets} / {g.ticket_count}</td>
                    <td>{g.duration_months} months</td>
                    <td>{formatDate(g.start_date)}</td>
                    <td>
                      <span className={`badge ${g.status === 'cancelled' ? 'badge-danger' : g.status === 'completed' ? 'badge-success' : ''}`}>
                        {g.status}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div className="row-actions">
                        {g.status === 'active' && Number(g.allocated_tickets) < Number(g.ticket_count) && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Add Members"
                            aria-label={`Add members to ${g.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setAssignGroup(g);
                            }}
                          >
                            <UserPlusIcon />
                          </button>
                        )}
                        {g.status === 'active' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Edit Group"
                            aria-label={`Edit ${g.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditGroup(g);
                            }}
                          >
                            <PencilIcon />
                          </button>
                        )}
                        {isOwner && g.status === 'cancelled' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Restore Group"
                            aria-label={`Restore ${g.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmAction({ type: 'restore', group: g });
                            }}
                          >
                            <RotateCcwIcon />
                          </button>
                        )}
                        {isOwner && g.can_delete && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="Delete"
                            aria-label={`Delete ${g.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmAction({ type: 'delete', group: g });
                            }}
                          >
                            <TrashIcon />
                          </button>
                        )}
                        {isOwner && !g.can_delete && g.can_cancel && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="Cancel Group"
                            aria-label={`Cancel ${g.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmAction({ type: 'cancel', group: g });
                            }}
                          >
                            <XCircleIcon />
                          </button>
                        )}
                        <span className="row-chevron" aria-hidden="true">
                          <ChevronRightIcon />
                        </span>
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
          disabled={loading}
        />
      </div>

      {(showModal || editGroup) && (
        <GroupFormModal
          group={editGroup}
          onClose={() => { setShowModal(false); setEditGroup(null); }}
          onMembersChanged={load}
          onSaved={(savedGroup) => {
            const wasEdit = Boolean(editGroup);
            setShowModal(false);
            setEditGroup(null);
            load();
            if (wasEdit) {
              setBannerSuccess(`Chit group "${savedGroup.name}" updated.`);
            } else if (savedGroup) {
              const ticketCount = Number(savedGroup.ticket_count || 0);
              const allocatedCount = Number(savedGroup.allocated_tickets || 0);
              if (allocatedCount > 0) {
                setBannerSuccess(
                  `Chit group "${savedGroup.name}" (${savedGroup.group_code}) created with ${allocatedCount} of ${ticketCount} ticket(s) assigned.`
                );
              }
              if (ticketCount > 0 && allocatedCount < ticketCount) {
                setCreatedGroupPrompt(savedGroup);
              }
            }
          }}
        />
      )}

      {createdGroupPrompt && (
        <Modal
          title="Chit Group Created"
          onClose={() => setCreatedGroupPrompt(null)}
          width={460}
        >
          <div className="compact-form">
            <p style={{ margin: '0 0 12px', fontSize: 14 }}>
              <strong>{createdGroupPrompt.name}</strong> ({createdGroupPrompt.group_code}) has been created with{' '}
              <strong>{createdGroupPrompt.ticket_count}</strong> tickets. Would you like to add members now or later?
            </p>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setCreatedGroupPrompt(null)}
              >
                Add Members Later
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const target = createdGroupPrompt;
                  setCreatedGroupPrompt(null);
                  setAssignGroup(target);
                }}
              >
                Add Members Now
              </button>
            </div>
          </div>
        </Modal>
      )}

      {assignGroup && (
        <GroupMemberAssignModal
          group={assignGroup}
          onClose={() => setAssignGroup(null)}
          onSaved={(count) => {
            setAssignGroup(null);
            setBannerSuccess(`Assigned ${count} member ticket(s) to "${assignGroup.name}".`);
            load();
          }}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete'
              ? 'Delete Chit Group'
              : confirmAction.type === 'restore'
                ? 'Restore Chit Group'
                : 'Cancel Chit Group'
          }
          message={
            confirmAction.type === 'delete'
              ? `Permanently delete chit group "${confirmAction.group.name}" (${confirmAction.group.group_code})?`
              : confirmAction.type === 'restore'
                ? `Restore cancelled chit group "${confirmAction.group.name}" (${confirmAction.group.group_code}) back to active status? Existing tickets and records will be preserved.`
                : `Cancel chit group "${confirmAction.group.name}" (${confirmAction.group.group_code})? This marks the group and any scheduled auctions cancelled while preserving records.`
          }
          confirmLabel={
            confirmAction.type === 'delete'
              ? 'Delete Group'
              : confirmAction.type === 'restore'
                ? 'Restore Group'
                : 'Cancel Group'
          }
          onConfirm={executeGroupAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
