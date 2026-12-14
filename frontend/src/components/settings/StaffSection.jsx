import { useEffect, useState, useCallback } from 'react';
import { api, ApiError } from '../../services/api';
import { getActiveOutboxEntries } from '../../offline/overlay';
import { applyOutboxToUsers } from '../../offline/moduleOverlays';
import { isOfflineId, queueStaffDelete, queueStaffStatusChange } from '../../offline/sync';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { MembersIcon, PlusIcon } from '../ThemeIcons';
import { PencilIcon, TrashIcon, UserCheckIcon, UserXIcon } from '../ActionIcons';
import SectionCard from './SectionCard';
import StaffFormModal from './StaffFormModal';
import ConfirmDialog from '../ConfirmDialog';
import Pagination from '../Pagination';
import SortableTh from '../SortableTh';
import CachedDataBanner from '../CachedDataBanner';
import { usePaginatedParams } from '../../hooks/usePaginatedParams';

export default function StaffSection() {
  const { user: currentUser } = useAuth();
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
    defaultSortBy: 'name',
    defaultSortDir: 'asc',
    defaultLimit: 10,
    defaultFilters: { role: '', status: '' },
  });

  const [users, setUsers] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [togglingId, setTogglingId] = useState(null);
  // undefined = closed, null = creating new staff, object = editing existing staff
  const [modalStaff, setModalStaff] = useState(undefined);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete'|'deactivate'|'activate', staff }

  const queryStr = buildQuery();

  const load = useCallback(() => {
    setLoading(true);
    api
      .getWithMeta(`/users?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page, limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToUsers(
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
        setUsers(overlaid.items || []);
        setPagination(overlaid.pagination || basePagination);
        setCacheInfo({ fromCache, cachedAt });
        setError('');
      })
      .catch((err) => setError(err.message || 'Failed to load staff accounts'))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage, filters, searchInput]);

  useEffect(load, [load]);

  useEffect(() => {
    const onSynced = () => load();
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [load]);

  async function handleToggleActive(staffMember) {
    const currentlyActive = Boolean(Number(staffMember.is_active));
    setConfirmAction({
      type: currentlyActive ? 'deactivate' : 'activate',
      staff: staffMember,
    });
  }

  async function executeStaffAction(reason) {
    if (!confirmAction) return;
    const { type, staff } = confirmAction;
    setError('');
    setTogglingId(staff.id);
    const offlineOnly = isOfflineId(staff.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (type === 'delete') {
        if (offlineOnly) {
          await queueStaffDelete(staff, reason);
          setBannerSuccess(`User "${staff.name}" (${staff.username}) deleted (queued for sync).`);
        } else {
          try {
            await api.delete(`/users/${staff.id}`, { reason });
            setBannerSuccess(`User "${staff.name}" (${staff.username}) was deleted.`);
          } catch (err) {
            if (err instanceof ApiError && err.status === 0) {
              await queueStaffDelete(staff, reason);
              setBannerSuccess(`User "${staff.name}" (${staff.username}) deleted (queued for sync).`);
            } else throw err;
          }
        }
      } else if (type === 'deactivate') {
        if (offlineOnly) {
          await queueStaffStatusChange(staff, false, reason);
          setBannerSuccess(`User "${staff.name}" (${staff.username}) deactivated (queued for sync).`);
        } else {
          try {
            await api.post(`/users/${staff.id}/deactivate`, { reason });
            setBannerSuccess(`User "${staff.name}" (${staff.username}) was deactivated.`);
          } catch (err) {
            if (err instanceof ApiError && err.status === 0) {
              await queueStaffStatusChange(staff, false, reason);
              setBannerSuccess(`User "${staff.name}" (${staff.username}) deactivated (queued for sync).`);
            } else throw err;
          }
        }
      } else if (type === 'activate') {
        if (offlineOnly) {
          await queueStaffStatusChange(staff, true, reason);
          setBannerSuccess(`User "${staff.name}" (${staff.username}) activated (queued for sync).`);
        } else {
          try {
            await api.post(`/users/${staff.id}/activate`, { reason });
            setBannerSuccess(`User "${staff.name}" (${staff.username}) was activated.`);
          } catch (err) {
            if (err instanceof ApiError && err.status === 0) {
              await queueStaffStatusChange(staff, true, reason);
              setBannerSuccess(`User "${staff.name}" (${staff.username}) activated (queued for sync).`);
            } else throw err;
          }
        }
      }
      setConfirmAction(null);
      load();
    } finally {
      setTogglingId(null);
    }
  }

  function handleSaved() {
    setModalStaff(undefined);
    load();
  }

  return (
    <SectionCard
      id="section-staff"
      title={t('staff.title')}
      description={t('staff.description')}
      icon={MembersIcon}
      action={
        <button
          type="button"
          className="btn btn-on-header"
          onClick={() => setModalStaff(null)}
        >
          <PlusIcon size={15} />
          <span>{t('staff.addStaff')}</span>
        </button>
      }
    >
      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="list-toolbar compact-form">
        <div className="field list-toolbar-search">
          <label>{t('common.search')}</label>
          <input
            placeholder={t('staff.searchPlaceholder')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <div className="field list-toolbar-filter">
          <label>{t('staff.role')}</label>
          <select value={filters.role} onChange={(e) => setFilter('role', e.target.value)}>
            <option value="">{t('staff.allRoles')}</option>
            <option value="owner">{t('staff.owner')}</option>
            <option value="staff">{t('staff.staff')}</option>
          </select>
        </div>
        <div className="field list-toolbar-filter">
          <label>{t('common.status')}</label>
          <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">{t('staff.allStatuses')}</option>
            <option value="active">{t('common.active')}</option>
            <option value="inactive">{t('common.inactive')}</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">{t('staff.loading')}</div>
      ) : users.length === 0 ? (
        <div className="empty-state">{t('staff.noStaff')}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('common.sno')}</th>
                <SortableTh label={t('staff.name')} column="name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                <SortableTh label={t('staff.username')} column="username" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                <SortableTh label={t('staff.role')} column="role" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                <SortableTh label={t('common.status')} column="is_active" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                <th style={{ textAlign: 'right' }}>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u, idx) => {
                const isSelf = Number(u.id) === Number(currentUser?.id);
                const isActive = Boolean(Number(u.is_active));
                const isOwner = u.role === 'owner';
                const isBusy = togglingId === u.id;

                return (
                  <tr key={u.id}>
                    <td>{(pagination.page - 1) * pagination.limit + idx + 1}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 600 }}>{u.name}</span>
                        {isSelf && <span className="badge">{t('staff.you')}</span>}
                      </div>
                    </td>
                    <td>
                      <code>{u.username}</code>
                    </td>
                    <td>
                      <span className={`badge ${isOwner ? 'badge-owner' : 'badge-staff'}`}>
                        {isOwner ? t('staff.owner') : t('staff.staff')}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge badge-with-dot ${isActive ? 'badge-success' : 'badge-neutral'}`}
                      >
                        <span className="badge-dot" aria-hidden="true" />
                        {isActive ? t('common.active') : t('common.inactive')}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title={t('staff.editUser')}
                          aria-label={`Edit ${u.full_name}`}
                          onClick={() => setModalStaff(u)}
                        >
                          <PencilIcon />
                        </button>
                        <button
                          type="button"
                          className={`icon-btn ${isActive ? 'icon-btn-danger' : ''}`}
                          disabled={isSelf || isBusy || (isActive && Boolean(u.is_last_active_owner))}
                          title={
                            isSelf
                              ? 'You cannot deactivate your own account'
                              : isActive && u.is_last_active_owner
                                ? 'Cannot deactivate the last active owner'
                                : isActive
                                  ? 'Deactivate User'
                                  : 'Activate User'
                          }
                          aria-label={isActive ? `Deactivate ${u.full_name}` : `Activate ${u.full_name}`}
                          onClick={() => handleToggleActive(u)}
                        >
                          {isActive ? <UserXIcon /> : <UserCheckIcon />}
                        </button>
                        {!isSelf && Boolean(u.can_delete) && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="Delete User"
                            aria-label={`Delete ${u.full_name}`}
                            disabled={isBusy}
                            onClick={() => setConfirmAction({ type: 'delete', staff: u })}
                          >
                            <TrashIcon />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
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

      {modalStaff !== undefined && (
        <StaffFormModal
          staff={modalStaff}
          isSelf={Boolean(modalStaff && Number(modalStaff.id) === Number(currentUser?.id))}
          onClose={() => setModalStaff(undefined)}
          onSaved={handleSaved}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete'
              ? 'Delete User Account'
              : confirmAction.type === 'deactivate'
                ? 'Deactivate User Account'
                : 'Activate User Account'
          }
          message={
            confirmAction.type === 'delete'
              ? `Permanently delete user "${confirmAction.staff.name}" (${confirmAction.staff.username})?`
              : confirmAction.type === 'deactivate'
                ? `Deactivate "${confirmAction.staff.name}" (${confirmAction.staff.username})? They will no longer be able to sign in, while preserving all audit and transaction attribution.`
                : `Reactivate "${confirmAction.staff.name}" (${confirmAction.staff.username})? They will be able to sign in again.`
          }
          confirmLabel={
            confirmAction.type === 'delete'
              ? 'Delete User'
              : confirmAction.type === 'deactivate'
                ? 'Deactivate'
                : 'Activate'
          }
          confirmVariant={confirmAction.type === 'activate' ? 'primary' : 'danger'}
          onConfirm={executeStaffAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </SectionCard>
  );
}
