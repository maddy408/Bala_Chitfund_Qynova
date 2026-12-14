import { useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { formatCurrency, formatDate } from '../utils/format';
import {
  applyOutboxToGroupTickets,
  applyOutboxToMemberOptions,
  getActiveOutboxEntries,
} from '../offline/overlay';
import {
  applyOutboxToAuction,
  applyOutboxToAuctionBids,
  applyTicketMutationsToList,
  getOfflineAuction,
} from '../offline/moduleOverlays';
import {
  isOfflineId,
  queueAuctionBid,
  queueAuctionBidDelete,
  queueAuctionCancel,
  queueAuctionDelete,
  queueAuctionFinalize,
  resolveSyncedAuctionId,
} from '../offline/sync';
import Modal from '../components/Modal';
import WhatsAppModal from '../components/WhatsAppModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GavelIcon } from '../components/ThemeIcons';
import { TrashIcon, WhatsAppLogoIcon } from '../components/ActionIcons';

function formatAuctionMonth(auction) {
  if (auction?.auction_month_label) return auction.auction_month_label;
  const monthNum = Number(auction?.auction_sequence_number || auction?.installment_number || 0);
  if (auction?.group_start_date && monthNum >= 1) {
    const [y, m] = String(auction.group_start_date).slice(0, 7).split('-').map(Number);
    if (y && m) {
      const d = new Date(y, m - 1 + (monthNum - 1), 1);
      return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
  }
  if (auction?.auction_date) {
    const d = new Date(`${String(auction.auction_date).slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
  }
  return '';
}

export default function AuctionDetail() {
  const { t } = useLanguage();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';

  const bidsParams = usePaginatedParams({
    prefix: 'b_',
    defaultSortBy: 'bid_amount',
    defaultSortDir: 'desc',
    defaultLimit: 10,
  });

  const divParams = usePaginatedParams({
    prefix: 'd_',
    defaultSortBy: 'ticket_number',
    defaultSortDir: 'asc',
    defaultLimit: 10,
  });

  const [auction, setAuction] = useState(null);
  const [bids, setBids] = useState([]);
  const [bidsPagination, setBidsPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [bidsLoading, setBidsLoading] = useState(true);

  const [dividends, setDividends] = useState([]);
  const [divPagination, setDivPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [divLoading, setDivLoading] = useState(false);

  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [whatsAppCtx, setWhatsAppCtx] = useState(null);
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [bidForm, setBidForm] = useState({ group_ticket_id: '', bid_amount: '' });
  const [bidError, setBidError] = useState('');
  const [finalizeError, setFinalizeError] = useState('');
  const [selectedWinner, setSelectedWinner] = useState('');
  const [busy, setBusy] = useState(false);
  const [showFinalizeConfirm, setShowFinalizeConfirm] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete_auction'|'cancel_auction'|'delete_bid', bid? }

  const bidsQueryStr = bidsParams.buildQuery();
  const divQueryStr = divParams.buildQuery();

  const loadAuction = useCallback(async () => {
    const activeOutbox = await getActiveOutboxEntries();
    if (isOfflineId(id)) {
      const syncedId = await resolveSyncedAuctionId(id);
      if (syncedId) {
        navigate(`/auctions/${syncedId}`, { replace: true });
        return;
      }
      const offAuction = getOfflineAuction(id, activeOutbox);
      if (!offAuction) {
        setError('Offline auction not found or was deleted.');
        setAuction(null);
        return;
      }
      if (!offAuction.eligible_tickets && offAuction.group_id) {
        let baseTickets = [];
        let memberOpts = [];
        if (!isOfflineId(offAuction.group_id)) {
          try {
            const tks = await api.get(`/groups/${offAuction.group_id}/tickets/all`);
            baseTickets = Array.isArray(tks) ? tks : tks?.items || [];
          } catch {
            baseTickets = [];
          }
        }
        try {
          const m = await api.get('/members/options');
          memberOpts = Array.isArray(m) ? m : [];
        } catch {
          memberOpts = [];
        }
        const mergedMembers = applyOutboxToMemberOptions(memberOpts, activeOutbox);
        const mutated = applyTicketMutationsToList(
          baseTickets,
          { page: 1, limit: 1000, total_records: baseTickets.length },
          offAuction.group_id,
          activeOutbox
        );
        const overlaidTickets = applyOutboxToGroupTickets(
          mutated.items,
          mutated.pagination,
          offAuction.group_id,
          activeOutbox,
          mergedMembers
        );
        offAuction.eligible_tickets = (overlaidTickets.items || []).filter((t) => t.status === 'active');
      }
      setAuction(offAuction);
      return;
    }
    api
      .getWithMeta(`/auctions/${id}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const overlaid = applyOutboxToAuction(data, activeOutbox);
        if (!overlaid) {
          setError('Auction was deleted offline (pending sync).');
          setAuction(null);
          return;
        }
        if (overlaid.group_id) {
          const baseEligible = Array.isArray(overlaid.eligible_tickets) ? overlaid.eligible_tickets : [];
          let memberOpts = [];
          try {
            const m = await api.get('/members/options');
            memberOpts = Array.isArray(m) ? m : [];
          } catch {
            memberOpts = [];
          }
          const mergedMembers = applyOutboxToMemberOptions(memberOpts, activeOutbox);
          const overlaidTickets = applyOutboxToGroupTickets(
            baseEligible,
            { page: 1, limit: 1000, total_records: baseEligible.length },
            overlaid.group_id,
            activeOutbox,
            mergedMembers
          );
          overlaid.eligible_tickets = (overlaidTickets.items || []).filter((t) => t.status === 'active');
        }
        setAuction(overlaid);
        if (fromCache) setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message));
  }, [id, navigate]);

  const loadBids = useCallback(async () => {
    setBidsLoading(true);
    const activeOutbox = await getActiveOutboxEntries();
    if (isOfflineId(id)) {
      const overlaid = applyOutboxToAuctionBids([], { page: bidsParams.page, limit: bidsParams.limit, total_records: 0, total_pages: 0 }, id, activeOutbox);
      setBids(overlaid.items || []);
      setBidsPagination(overlaid.pagination);
      setBidsLoading(false);
      return;
    }
    api
      .getWithMeta(`/auctions/${id}/bids?${bidsQueryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        const basePagination = data.pagination || { page: bidsParams.page, limit: bidsParams.limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToAuctionBids(data.items || [], basePagination, id, activeOutbox);
        if (overlaid.pagination?.total_pages > 0 && bidsParams.page > overlaid.pagination.total_pages) {
          bidsParams.setPage(overlaid.pagination.total_pages);
          return;
        }
        setBids(overlaid.items || []);
        setBidsPagination(overlaid.pagination || basePagination);
        if (fromCache) setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setBidsLoading(false));
  }, [id, bidsQueryStr, bidsParams.page, bidsParams.limit, bidsParams.setPage]);

  const loadDividends = useCallback(() => {
    if (isOfflineId(id)) {
      setDividends([]);
      setDivLoading(false);
      return;
    }
    setDivLoading(true);
    api
      .getWithMeta(`/auctions/${id}/dividends?${divQueryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && divParams.page > data.pagination.total_pages) {
          divParams.setPage(data.pagination.total_pages);
          return;
        }
        setDividends(data.items || []);
        setDivPagination(data.pagination || { page: divParams.page, limit: divParams.limit, total_records: 0, total_pages: 0 });
        if (fromCache) setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setDivLoading(false));
  }, [id, divQueryStr, divParams.page, divParams.limit, divParams.setPage]);

  useEffect(() => {
    loadAuction();
    const onSynced = () => {
      loadAuction();
      loadBids();
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => window.removeEventListener('chitfund:outbox-synced', onSynced);
  }, [loadAuction, loadBids]);
  useEffect(() => {
    loadBids();
  }, [loadBids]);
  useEffect(() => {
    if (auction && auction.status !== 'scheduled') {
      loadDividends();
    }
  }, [auction, loadDividends]);

  async function handleBid(e) {
    e.preventDefault();
    setBidError('');
    setBusy(true);
    const ticketObj = (auction?.eligible_tickets || []).find((t) => String(t.id) === String(bidForm.group_ticket_id));
    const bidMeta = {
      ticket_number: ticketObj?.ticket_number || '',
      member_id: ticketObj?.member_id || null,
      member_name: ticketObj?.member_name || 'Member',
      member_phone: ticketObj?.member_phone || '',
    };
    const offlineOnly = isOfflineId(id) || isOfflineId(bidForm.group_ticket_id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionBid(id, bidForm, bidMeta);
        setBidForm({ group_ticket_id: '', bid_amount: '' });
        loadAuction();
        loadBids();
        return;
      }
      await api.post(`/auctions/${id}/bids`, bidForm);
      setBidForm({ group_ticket_id: '', bid_amount: '' });
      loadAuction();
      loadBids();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionBid(id, bidForm, bidMeta);
        setBidForm({ group_ticket_id: '', bid_amount: '' });
        loadAuction();
        loadBids();
        return;
      }
      setBidError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleFinalize() {
    if (!selectedWinner) return;
    setFinalizeError('');
    setShowFinalizeConfirm(true);
  }

  async function confirmFinalize() {
    if (!selectedWinner) return;
    setFinalizeError('');
    setBusy(true);
    const winningBid = bids.find((b) => String(b.id) === String(selectedWinner));
    const discountAmt = Number(winningBid?.bid_amount || 0);
    const chitVal = Number(auction?.chit_value || 0);
    const ticketCount = Math.max(1, Number(auction?.ticket_count || 1));
    const prizeAmt = Math.max(0, chitVal - discountAmt);
    const divPerTicket = Math.round((discountAmt / ticketCount) * 100) / 100;
    const finMeta = {
      winning_ticket_id: winningBid?.group_ticket_id ?? null,
      winning_ticket_number: winningBid?.ticket_number ?? null,
      winning_member_id: winningBid?.member_id ?? null,
      winning_member_name: winningBid?.member_name || 'Winner',
      winning_member_phone: winningBid?.member_phone || '',
      discount_amount: discountAmt,
      prize_amount: prizeAmt,
      dividend_per_ticket: divPerTicket,
    };
    const offlineOnly = isOfflineId(id) || isOfflineId(selectedWinner) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionFinalize(id, isOfflineId(selectedWinner) ? selectedWinner : Number(selectedWinner), finMeta);
        setShowFinalizeConfirm(false);
        setBannerSuccess('Auction finalized offline (queued for sync).');
        loadAuction();
        loadBids();
        return;
      }
      const finalized = await api.post(`/auctions/${id}/finalize`, { winning_bid_id: Number(selectedWinner) });
      setShowFinalizeConfirm(false);
      loadAuction();
      loadBids();
      setWhatsAppCtx({
        templateKey: 'auction_winner',
        context: { auction_id: Number(id) },
        memberId: finalized?.winning_member_id || winningBid?.member_id || null,
        groupTicketId: finalized?.winning_ticket_id || winningBid?.group_ticket_id || null,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionFinalize(id, isOfflineId(selectedWinner) ? selectedWinner : Number(selectedWinner), finMeta);
        setShowFinalizeConfirm(false);
        setBannerSuccess('Auction finalized offline (queued for sync).');
        loadAuction();
        loadBids();
        return;
      }
      setFinalizeError(err.message);
      setShowFinalizeConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    const offlineOnly = isOfflineId(id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (confirmAction.type === 'delete_auction') {
      if (offlineOnly) {
        await queueAuctionDelete(auction, reason);
        navigate('/auctions');
        return;
      }
      try {
        await api.delete(`/auctions/${id}`, { reason });
        navigate('/auctions');
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueAuctionDelete(auction, reason);
          navigate('/auctions');
          return;
        }
        throw err;
      }
    }
    if (confirmAction.type === 'cancel_auction') {
      if (offlineOnly) {
        await queueAuctionCancel(auction, reason);
        setBannerSuccess('Auction cancelled (queued for sync).');
      } else {
        try {
          await api.post(`/auctions/${id}/cancel`, { reason });
          setBannerSuccess('Auction was cancelled.');
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueAuctionCancel(auction, reason);
            setBannerSuccess('Auction cancelled (queued for sync).');
          } else {
            throw err;
          }
        }
      }
      setConfirmAction(null);
      loadAuction();
      loadBids();
      return;
    }
    if (confirmAction.type === 'delete_bid') {
      const b = confirmAction.bid;
      if (offlineOnly || isOfflineId(b.id)) {
        await queueAuctionBidDelete(id, b, reason);
        if (selectedWinner === String(b.id)) setSelectedWinner('');
        setBannerSuccess(`Bid of ${formatCurrency(b.bid_amount)} on Ticket #${b.ticket_number} removed (queued for sync).`);
      } else {
        try {
          await api.delete(`/auctions/${id}/bids/${b.id}`, { reason });
          if (selectedWinner === String(b.id)) setSelectedWinner('');
          setBannerSuccess(`Bid of ${formatCurrency(b.bid_amount)} on Ticket #${b.ticket_number} was removed.`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueAuctionBidDelete(id, b, reason);
            if (selectedWinner === String(b.id)) setSelectedWinner('');
            setBannerSuccess(`Bid of ${formatCurrency(b.bid_amount)} on Ticket #${b.ticket_number} removed (queued for sync).`);
          } else {
            throw err;
          }
        }
      }
      setConfirmAction(null);
      loadAuction();
      loadBids();
    }
  }

  if (error && !auction) return <div className="banner-error">{error}</div>;
  if (!auction) return <div className="empty-state">Loading...</div>;

  const isScheduled = auction.status === 'scheduled';
  const selectedBid = bids.find((b) => String(b.id) === String(selectedWinner)) || null;
  const normalMonthlyDue = Number(auction.monthly_installment || 0);
  const applicableExtra = Number(auction.applicable_winner_extra_amount || 0);
  const newMonthlyPayable = normalMonthlyDue + applicableExtra;
  const displayedWinnerExtra = auction.status === 'completed'
    ? Number(auction.winner_extra_monthly_amount || 0)
    : applicableExtra;
  const seqNum = Number(auction.auction_sequence_number || 0);
  const monthNum = auction.status === 'cancelled'
    ? Number(auction.installment_number || 0)
    : (seqNum > 0 ? seqNum : Number(auction.installment_number || 0));
  const totalMonths = Number(auction.group_duration_months || 0);
  const auctionMonthLabel = formatAuctionMonth(auction);

  return (
    <div className="auction-detail-page">
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <GavelIcon size={18} />
          </span>
          <div>
            <h2 style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span>{auction.group_name}</span>
              <span className="badge">Month #{monthNum}</span>
              <span className={`badge ${auction.status === 'cancelled' ? 'badge-danger' : auction.status === 'completed' ? 'badge-success' : ''}`}>
                {auction.status}
              </span>
            </h2>
            <div className="auction-header-sub">
              {auctionMonthLabel && <strong>{auctionMonthLabel}</strong>}
              {auctionMonthLabel && auction.status !== 'cancelled' && totalMonths > 0 && <span aria-hidden="true">·</span>}
              {auction.status !== 'cancelled' && totalMonths > 0 && <span>Auction {monthNum} of {totalMonths}</span>}
              {auction.auction_date && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Date: {formatDate(auction.auction_date)}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="table-actions">
          {auction.status === 'completed' && auction.winning_member_name && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={() =>
                setWhatsAppCtx({
                  templateKey: 'auction_winner',
                  context: { auction_id: Number(id) },
                  memberId: auction.winning_member_id || null,
                  groupTicketId: auction.winning_ticket_id || null,
                })
              }
            >
              <WhatsAppLogoIcon />
              <span>Notify Winner</span>
            </button>
          )}
          {isOwner && auction.can_delete && (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setConfirmAction({ type: 'delete_auction' })}
            >
              Delete Auction
            </button>
          )}
          {isOwner && !auction.can_delete && auction.can_cancel && (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setConfirmAction({ type: 'cancel_auction' })}
            >
              Cancel Auction
            </button>
          )}
          <Link to="/auctions" className="btn btn-secondary">Back to Auctions</Link>
        </div>
      </div>

      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="auction-kpi-grid">
        <KpiCard label="Chit Value" value={formatCurrency(auction.chit_value)} />
        <KpiCard
          label="Actual Discount"
          value={auction.discount_amount != null ? formatCurrency(auction.discount_amount) : '-'}
        />
        <KpiCard
          label="Prize Amount"
          value={auction.prize_amount != null ? formatCurrency(auction.prize_amount) : '-'}
        />
        <KpiCard
          label="Dividend Per Ticket"
          value={auction.dividend_per_ticket != null ? formatCurrency(auction.dividend_per_ticket) : '-'}
        />
      </div>

      <div className="auction-meta-strip">
        <div className="auction-meta-item">
          <span className="auction-meta-label">Minimum Bid:</span>
          <span className="auction-meta-value">
            {auction.min_starting_amount != null ? formatCurrency(auction.min_starting_amount) : '-'}
          </span>
        </div>
        <div className="auction-meta-item">
          <span className="auction-meta-label">Maximum Bid:</span>
          <span className="auction-meta-value">
            {auction.max_starting_amount != null ? formatCurrency(auction.max_starting_amount) : '-'}
          </span>
        </div>
        <div className="auction-meta-item">
          <span className="auction-meta-label">Winner&apos;s Extra Monthly Amount:</span>
          <span className="auction-meta-value">{formatCurrency(displayedWinnerExtra)}</span>
        </div>
        {auction.status === 'completed' && auction.winning_member_name && (
          <div className="auction-winner-pill">
            <span>Winner:</span>
            <strong>{auction.winning_member_name}</strong>
            <span className="badge badge-success">Ticket #{auction.winning_ticket_number}</span>
          </div>
        )}
      </div>

      <div className="grid-2 auction-detail-grid">
        <div className="card auction-table-card">
          <div className="auction-table-card-header">
            <h3>Bids</h3>
            {auction.winning_member_name && (
              <span style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                Winner: <strong style={{ color: 'var(--color-primary-dark)' }}>{auction.winning_member_name} (#{auction.winning_ticket_number})</strong>
              </span>
            )}
          </div>
          <div className="list-toolbar compact-form">
            <div className="field list-toolbar-search">
              <input
                placeholder="Search ticket # or member..."
                value={bidsParams.searchInput}
                onChange={(e) => bidsParams.setSearchInput(e.target.value)}
              />
            </div>
          </div>

          {bidsLoading ? (
            <div className="empty-state empty-state-compact">Loading bids...</div>
          ) : bids.length === 0 ? (
            <div className="empty-state empty-state-compact">No bids recorded yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="auction-table-compact">
                <thead>
                  <tr>
                    <th>{t('common.sno')}</th>
                    <SortableTh label="Ticket" column="ticket_number" sortBy={bidsParams.sortBy} sortDir={bidsParams.sortDir} onSort={bidsParams.setSort} />
                    <SortableTh label="Member" column="member_name" sortBy={bidsParams.sortBy} sortDir={bidsParams.sortDir} onSort={bidsParams.setSort} />
                    <SortableTh label="Bid (Discount)" column="bid_amount" sortBy={bidsParams.sortBy} sortDir={bidsParams.sortDir} onSort={bidsParams.setSort} />
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {bids.map((b, idx) => (
                    <tr key={b.id} className={b.is_winner ? 'auction-winner-row' : undefined}>
                      <td>{(bidsPagination.page - 1) * bidsPagination.limit + idx + 1}</td>
                      <td>#{b.ticket_number}</td>
                      <td>
                        <span className={b.is_winner ? 'auction-winner-name' : undefined}>
                          {b.member_name}
                        </span>
                      </td>
                      <td><strong>{formatCurrency(b.bid_amount)}</strong></td>
                      <td>
                        {b.is_winner ? (
                          <span className="badge badge-success">Winner</span>
                        ) : isScheduled ? (
                          <div className="table-actions">
                            <label>
                              <input
                                type="checkbox"
                                name="winner"
                                checked={selectedWinner === String(b.id)}
                                onChange={(e) => setSelectedWinner(e.target.checked ? String(b.id) : '')}
                              /> Select
                            </label>
                            {isOwner && (
                              <button
                                type="button"
                                className="icon-btn icon-btn-danger"
                                title="Delete Bid"
                                aria-label="Delete Bid"
                                onClick={() => setConfirmAction({ type: 'delete_bid', bid: b })}
                              >
                                <TrashIcon />
                              </button>
                            )}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            page={bidsPagination.page}
            limit={bidsPagination.limit}
            totalRecords={bidsPagination.total_records}
            totalPages={bidsPagination.total_pages}
            onPageChange={bidsParams.setPage}
            onLimitChange={bidsParams.setLimit}
            disabled={bidsLoading}
            compact
          />

          {isScheduled && bids.length > 0 && (
            <div style={{ marginTop: 12 }}>
              {finalizeError && <div className="banner-error">{finalizeError}</div>}
              <button className="btn" disabled={!selectedWinner || busy} onClick={handleFinalize}>
                Finalize Auction
              </button>
            </div>
          )}
        </div>

        <div className="card auction-table-card">
          {isScheduled ? (
            <>
              <div className="auction-table-card-header">
                <h3>Record Bid</h3>
              </div>
              <form className="compact-form" onSubmit={handleBid}>
                {bidError && <div className="banner-error">{bidError}</div>}
                <div className="form-grid form-grid-2">
                  <div className="field">
                    <label>Ticket *</label>
                    <select
                      value={bidForm.group_ticket_id}
                      onChange={(e) => setBidForm((f) => ({ ...f, group_ticket_id: e.target.value }))}
                      required
                    >
                      <option value="">Select eligible ticket...</option>
                      {auction.eligible_tickets.map((t) => (
                        <option key={t.id} value={t.id}>Ticket #{t.ticket_number}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Bid Amount — Discount Offered (₹) *</label>
                    <input
                      type="number"
                      value={bidForm.bid_amount}
                      onChange={(e) => setBidForm((f) => ({ ...f, bid_amount: e.target.value }))}
                      required
                    />
                  </div>
                </div>
                <div className="form-actions">
                  <button className="btn" type="submit" disabled={busy}>
                    Record Bid
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <div className="auction-table-card-header">
                <h3>Dividend Allocation</h3>
              </div>
              <div className="list-toolbar compact-form">
                <div className="field list-toolbar-search">
                  <input
                    placeholder="Search ticket # or member..."
                    value={divParams.searchInput}
                    onChange={(e) => divParams.setSearchInput(e.target.value)}
                  />
                </div>
              </div>

              {divLoading ? (
                <div className="empty-state empty-state-compact">Loading dividends...</div>
              ) : dividends.length === 0 ? (
                <div className="empty-state empty-state-compact">No dividends recorded.</div>
              ) : (
                <div className="table-wrap">
                  <table className="auction-table-compact">
                    <thead>
                      <tr>
                        <th>{t('common.sno')}</th>
                        <SortableTh label="Ticket" column="ticket_number" sortBy={divParams.sortBy} sortDir={divParams.sortDir} onSort={divParams.setSort} />
                        <SortableTh label="Member" column="member_name" sortBy={divParams.sortBy} sortDir={divParams.sortDir} onSort={divParams.setSort} />
                        <SortableTh label="Dividend" column="amount" sortBy={divParams.sortBy} sortDir={divParams.sortDir} onSort={divParams.setSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {dividends.map((d, idx) => {
                        const isWinnerTicket =
                          (auction.winning_ticket_id && String(d.group_ticket_id) === String(auction.winning_ticket_id)) ||
                          (auction.winning_ticket_number != null && Number(d.ticket_number) === Number(auction.winning_ticket_number));
                        const ticketCount = Number(d.member_ticket_count || 1);
                        return (
                          <tr key={d.id} className={isWinnerTicket ? 'auction-winner-row' : undefined}>
                            <td>{(divPagination.page - 1) * divPagination.limit + idx + 1}</td>
                            <td>#{d.ticket_number}</td>
                            <td>
                              <div>
                                <span className={isWinnerTicket ? 'auction-winner-name' : undefined}>
                                  {d.member_name}
                                </span>
                                {isWinnerTicket && (
                                  <span className="badge badge-success" style={{ marginLeft: 6 }}>Winner</span>
                                )}
                              </div>
                              {ticketCount > 1 && (
                                <div className="auction-multi-ticket-note">
                                  {ticketCount} tickets · Total {formatCurrency(d.member_total_dividend)}
                                </div>
                              )}
                            </td>
                            <td><strong>{formatCurrency(d.amount)}</strong></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <Pagination
                page={divPagination.page}
                limit={divPagination.limit}
                totalRecords={divPagination.total_records}
                totalPages={divPagination.total_pages}
                onPageChange={divParams.setPage}
                onLimitChange={divParams.setLimit}
                disabled={divLoading}
                compact
              />
            </>
          )}
        </div>
      </div>

      {whatsAppCtx && (
        <WhatsAppModal
          templateKey={whatsAppCtx.templateKey}
          context={whatsAppCtx.context}
          memberId={whatsAppCtx.memberId}
          groupTicketId={whatsAppCtx.groupTicketId}
          onClose={() => setWhatsAppCtx(null)}
        />
      )}

      {showFinalizeConfirm && selectedBid && (
        <Modal
          title="Confirm Auction Finalization"
          onClose={() => !busy && setShowFinalizeConfirm(false)}
          width={520}
        >
          <div className="modal-form compact-form">
            <div className="form-fields">
              <div className="card card-subtle" style={{ padding: 14 }}>
                <div style={{ display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Winner</span>
                    <strong>{selectedBid.member_name} (Ticket #{selectedBid.ticket_number})</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Normal Monthly Due</span>
                    <strong>{formatCurrency(normalMonthlyDue)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Extra Monthly Amount</span>
                    <strong>{formatCurrency(applicableExtra)}</strong>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 12,
                      paddingTop: 8,
                      borderTop: '1px solid var(--color-border)',
                    }}
                  >
                    <span><strong>New Monthly Payable</strong></span>
                    <strong style={{ color: 'var(--color-primary)', fontSize: 16 }}>
                      {formatCurrency(newMonthlyPayable)}
                    </strong>
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 13, color: 'var(--color-muted)' }}>
                Finalizing is permanent — Ticket #{selectedBid.ticket_number} will be excluded from future auctions in this group, dividends will be locked in, and the extra amount will apply only to its future unpaid installments (Month #{Number(auction.installment_number) + 1} onwards until group completion).
              </div>
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowFinalizeConfirm(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                onClick={confirmFinalize}
                disabled={busy}
              >
                {busy ? 'Finalizing...' : 'Confirm & Finalize'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.type === 'delete_auction'
              ? 'Delete Scheduled Auction'
              : confirmAction.type === 'cancel_auction'
                ? 'Cancel Auction'
                : 'Remove Bid'
          }
          message={
            confirmAction.type === 'delete_auction'
              ? `Permanently delete scheduled auction for "${auction.group_name}" (Month #${monthNum})?`
              : confirmAction.type === 'cancel_auction'
                ? auction.status === 'completed'
                  ? `Cancel completed auction for "${auction.group_name}" (Month #${monthNum})? This reverses the winning ticket status and dividend allocations while keeping audit history.`
                  : `Cancel scheduled auction for "${auction.group_name}" (Month #${monthNum})?`
                : `Remove bid of ${formatCurrency(confirmAction.bid.bid_amount)} by ${confirmAction.bid.member_name} (Ticket #${confirmAction.bid.ticket_number})?`
          }
          confirmLabel={
            confirmAction.type === 'delete_auction'
              ? 'Delete Auction'
              : confirmAction.type === 'cancel_auction'
                ? 'Cancel Auction'
                : 'Delete Bid'
          }
          requireReason={confirmAction.type === 'cancel_auction' && auction.status === 'completed'}
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}

function KpiCard({ label, value }) {
  return (
    <div className="auction-kpi-card">
      <div className="auction-kpi-label">{label}</div>
      <div className="auction-kpi-value">{value}</div>
    </div>
  );
}
