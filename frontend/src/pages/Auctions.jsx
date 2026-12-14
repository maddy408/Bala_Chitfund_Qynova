import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { formatCurrency, formatDate } from '../utils/format';
import { getActiveOutboxEntries } from '../offline/overlay';
import { applyOutboxToAuctions, applyOutboxToGroupOptions } from '../offline/moduleOverlays';
import { isOfflineId, queueAuctionCancel, queueAuctionDelete } from '../offline/sync';
import ScheduleAuctionModal from '../components/ScheduleAuctionModal';
import ConfirmDialog from '../components/ConfirmDialog';
import WhatsAppModal from '../components/WhatsAppModal';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GavelIcon } from '../components/ThemeIcons';
import { ChevronRightIcon, PencilIcon, TrashIcon, WhatsAppLogoIcon, XCircleIcon } from '../components/ActionIcons';

function getAuctionMonthNumber(auction) {
  if (!auction) return 0;
  if (auction.status === 'cancelled') {
    return Number(auction.installment_number || 0);
  }
  return Number(auction.auction_sequence_number || auction.installment_number || 0);
}

export default function Auctions() {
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
    defaultSortBy: 'auction_date',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { group_id: '', status: '', auction_type: '' },
  });

  const [auctions, setAuctions] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editAuction, setEditAuction] = useState(null);
  const [whatsAppAuction, setWhatsAppAuction] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete'|'cancel', auction }

  const queryStr = buildQuery();

  const refreshGroups = useCallback(() => {
    Promise.all([api.get('/groups/options'), getActiveOutboxEntries()])
      .then(([g, activeOutbox]) => setGroups(applyOutboxToGroupOptions(g, activeOutbox)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshGroups();
  }, [refreshGroups]);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .getWithMeta(`/auctions?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page, limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToAuctions(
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
        setAuctions(overlaid.items || []);
        setPagination(overlaid.pagination || basePagination);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [queryStr, page, limit, setPage, filters, searchInput]);

  useEffect(load, [load]);

  useEffect(() => {
    const onSynced = () => {
      load();
      refreshGroups();
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [load, refreshGroups]);

  async function executeAuctionAction(reason) {
    if (!confirmAction) return;
    const { type, auction } = confirmAction;
    const monthNum = getAuctionMonthNumber(auction);
    const offlineOnly = isOfflineId(auction.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (type === 'delete') {
      if (offlineOnly) {
        const res = await queueAuctionDelete(auction, reason);
        setBannerSuccess(
          res.deletedLocally
            ? `Scheduled auction (${auction.group_name} Month #${monthNum}) removed from offline queue.`
            : `Scheduled auction (${auction.group_name} Month #${monthNum}) deleted (queued for sync).`
        );
      } else {
        try {
          await api.delete(`/auctions/${auction.id}`, { reason });
          setBannerSuccess(`Scheduled auction (${auction.group_name} Month #${monthNum}) was deleted.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueAuctionDelete(auction, reason);
            setBannerSuccess(`Scheduled auction (${auction.group_name} Month #${monthNum}) deleted (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    } else if (type === 'cancel') {
      if (offlineOnly) {
        await queueAuctionCancel(auction, reason);
        setBannerSuccess(`Auction (${auction.group_name} Month #${monthNum}) cancelled (queued for sync).`);
      } else {
        try {
          await api.post(`/auctions/${auction.id}/cancel`, { reason });
          setBannerSuccess(`Auction (${auction.group_name} Month #${monthNum}) was cancelled.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueAuctionCancel(auction, reason);
            setBannerSuccess(`Auction (${auction.group_name} Month #${monthNum}) cancelled (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
    }
    setConfirmAction(null);
    load();
    refreshGroups();
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <GavelIcon size={18} />
          </span>
          <h2>{t('auctions.title')}</h2>
        </div>
        <button className="btn" onClick={() => setShowModal(true)}>{t('auctions.scheduleAuction')}</button>
      </div>

      <div className="card compact-form" style={{ marginBottom: 16, padding: '12px 16px' }}>
        <div className="list-toolbar" style={{ marginBottom: 0 }}>
          <div className="field list-toolbar-search">
            <label>{t('common.search')}</label>
            <input
              placeholder={t('auctions.searchPlaceholder')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('dashboard.group')}</label>
            <select value={filters.group_id} onChange={(e) => setFilter('group_id', e.target.value)}>
              <option value="">{t('collections.allGroups')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.group_code}){g.status && g.status !== 'active' ? ` — ${g.status}` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('common.status')}</label>
            <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
              <option value="">{t('common.all')}</option>
              <option value="scheduled">{t('auctions.scheduled')}</option>
              <option value="completed">{t('auctions.completed')}</option>
              <option value="cancelled">{t('auctions.cancelled')}</option>
            </select>
          </div>
          <div className="field list-toolbar-filter">
            <label>{t('dashboard.type')}</label>
            <select value={filters.auction_type} onChange={(e) => setFilter('auction_type', e.target.value)}>
              <option value="">{t('collections.allTypes')}</option>
              <option value="physical">{t('dashboard.physical')}</option>
              <option value="online">{t('dashboard.onlineAuction')}</option>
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
        ) : auctions.length === 0 ? (
          <div className="empty-state">{t('auctionsPage.noAuctions')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.sno')}</th>
                  <SortableTh label={t('auctionsPage.group')} column="group_name" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('auctionsPage.monthNo')} column="installment_number" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <SortableTh label={t('auctionsPage.date')} column="auction_date" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>{t('auctionsPage.type')}</th>
                  <SortableTh label={t('common.status')} column="status" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th>{t('auctionsPage.minBid')}</th>
                  <th>{t('auctionsPage.maxBid')}</th>
                  <th>{t('auctionsPage.expectedBid')}</th>
                  <th>{t('auctionsPage.winner')}</th>
                  <SortableTh label={t('auctionsPage.actualDiscount')} column="discount_amount" sortBy={sortBy} sortDir={sortDir} onSort={setSort} />
                  <th style={{ textAlign: 'right' }}>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {auctions.map((a, idx) => {
                  const monthNum = getAuctionMonthNumber(a);
                  return (
                  <tr
                    key={a.id}
                    className="clickable-row"
                    tabIndex={0}
                    onClick={() => navigate(`/auctions/${a.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/auctions/${a.id}`);
                      }
                    }}
                  >
                    <td>{(pagination.page - 1) * pagination.limit + idx + 1}</td>
                    <td>
                      {a.group_name} ({a.group_code})
                      {a.group_status && a.group_status !== 'active' && (
                        <span
                          className={`badge ${a.group_status === 'cancelled' ? 'badge-danger' : 'badge-success'}`}
                          style={{ marginLeft: 6 }}
                        >
                          {a.group_status}
                        </span>
                      )}
                    </td>
                    <td>{monthNum}</td>
                    <td>{formatDate(a.auction_date)}</td>
                    <td>{a.auction_type}</td>
                    <td>
                      <span className={`badge ${a.status === 'cancelled' ? 'badge-danger' : a.status === 'completed' ? 'badge-success' : ''}`}>
                        {a.status}
                      </span>
                    </td>
                    <td>{a.min_starting_amount != null ? formatCurrency(a.min_starting_amount) : '-'}</td>
                    <td>{a.max_starting_amount != null ? formatCurrency(a.max_starting_amount) : '-'}</td>
                    <td>{a.expected_discount_amount != null ? formatCurrency(a.expected_discount_amount) : '-'}</td>
                    <td>{a.winning_member_name ? `${a.winning_member_name} #${a.winning_ticket_number}` : '-'}</td>
                    <td>{a.discount_amount != null ? formatCurrency(a.discount_amount) : '-'}</td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div className="row-actions">
                        {a.status === 'completed' && a.winning_member_name && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Send WhatsApp Message"
                            aria-label={`Send winner WhatsApp message for auction #${monthNum}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setWhatsAppAuction(a);
                            }}
                          >
                            <WhatsAppLogoIcon />
                          </button>
                        )}
                        {a.status === 'scheduled' && (
                          <button
                            type="button"
                            className="icon-btn"
                            title="Edit Auction"
                            aria-label={`Edit auction #${monthNum}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditAuction(a);
                            }}
                          >
                            <PencilIcon />
                          </button>
                        )}
                        {isOwner && a.can_delete && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="Delete"
                            aria-label={`Delete auction #${monthNum}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmAction({ type: 'delete', auction: a });
                            }}
                          >
                            <TrashIcon />
                          </button>
                        )}
                        {isOwner && !a.can_delete && a.can_cancel && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            title="Cancel Auction"
                            aria-label={`Cancel auction #${monthNum}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmAction({ type: 'cancel', auction: a });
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

      {(showModal || editAuction) && (
        <ScheduleAuctionModal
          groups={groups}
          auction={editAuction}
          onClose={() => { setShowModal(false); setEditAuction(null); }}
          onSaved={() => {
            const wasEdit = Boolean(editAuction);
            setShowModal(false);
            setEditAuction(null);
            if (wasEdit) setBannerSuccess('Auction updated.');
            load();
            refreshGroups();
          }}
        />
      )}

      {whatsAppAuction && (
        <WhatsAppModal
          templateKey="auction_winner"
          context={{ auction_id: whatsAppAuction.id }}
          memberId={whatsAppAuction.winning_member_id || null}
          groupTicketId={whatsAppAuction.winning_ticket_id || null}
          onClose={() => setWhatsAppAuction(null)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.type === 'delete' ? 'Delete Scheduled Auction' : 'Cancel Auction'}
          message={
            confirmAction.type === 'delete'
              ? `Permanently delete the scheduled auction for "${confirmAction.auction.group_name}" (Month #${getAuctionMonthNumber(confirmAction.auction)}, ${formatDate(confirmAction.auction.auction_date)})?`
              : confirmAction.auction.status === 'completed'
                ? `Cancel completed auction for "${confirmAction.auction.group_name}" (Month #${getAuctionMonthNumber(confirmAction.auction)})? This reverses its winning ticket status and dividend allocations while preserving audit history.`
                : `Cancel scheduled auction for "${confirmAction.auction.group_name}" (Month #${getAuctionMonthNumber(confirmAction.auction)})?`
          }
          confirmLabel={confirmAction.type === 'delete' ? 'Delete Auction' : 'Cancel Auction'}
          requireReason={confirmAction.type === 'cancel' && confirmAction.auction.status === 'completed'}
          onConfirm={executeAuctionAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
