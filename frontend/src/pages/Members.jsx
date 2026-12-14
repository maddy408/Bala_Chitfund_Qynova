import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { applyOutboxToMembers, getActiveOutboxEntries } from '../offline/overlay';
import { isOfflineId, queueMemberDelete, queueMemberStatusChange } from '../offline/sync';
import MemberFormModal from '../components/MemberFormModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { MembersIcon } from '../components/ThemeIcons';
import { ChevronRightIcon, PencilIcon, TrashIcon, UserXIcon, UserCheckIcon } from '../components/ActionIcons';

function getDeleteBlockedReason(member, t) {
  if (member?.delete_blocked_reason) {
    return member.delete_blocked_reason;
  }
  if (member?.has_active_participation) {
    return t('members.deleteBlockedActive');
  }
  return t('members.deleteBlockedHistory');
}

export default function Members() {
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
    defaultSortBy: 'name',
    defaultSortDir: 'asc',
    defaultLimit: 10,
    defaultFilters: { status: 'active' },
  });

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [deleteBlockedNotice, setDeleteBlockedNotice] = useState(null);
  const [modalMember, setModalMember] = useState(undefined); // undefined = closed, null = new, object = edit
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete'|'deactivate'|'activate', member }

  const queryStr = buildQuery();

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .getWithMeta(`/members?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page, limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToMembers(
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
        if (overlaid.pagination?.total_pages === 0 && page > 1) {
          setPage(1);
          return;
        }
        setItems(overlaid.items);
        setPagination(overlaid.pagination);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage, searchInput, filters.status]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onSynced = () => load();
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [load]);

  function handleSaved(saved) {
    setModalMember(undefined);
    if (saved?.is_offline || saved?.has_pending_sync) {
      setBannerSuccess(t('members.offlineSaved', { name: saved.name }));
    }
    load();
  }

  async function executeMemberAction(reason) {
    if (!confirmAction) return;
    const { type, member } = confirmAction;
    const offlineOnly = isOfflineId(member.id) || (typeof navigator !== 'undefined' && !navigator.onLine);

    if (type === 'delete') {
      if (offlineOnly) {
        const res = await queueMemberDelete(member, reason);
        setBannerSuccess(
          res.deletedLocally
            ? `Customer "${member.name}" removed from offline queue.`
            : `${t('members.deletedSuccess', { name: member.name, code: member.member_code })} (Queued for sync)`
        );
        setDeleteBlockedNotice(null);
      } else {
        try {
          await api.delete(`/members/${member.id}`, { reason });
          setBannerSuccess(t('members.deletedSuccess', { name: member.name, code: member.member_code }));
          setDeleteBlockedNotice(null);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueMemberDelete(member, reason);
            setBannerSuccess(`${t('members.deletedSuccess', { name: member.name, code: member.member_code })} (Queued for sync)`);
            setDeleteBlockedNotice(null);
          } else {
            throw err;
          }
        }
      }
    } else if (type === 'deactivate') {
      if (offlineOnly) {
        await queueMemberStatusChange(member, false, reason);
        setBannerSuccess(`${t('members.deactivatedSuccess', { name: member.name, code: member.member_code })} (Queued for sync)`);
        setDeleteBlockedNotice(null);
      } else {
        try {
          await api.post(`/members/${member.id}/deactivate`, { reason });
          setBannerSuccess(t('members.deactivatedSuccess', { name: member.name, code: member.member_code }));
          setDeleteBlockedNotice(null);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueMemberStatusChange(member, false, reason);
            setBannerSuccess(`${t('members.deactivatedSuccess', { name: member.name, code: member.member_code })} (Queued for sync)`);
            setDeleteBlockedNotice(null);
          } else {
            throw err;
          }
        }
      }
    } else if (type === 'activate') {
      if (offlineOnly) {
        await queueMemberStatusChange(member, true, reason);
        setBannerSuccess(`${t('members.activatedSuccess', { name: member.name, code: member.member_code })} (Queued for sync)`);
      } else {
        try {
          await api.post(`/members/${member.id}/activate`, { reason });
          setBannerSuccess(t('members.activatedSuccess', { name: member.name, code: member.member_code }));
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueMemberStatusChange(member, true, reason);
            setBannerSuccess(`${t('members.activatedSuccess', { name: member.name, code: member.member_code })} (Queued for sync)`);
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
            <MembersIcon size={18} />
          </span>
          <h2>{t('members.title')}</h2>
        </div>
        <button className="btn" onClick={() => setModalMember(null)}>
          {t('members.addMember')}
        </button>
      </div>

      <div className="card compact-form" style={{ marginBottom: 16, padding: '12px 16px' }}>
        <div className="list-toolbar" style={{ marginBottom: 0 }}>
          <div className="field list-toolbar-search">
            <label>{t('common.search')}</label>
            <input
              placeholder={t('members.searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('common.status')}</label>
            <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
              <option value="active">{t('common.active')}</option>
              <option value="inactive">{t('common.inactive')}</option>
              <option value="all">{t('common.all')}</option>
            </select>
          </div>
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
          <span>
            <strong>
              {deleteBlockedNotice.member.name} ({deleteBlockedNotice.member.member_code})
            </strong>{' '}
            — {deleteBlockedNotice.reason}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {deleteBlockedNotice.member.can_deactivate && (
              <button
                type="button"
                className="btn btn-sm btn-danger-outline"
                onClick={() => setConfirmAction({ type: 'deactivate', member: deleteBlockedNotice.member })}
              >
                Deactivate Instead
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => setDeleteBlockedNotice(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="card">
        {loading ? (
          <div className="empty-state">{t('common.loading')}</div>
        ) : items.length === 0 ? (
          <div className="empty-state">{t('members.noMembers')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.sno')}</th>
                  <SortableTh label={t('members.memberCode')} column="member_code" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('members.customerName')} column="name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('members.mobileNumber')} column="phone" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>{t('members.address')}</th>
                  <th>{t('common.status')}</th>
                  <th style={{ textAlign: 'right' }}>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((m, idx) => {
                  const isActive = Boolean(Number(m.is_active));
                  const deleteBlockedReason = m.can_delete ? '' : getDeleteBlockedReason(m, t);
                  return (
                    <tr
                      key={m.id}
                      className="clickable-row"
                      tabIndex={0}
                      onClick={() => navigate(`/members/${m.id}/ledger`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/members/${m.id}/ledger`);
                        }
                      }}
                    >
                      <td>{(pagination.page - 1) * pagination.limit + idx + 1}</td>
                      <td>
                        {m.is_offline ? (
                          <span className="badge badge-warning">{t('common.pendingSync')}</span>
                        ) : (
                          <>
                            {m.member_code}
                            {m.has_pending_sync && (
                              <span className="badge badge-warning" style={{ marginLeft: 6, fontSize: 10 }}>
                                {t('common.pendingSync')}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td>{m.name}</td>
                      <td>{m.phone}</td>
                      <td>{m.address || '-'}</td>
                      <td>
                        <span className={`badge ${isActive ? 'badge-success' : 'badge-neutral'}`}>
                          {isActive ? t('common.active') : t('common.inactive')}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('common.edit')}
                              aria-label={`${t('common.edit')} ${m.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setModalMember(m);
                              }}
                            >
                              <PencilIcon />
                            </button>
                          {isOwner && (
                            m.can_delete ? (
                              <button
                                type="button"
                                className="icon-btn icon-btn-danger"
                                title="Delete"
                                aria-label={`Delete ${m.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteBlockedNotice(null);
                                  setConfirmAction({ type: 'delete', member: m });
                                }}
                              >
                                <TrashIcon />
                              </button>
                            ) : (
                              <span
                                className="icon-btn-disabled-wrap"
                                title={deleteBlockedReason}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteBlockedNotice({ member: m, reason: deleteBlockedReason });
                                }}
                              >
                                <button
                                  type="button"
                                  className="icon-btn icon-btn-danger"
                                  disabled
                                  title={deleteBlockedReason}
                                  aria-label={`Delete ${m.name} unavailable: ${deleteBlockedReason}`}
                                >
                                  <TrashIcon />
                                </button>
                              </span>
                            )
                          )}
                          {isOwner && !m.can_delete && m.can_deactivate && (
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              title="Deactivate"
                              aria-label={`Deactivate ${m.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmAction({ type: 'deactivate', member: m });
                              }}
                            >
                              <UserXIcon />
                            </button>
                          )}
                          {isOwner && !isActive && (
                            <button
                              type="button"
                              className="icon-btn"
                              title="Activate"
                              aria-label={`Activate ${m.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmAction({ type: 'activate', member: m });
                              }}
                            >
                              <UserCheckIcon />
                            </button>
                          )}
                          <span className="row-chevron" aria-hidden="true">
                            <ChevronRightIcon />
                          </span>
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
      </div>

      {modalMember !== undefined && (
        <MemberFormModal
          member={modalMember}
          onClose={() => setModalMember(undefined)}
          onSaved={handleSaved}
          onSelectExisting={(existing) => {
            if (existing?.is_offline) {
              setModalMember(undefined);
              return;
            }
            setModalMember(existing);
          }}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete'
              ? t('members.deleteTitle')
              : confirmAction.type === 'deactivate'
                ? t('members.deactivateTitle')
                : t('members.activateTitle')
          }
          message={
            confirmAction.type === 'delete'
              ? t('members.confirmDeleteMsg', { name: confirmAction.member.name })
              : confirmAction.type === 'deactivate'
                ? t('members.confirmDeactivateMsg', { name: confirmAction.member.name })
                : t('members.confirmActivateMsg', { name: confirmAction.member.name })
          }
          confirmLabel={
            confirmAction.type === 'delete'
              ? t('members.deleteTitle')
              : confirmAction.type === 'deactivate'
                ? t('members.deactivateTitle')
                : t('members.activateTitle')
          }
          confirmVariant={confirmAction.type === 'activate' ? 'primary' : 'danger'}
          onConfirm={executeMemberAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
