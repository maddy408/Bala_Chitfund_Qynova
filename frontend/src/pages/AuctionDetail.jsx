import { useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/format';
import WhatsAppModal from '../components/WhatsAppModal';
import ConfirmDialog from '../components/ConfirmDialog';
import WhatsAppModal from '../components/WhatsAppModal';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GavelIcon } from '../components/ThemeIcons';
import { TrashIcon, WhatsAppLogoIcon } from '../components/ActionIcons';

export default function AuctionDetail() {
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
  const [showWinnerNotify, setShowWinnerNotify] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'delete_auction'|'cancel_auction'|'delete_bid', bid? }

  const bidsQueryStr = bidsParams.buildQuery();
  const divQueryStr = divParams.buildQuery();

  const loadAuction = useCallback(() => {
    api
      .getWithMeta(`/auctions/${id}`)
      .then(({ data, fromCache, cachedAt }) => {
        setAuction(data);
        if (fromCache) setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message));
  }, [id]);

  const loadBids = useCallback(() => {
    setBidsLoading(true);
    api
      .getWithMeta(`/auctions/${id}/bids?${bidsQueryStr}`)
      .then(({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && bidsParams.page > data.pagination.total_pages) {
          bidsParams.setPage(data.pagination.total_pages);
          return;
        }
        setBids(data.items || []);
        setBidsPagination(data.pagination || { page: bidsParams.page, limit: bidsParams.limit, total_records: 0, total_pages: 0 });
        if (fromCache) setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message))
      .finally(() => setBidsLoading(false));
  }, [id, bidsQueryStr, bidsParams.page, bidsParams.limit, bidsParams.setPage]);

  const loadDividends = useCallback(() => {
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

  useEffect(loadAuction, [loadAuction]);
  useEffect(loadBids, [loadBids]);
  useEffect(() => {
    if (auction && auction.status !== 'scheduled') {
      loadDividends();
    }
  }, [auction, loadDividends]);

  async function handleBid(e) {
    e.preventDefault();
    setBidError('');
    setBusy(true);
    try {
      await api.post(`/auctions/${id}/bids`, bidForm);
      setBidForm({ group_ticket_id: '', bid_amount: '' });
      loadAuction();
      loadBids();
    } catch (err) {
      setBidError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalize() {
    if (!selectedWinner) return;
    if (!window.confirm('Finalizing is permanent — the winning ticket will be excluded from future auctions in this group and dividends will be locked in. Continue?')) {
      return;
    }
    setFinalizeError('');
    setBusy(true);
    try {
      const finalized = await api.post(`/auctions/${id}/finalize`, { winning_bid_id: Number(selectedWinner) });
      loadAuction();
      loadBids();
      const winningBid = bids.find((b) => String(b.id) === String(selectedWinner));
      setWhatsAppCtx({
        templateKey: 'auction_winner',
        context: { auction_id: Number(id) },
        memberId: finalized?.winning_member_id || winningBid?.member_id || null,
        groupTicketId: finalized?.winning_ticket_id || winningBid?.group_ticket_id || null,
      });
    } catch (err) {
      setFinalizeError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    if (confirmAction.type === 'delete_auction') {
      await api.delete(`/auctions/${id}`, { reason });
      navigate('/auctions');
      return;
    }
    if (confirmAction.type === 'cancel_auction') {
      await api.post(`/auctions/${id}/cancel`, { reason });
      setBannerSuccess('Auction was cancelled.');
      setConfirmAction(null);
      loadAuction();
      loadBids();
      return;
    }
    if (confirmAction.type === 'delete_bid') {
      const b = confirmAction.bid;
      await api.delete(`/auctions/${id}/bids/${b.id}`, { reason });
      if (selectedWinner === String(b.id)) setSelectedWinner('');
      setBannerSuccess(`Bid of ${formatCurrency(b.bid_amount)} on Ticket #${b.ticket_number} was removed.`);
      setConfirmAction(null);
      loadAuction();
      loadBids();
    }
  }

  if (error && !auction) return <div className="banner-error">{error}</div>;
  if (!auction) return <div className="empty-state">Loading...</div>;

  const isScheduled = auction.status === 'scheduled';

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <GavelIcon size={18} />
          </span>
          <h2>
            {auction.group_name} <span className="badge">Month #{auction.installment_number}</span>{' '}
            <span className={`badge ${auction.status === 'cancelled' ? 'badge-danger' : auction.status === 'completed' ? 'badge-success' : ''}`}>
              {auction.status}
            </span>
          </h2>
        </div>
        <div className="table-actions">
          {auction.status === 'completed' && (
            <button className="btn btn-secondary" onClick={() => setShowWinnerNotify(true)}>
              Notify Winner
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
          {auction.status === 'completed' && auction.winning_member_name && (
            <button
              type="button"
              className="icon-btn"
              title="Send Winner WhatsApp Notification"
              aria-label="Send Winner WhatsApp Notification"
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
            </button>
          )}
          <Link to="/auctions" className="btn btn-secondary">Back to Auctions</Link>
        </div>
      </div>

      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="stat-grid">
        <Stat label="Status" value={auction.status} />
        <Stat label="Chit Value" value={formatCurrency(auction.chit_value)} />
        <Stat
          label="Min Auction Bid"
          value={auction.min_starting_amount != null ? formatCurrency(auction.min_starting_amount) : '-'}
        />
        <Stat
          label="Max Auction Bid"
          value={auction.max_starting_amount != null ? formatCurrency(auction.max_starting_amount) : '-'}
        />
        <Stat
          label="Expected Bid"
          value={auction.expected_discount_amount != null ? formatCurrency(auction.expected_discount_amount) : '-'}
        />
        {auction.discount_amount != null && <Stat label="Actual Discount" value={formatCurrency(auction.discount_amount)} />}
        {auction.prize_amount != null && <Stat label="Prize Amount" value={formatCurrency(auction.prize_amount)} />}
        {auction.dividend_per_ticket != null && <Stat label="Dividend / Ticket" value={formatCurrency(auction.dividend_per_ticket)} />}
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Bids</h3>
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
            <div className="empty-state">Loading bids...</div>
          ) : bids.length === 0 ? (
            <div className="empty-state">No bids recorded yet.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <SortableTh label="Ticket" column="ticket_number" sortBy={bidsParams.sortBy} sortDir={bidsParams.sortDir} onSort={bidsParams.setSort} />
                    <SortableTh label="Member" column="member_name" sortBy={bidsParams.sortBy} sortDir={bidsParams.sortDir} onSort={bidsParams.setSort} />
                    <SortableTh label="Bid (Discount)" column="bid_amount" sortBy={bidsParams.sortBy} sortDir={bidsParams.sortDir} onSort={bidsParams.setSort} />
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {bids.map((b) => (
                    <tr key={b.id} className={b.is_winner ? 'row-success' : undefined}>
                      <td>#{b.ticket_number}</td>
                      <td>{b.member_name}</td>
                      <td>{formatCurrency(b.bid_amount)}</td>
                      <td>
                        {b.is_winner ? (
                          <span className="badge badge-success">Winner</span>
                        ) : isScheduled ? (
                          <div className="table-actions">
                            <label>
                              <input
                                type="radio"
                                name="winner"
                                checked={selectedWinner === String(b.id)}
                                onChange={() => setSelectedWinner(String(b.id))}
                              /> Select as winner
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
            <div style={{ marginTop: 16 }}>
              {finalizeError && <div className="banner-error">{finalizeError}</div>}
              <button className="btn" disabled={!selectedWinner || busy} onClick={handleFinalize}>
                Finalize Auction
              </button>
            </div>
          )}
        </div>

        <div className="card">
          {isScheduled ? (
            <>
              <h3>Record Bid</h3>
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
              <h3>Dividend Allocation</h3>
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
                <div className="empty-state">Loading dividends...</div>
              ) : dividends.length === 0 ? (
                <div className="empty-state">No dividends recorded.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <SortableTh label="Ticket" column="ticket_number" sortBy={divParams.sortBy} sortDir={divParams.sortDir} onSort={divParams.setSort} />
                        <SortableTh label="Member" column="member_name" sortBy={divParams.sortBy} sortDir={divParams.sortDir} onSort={divParams.setSort} />
                        <SortableTh label="Dividend" column="amount" sortBy={divParams.sortBy} sortDir={divParams.sortDir} onSort={divParams.setSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {dividends.map((d) => (
                        <tr key={d.id}>
                          <td>#{d.ticket_number}</td>
                          <td>{d.member_name}</td>
                          <td>{formatCurrency(d.amount)}</td>
                        </tr>
                      ))}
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

      {showWinnerNotify && (
        <WhatsAppModal
          templateKey="auction_winner"
          context={{ auction_id: auction.id }}
          memberId={auction.winning_member_id}
          groupTicketId={auction.winning_ticket_id}
          onClose={() => setShowWinnerNotify(false)}
        />
      )}

      {whatsAppCtx && (
        <WhatsAppModal
          templateKey={whatsAppCtx.templateKey}
          context={whatsAppCtx.context}
          memberId={whatsAppCtx.memberId}
          groupTicketId={whatsAppCtx.groupTicketId}
          onClose={() => setWhatsAppCtx(null)}
        />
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
              ? `Permanently delete scheduled auction for "${auction.group_name}" (Month #${auction.installment_number})?`
              : confirmAction.type === 'cancel_auction'
                ? auction.status === 'completed'
                  ? `Cancel completed auction for "${auction.group_name}" (Month #${auction.installment_number})? This reverses the winning ticket status and dividend allocations while keeping audit history.`
                  : `Cancel scheduled auction for "${auction.group_name}" (Month #${auction.installment_number})?`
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

function Stat({ label, value }) {
  return (
    <div className="card stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
