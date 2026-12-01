import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import MemberFormModal from '../components/MemberFormModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { MembersIcon } from '../components/ThemeIcons';
import { ChevronRightIcon, PencilIcon, TrashIcon, UserXIcon, UserCheckIcon } from '../components/ActionIcons';

function getDeleteBlockedReason(member) {
  if (member?.delete_blocked_reason) {
    return member.delete_blocked_reason;
  }
  if (member?.has_active_participation) {
    return 'Cannot permanently delete: member has active chit group participation or unpaid dues. Deactivate is available once active group participation and unpaid dues are settled.';
  }
  return 'Cannot permanently delete: member has chit, payment, auction, or dependent history. Deactivate the member instead.';
}

export default function Members() {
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
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && page > data.pagination.total_pages) {
          setPage(data.pagination.total_pages);
          return;
        }
        if (data.pagination?.total_pages === 0 && page > 1) {
          setPage(1);
          return;
        }
        setItems(data.items || []);
        setPagination(data.pagination || { page, limit, total_records: 0, total_pages: 0 });
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage]);

  useEffect(() => {
    load();
  }, [load]);

  function handleSaved() {
    setModalMember(undefined);
    load();
  }

  async function executeMemberAction(reason) {
    if (!confirmAction) return;
    const { type, member } = confirmAction;
    if (type === 'delete') {
      await api.delete(`/members/${member.id}`, { reason });
      setBannerSuccess(`Member "${member.name}" (${member.member_code}) was permanently deleted.`);
      setDeleteBlockedNotice(null);
    } else if (type === 'deactivate') {
      await api.post(`/members/${member.id}/deactivate`, { reason });
      setBannerSuccess(`Member "${member.name}" (${member.member_code}) was deactivated.`);
      setDeleteBlockedNotice(null);
    } else if (type === 'activate') {
      await api.post(`/members/${member.id}/activate`, { reason });
      setBannerSuccess(`Member "${member.name}" (${member.member_code}) was activated.`);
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
          <h2>Members</h2>
        </div>
        <button className="btn" onClick={() => setModalMember(null)}>
          + Add Member
        </button>
      </div>

      <div className="card compact-form" style={{ marginBottom: 16, padding: '12px 16px' }}>
        <div className="list-toolbar" style={{ marginBottom: 0 }}>
          <div className="field list-toolbar-search">
            <label>Search</label>
            <input
              placeholder="Search by name, phone, email or member code..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>Status</label>
            <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="all">All</option>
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
          <div className="empty-state">Loading...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">No members found.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh label="Code" column="member_code" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label="Name" column="name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label="Phone" column="phone" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>Email</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((m) => {
                  const isActive = Boolean(Number(m.is_active));
                  const deleteBlockedReason = m.can_delete ? '' : getDeleteBlockedReason(m);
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
                      <td>{m.member_code}</td>
                      <td>{m.name}</td>
                      <td>{m.phone}</td>
                      <td>{m.email || '-'}</td>
                      <td>
                        <span className={`badge ${isActive ? 'badge-success' : 'badge-neutral'}`}>
                          {isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            title="Edit"
                            aria-label={`Edit ${m.name}`}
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
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete'
              ? 'Delete Member'
              : confirmAction.type === 'deactivate'
                ? 'Deactivate Member'
                : 'Activate Member'
          }
          message={
            confirmAction.type === 'delete'
              ? `Permanently delete member "${confirmAction.member.name}" (${confirmAction.member.member_code})?`
              : confirmAction.type === 'deactivate'
                ? `Deactivate member "${confirmAction.member.name}" (${confirmAction.member.member_code})? They will be hidden from active lists and cannot be allocated new tickets, while preserving their financial history.`
                : `Reactivate member "${confirmAction.member.name}" (${confirmAction.member.member_code})?`
          }
          confirmLabel={
            confirmAction.type === 'delete'
              ? 'Delete Member'
              : confirmAction.type === 'deactivate'
                ? 'Deactivate'
                : 'Activate'
          }
          confirmVariant={confirmAction.type === 'activate' ? 'primary' : 'danger'}
          onConfirm={executeMemberAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
