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
  queueAuctionInterestedAdd,
  queueAuctionInterestedRemove,
  resolveSyncedAuctionId,
} from '../offline/sync';
import Modal from '../components/Modal';
import DisburseModal from '../components/DisburseModal';
import ConfirmDialog from '../components/ConfirmDialog';
import Pagination from '../components/Pagination';
import SortableTh from '../components/SortableTh';
import SearchableSelect from '../components/SearchableSelect';
import CachedDataBanner from '../components/CachedDataBanner';
import { usePaginatedParams } from '../hooks/usePaginatedParams';
import { GavelIcon } from '../components/ThemeIcons';
import { BanknoteIcon, TrashIcon } from '../components/ActionIcons';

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
  const [error, setError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [bidForm, setBidForm] = useState({ group_ticket_id: '', bid_amount: '' });
  const [bidError, setBidError] = useState('');
  const [finalizeError, setFinalizeError] = useState('');
  const [selectedWinner, setSelectedWinner] = useState('');
  const [confirmTicketId, setConfirmTicketId] = useState('');
  const [confirmDiscount, setConfirmDiscount] = useState('');
  const [busy, setBusy] = useState(false);
  const [showFinalizeConfirm, setShowFinalizeConfirm] = useState(false);
  const [showSettleModal, setShowSettleModal] = useState(false);
  const [activeTab, setActiveTab] = useState('bids');
  const [interestedSearch, setInterestedSearch] = useState('');
  const [selectedInterestedIds, setSelectedInterestedIds] = useState([]);
  const [interestedError, setInterestedError] = useState('');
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
    window.addEventListener('chitfund:outbox-changed', onSynced);
    return () => {
      window.removeEventListener('chitfund:outbox-synced', onSynced);
      window.removeEventListener('chitfund:outbox-changed', onSynced);
    };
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
    if (!bidForm.group_ticket_id) {
      setBidError('Please select a ticket.');
      return;
    }
    const existingBids = [...(Array.isArray(auction?.bids) ? auction.bids : []), ...bids];
    if (existingBids.some((b) => String(b.group_ticket_id) === String(bidForm.group_ticket_id))) {
      setBidError('A bid has already been recorded for this ticket in this auction.');
      return;
    }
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

  async function handleAddInterested() {
    if (selectedInterestedIds.length === 0) return;
    setInterestedError('');
    setBusy(true);
    const ticketIds = selectedInterestedIds.map((tid) => (isOfflineId(tid) ? tid : Number(tid)));
    const metaItems = (auction?.eligible_tickets || [])
      .filter((tk) => selectedInterestedIds.includes(String(tk.id)))
      .map((tk) => ({
        group_ticket_id: tk.id,
        ticket_number: tk.ticket_number,
        member_id: tk.member_id,
        member_name: tk.member_name || 'Member',
        member_phone: tk.member_phone || '',
      }));
    const offlineOnly =
      isOfflineId(id) ||
      selectedInterestedIds.some((tid) => isOfflineId(tid)) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionInterestedAdd(id, ticketIds, metaItems);
        setSelectedInterestedIds([]);
        loadAuction();
        return;
      }
      await api.post(`/auctions/${id}/interested-members`, { group_ticket_ids: ticketIds });
      setSelectedInterestedIds([]);
      loadAuction();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionInterestedAdd(id, ticketIds, metaItems);
        setSelectedInterestedIds([]);
        loadAuction();
        return;
      }
      setInterestedError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveInterested(ticketId) {
    setInterestedError('');
    setBusy(true);
    const offlineOnly =
      isOfflineId(id) ||
      isOfflineId(ticketId) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionInterestedRemove(id, ticketId);
        loadAuction();
        return;
      }
      await api.delete(`/auctions/${id}/interested-members/${ticketId}`);
      loadAuction();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionInterestedRemove(id, ticketId);
        loadAuction();
        return;
      }
      setInterestedError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleFinalize() {
    setFinalizeError('');
    if (selectedWinner) {
      const b = bids.find((x) => String(x.id) === String(selectedWinner));
      setConfirmTicketId(b ? String(b.group_ticket_id) : '');
      setConfirmDiscount(b ? String(b.bid_amount) : '');
    } else if (bids.length > 0) {
      const topBid = bids[0];
      setSelectedWinner(String(topBid.id));
      setConfirmTicketId(String(topBid.group_ticket_id));
      setConfirmDiscount(String(topBid.bid_amount));
    } else {
      setSelectedWinner('');
      setConfirmTicketId('');
      setConfirmDiscount('');
    }
    setShowFinalizeConfirm(true);
  }

  async function confirmFinalize() {
    const winningBid = selectedWinner ? bids.find((b) => String(b.id) === String(selectedWinner)) : null;
    const targetTicketId = winningBid ? winningBid.group_ticket_id : confirmTicketId;
    if (!winningBid && !targetTicketId) {
      setFinalizeError('Please select a winning chit member/ticket.');
      return;
    }

    const ticketObj = (auction?.eligible_tickets || []).find((t) => String(t.id) === String(targetTicketId));
    const discountAmt = winningBid ? Number(winningBid.bid_amount || 0) : Number(confirmDiscount || 0);
    if (!winningBid && (!Number.isFinite(discountAmt) || discountAmt <= 0)) {
      setFinalizeError('Please enter a valid bid / discount amount greater than zero.');
      return;
    }

    setFinalizeError('');
    setBusy(true);
    const chitVal = Number(auction?.chit_value || 0);
    const ticketCount = Math.max(1, Number(auction?.ticket_count || 1));
    const prizeAmt = Math.max(0, chitVal - discountAmt);
    const divPerTicket = Math.round((discountAmt / ticketCount) * 100) / 100;
    const collectionPerTicket = Math.round((prizeAmt / ticketCount) * 100) / 100;
    const finMeta = {
      group_id: auction?.group_id ?? null,
      group_name: auction?.group_name || '',
      group_code: auction?.group_code || '',
      chit_value: chitVal,
      ticket_count: ticketCount,
      monthly_installment: Number(auction?.monthly_installment || 0),
      winner_extra_monthly_amount: Number(auction?.winner_extra_monthly_amount || 0),
      installment_number: auction?.installment_number ?? null,
      auction_date: auction?.auction_date ?? null,
      winning_ticket_id: targetTicketId ?? null,
      winning_ticket_number: winningBid?.ticket_number ?? ticketObj?.ticket_number ?? null,
      winning_member_id: winningBid?.member_id ?? ticketObj?.member_id ?? null,
      winning_member_name: winningBid?.member_name || ticketObj?.member_name || 'Winner',
      winning_member_phone: winningBid?.member_phone || ticketObj?.member_phone || '',
      discount_amount: discountAmt,
      prize_amount: prizeAmt,
      dividend_per_ticket: divPerTicket,
      collection_per_ticket: collectionPerTicket,
    };

    const payload = winningBid
      ? { winning_bid_id: isOfflineId(selectedWinner) ? selectedWinner : Number(selectedWinner) }
      : {
        winning_ticket_id: isOfflineId(targetTicketId) ? targetTicketId : Number(targetTicketId),
        discount_amount: discountAmt,
      };

    const offlineOnly =
      isOfflineId(id) ||
      (winningBid && isOfflineId(selectedWinner)) ||
      (!winningBid && isOfflineId(targetTicketId)) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionFinalize(id, payload, finMeta);
        setShowFinalizeConfirm(false);
        setBannerSuccess('Auction confirmed & winner auto-approved offline (queued for sync). Payment remains unpaid until settled.');
        loadAuction();
        loadBids();
        return;
      }
      const finalized = await api.post(`/auctions/${id}/finalize`, payload);
      setShowFinalizeConfirm(false);
      setBannerSuccess('Auction confirmed and winner automatically approved. Record settlement when prize is paid.');
      loadAuction();
      loadBids();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionFinalize(id, payload, finMeta);
        setShowFinalizeConfirm(false);
        setBannerSuccess('Auction confirmed & winner auto-approved offline (queued for sync). Payment remains unpaid until settled.');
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

  async function handleAddInterested() {
    if (selectedInterestedIds.length === 0) return;
    setInterestedError('');
    setBusy(true);
    const ticketIds = selectedInterestedIds.map((tid) => (isOfflineId(tid) ? tid : Number(tid)));
    const metaItems = (auction?.eligible_tickets || [])
      .filter((tk) => selectedInterestedIds.includes(String(tk.id)))
      .map((tk) => ({
        group_ticket_id: tk.id,
        ticket_number: tk.ticket_number,
        member_id: tk.member_id,
        member_name: tk.member_name || 'Member',
        member_phone: tk.member_phone || '',
      }));
    const offlineOnly =
      isOfflineId(id) ||
      selectedInterestedIds.some((tid) => isOfflineId(tid)) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionInterestedAdd(id, ticketIds, metaItems);
        setSelectedInterestedIds([]);
        loadAuction();
        return;
      }
      await api.post(`/auctions/${id}/interested-members`, { group_ticket_ids: ticketIds });
      setSelectedInterestedIds([]);
      loadAuction();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionInterestedAdd(id, ticketIds, metaItems);
        setSelectedInterestedIds([]);
        loadAuction();
        return;
      }
      setInterestedError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveInterested(ticketId) {
    setInterestedError('');
    setBusy(true);
    const offlineOnly =
      isOfflineId(id) ||
      isOfflineId(ticketId) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueAuctionInterestedRemove(id, ticketId);
        loadAuction();
        return;
      }
      await api.delete(`/auctions/${id}/interested-members/${ticketId}`);
      loadAuction();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueAuctionInterestedRemove(id, ticketId);
        loadAuction();
        return;
      }
      setInterestedError(err.message);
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
  const eligibleTickets = Array.isArray(auction.eligible_tickets) ? auction.eligible_tickets : [];
  const selectedBid = bids.find((b) => String(b.id) === String(selectedWinner)) || null;
  const selectedEligibleTicket = eligibleTickets.find((t) => String(t.id) === String(confirmTicketId)) || null;
  const modalDiscount = selectedBid ? Number(selectedBid.bid_amount || 0) : Number(confirmDiscount || 0);
  const modalChitVal = Number(auction.chit_value || 0);
  const modalTicketCount = Math.max(1, Number(auction.ticket_count || 1));
  const modalPrize = Number.isFinite(modalDiscount) && modalDiscount > 0 ? Math.max(0, modalChitVal - modalDiscount) : null;
  const modalDividend = Number.isFinite(modalDiscount) && modalDiscount > 0 ? Math.round((modalDiscount / modalTicketCount) * 100) / 100 : null;
  const modalCollectionPerTicket = modalPrize != null ? Math.round((modalPrize / modalTicketCount) * 100) / 100 : null;
  const paidAmount = Number(auction.paid_amount ?? 0);
  const prizeAmountNum = Number(auction.prize_amount ?? 0);
  const remainingBalance = Number(auction.remaining_balance ?? Math.max(0, prizeAmountNum - paidAmount));
  const settlementStatusLabel =
    auction.payment_status_label ||
    (paidAmount > 0 && remainingBalance <= 0 ? 'Fully Paid' : paidAmount > 0 ? 'Partially Paid' : 'Unpaid');
  const settlementBadgeClass =
    remainingBalance <= 0 && paidAmount > 0 ? 'badge badge-success' : 'badge badge-warning';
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
        {auction.prize_amount != null && (
          <div className="auction-meta-item">
            <span className="auction-meta-label">Collection Per Ticket:</span>
            <span className="auction-meta-value">
              {formatCurrency(Math.round((Number(auction.prize_amount) / Math.max(1, Number(auction.ticket_count || 1))) * 100) / 100)}
            </span>
          </div>
        )}
      </div>

      {auction.status === 'completed' && auction.winning_member_name && (
        <div
          className="card card-subtle"
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18, fontSize: 13.5 }}>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>{t('auctions.winner')}: </span>
              <strong>{auction.winning_member_name}</strong>{' '}
              <span className="badge badge-success">Ticket #{auction.winning_ticket_number}</span>
            </div>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>{t('auctions.winnerApproval')}: </span>
              <span className="badge badge-success">{t('auctions.autoApproved')}</span>
            </div>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>{t('auctions.prizeSettlement')}: </span>
              <span className={settlementBadgeClass}>{settlementStatusLabel}</span>
            </div>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>{t('auctions.paidAmount')}: </span>
              <strong>{formatCurrency(paidAmount)}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>{t('auctions.remainingAmount')}: </span>
              <strong>{formatCurrency(remainingBalance)}</strong>
            </div>
          </div>
          {remainingBalance > 0 && (
            <button
              type="button"
              className="btn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={() => setShowSettleModal(true)}
            >
              <BanknoteIcon />
              <span>{t('auctions.recordSettlement')}</span>
            </button>
          )}
        </div>
      )}

      {(() => {
        const interestedList = Array.isArray(auction.interested_members) ? auction.interested_members : [];
        const interestedTicketIdSet = new Set(interestedList.map((im) => String(im.group_ticket_id)));
        const biddedTicketIdSet = new Set(
          [...(Array.isArray(auction.bids) ? auction.bids : []), ...bids].map((b) => String(b.group_ticket_id))
        );
        const availableBidTickets = eligibleTickets.filter(
          (tk) => (!tk.status || tk.status === 'active') && !biddedTicketIdSet.has(String(tk.id))
        );
        const orderedBidTickets = [
          ...availableBidTickets.filter((tk) => interestedTicketIdSet.has(String(tk.id))),
          ...availableBidTickets.filter((tk) => !interestedTicketIdSet.has(String(tk.id))),
        ];
        const bidTicketOptions = orderedBidTickets.map((tk) => ({
          value: String(tk.id),
          label: `Ticket #${tk.ticket_number} — ${tk.member_name || 'Member'}`,
          searchText: `Ticket #${tk.ticket_number} ${tk.ticket_number} ${tk.member_name || ''} ${tk.member_code || ''} ${tk.member_phone || ''}`,
          badge: interestedTicketIdSet.has(String(tk.id)) ? 'Interested' : undefined,
        }));
        const availableForInterest = eligibleTickets.filter((tk) => !interestedTicketIdSet.has(String(tk.id)));
        const qInt = interestedSearch.trim().toLowerCase();
        const filteredForInterest = qInt
          ? availableForInterest.filter((tk) =>
            String(tk.ticket_number || '').toLowerCase().includes(qInt) ||
            String(tk.member_name || '').toLowerCase().includes(qInt) ||
            String(tk.member_phone || '').toLowerCase().includes(qInt)
          )
          : availableForInterest;

        const tabs = [
          { key: 'bids', label: `${t('auctions.bidsTab')} (${bidsPagination.total_records ?? bids.length})` },
          { key: 'interested', label: `${t('auctions.interestedMembers')} (${interestedList.length})` },
          { key: 'dividends', label: `${t('auctions.dividendAllocation')} (${divPagination.total_records ?? dividends.length})` },
        ];

        return (
          <div>
            <nav className="report-tabs-bar" aria-label="Auction sections">
              <div className="section-nav-list" role="tablist" aria-label="Auction sections">
                {tabs.map((tab) => {
                  const isActive = activeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`section-nav-pill${isActive ? ' active' : ''}`}
                      onClick={() => setActiveTab(tab.key)}
                    >
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            {activeTab === 'bids' && (
              <div className={isScheduled ? 'grid-2 auction-detail-grid' : undefined}>
                <div className="card auction-table-card">
                  <div className="auction-table-card-header">
                    <h3>{t('auctions.bidsTab')}</h3>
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

                  {isScheduled && (bids.length > 0 || eligibleTickets.length > 0) && (
                    <div style={{ marginTop: 12 }}>
                      {finalizeError && <div className="banner-error">{finalizeError}</div>}
                      <button className="btn" disabled={busy} onClick={handleFinalize}>
                        Confirm Auction &amp; Select Winner
                      </button>
                    </div>
                  )}
                </div>

                {isScheduled && (
                  <div className="card auction-table-card">
                    <div className="auction-table-card-header">
                      <h3>Record Bid</h3>
                    </div>
                    <form className="compact-form" onSubmit={handleBid}>
                      {bidError && <div className="banner-error">{bidError}</div>}
                      <div className="form-grid form-grid-2">
                        <div className="field">
                          <label>Ticket *</label>
                          <SearchableSelect
                            value={bidForm.group_ticket_id}
                            onChange={(val) => setBidForm((f) => ({ ...f, group_ticket_id: val }))}
                            options={bidTicketOptions}
                            placeholder="Select eligible ticket..."
                            searchPlaceholder="Search ticket # or member..."
                            emptyText="No eligible tickets available"
                            ariaLabel="Ticket"
                          />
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
                  </div>
                )}
              </div>
            )}

            {activeTab === 'interested' && (
              <div className={isScheduled ? 'grid-2 auction-detail-grid' : undefined}>
                <div className="card auction-table-card">
                  <div className="auction-table-card-header">
                    <h3>{t('auctions.interestedMembers')}</h3>
                    <span style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                      {interestedList.length} selected
                    </span>
                  </div>
                  {interestedError && <div className="banner-error">{interestedError}</div>}
                  {interestedList.length === 0 ? (
                    <div className="empty-state empty-state-compact">{t('auctions.noInterestedMembers')}</div>
                  ) : (
                    <div className="table-wrap">
                      <table className="auction-table-compact">
                        <thead>
                          <tr>
                            <th>{t('common.sno')}</th>
                            <th>Ticket</th>
                            <th>Member</th>
                            <th>Phone</th>
                            {isScheduled && <th></th>}
                          </tr>
                        </thead>
                        <tbody>
                          {interestedList.map((im, idx) => (
                            <tr key={im.group_ticket_id}>
                              <td>{idx + 1}</td>
                              <td>#{im.ticket_number}</td>
                              <td><strong>{im.member_name}</strong></td>
                              <td>{im.member_phone || '-'}</td>
                              {isScheduled && (
                                <td>
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn-danger"
                                    title={t('auctions.remove')}
                                    aria-label={t('auctions.remove')}
                                    disabled={busy}
                                    onClick={() => handleRemoveInterested(im.group_ticket_id)}
                                  >
                                    <TrashIcon />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {isScheduled && (
                  <div className="card auction-table-card">
                    <div className="auction-table-card-header">
                      <h3>{t('auctions.addInterestedMembers')}</h3>
                    </div>
                    <div className="compact-form">
                      <div className="field" style={{ marginBottom: 8 }}>
                        <input
                          placeholder={t('auctions.searchEligibleTickets')}
                          value={interestedSearch}
                          onChange={(e) => setInterestedSearch(e.target.value)}
                        />
                      </div>
                      <div className="assign-member-list" style={{ maxHeight: 240, border: '1px solid var(--color-border)', borderRadius: 8, padding: 6 }}>
                        {filteredForInterest.length === 0 ? (
                          <div className="empty-state empty-state-compact">{t('auctions.noEligibleTickets')}</div>
                        ) : (
                          filteredForInterest.map((tk) => {
                            const key = String(tk.id);
                            const checked = selectedInterestedIds.includes(key);
                            return (
                              <label key={tk.id} className="assign-member-row" style={{ cursor: 'pointer', margin: 0 }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedInterestedIds((prev) =>
                                        prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]
                                      )
                                    }
                                  />
                                  <span>
                                    <strong>Ticket #{tk.ticket_number}</strong> — {tk.member_name || 'Member'}
                                    {tk.member_phone ? ` (${tk.member_phone})` : ''}
                                  </span>
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                      <div className="form-actions" style={{ marginTop: 10 }}>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy || selectedInterestedIds.length === 0}
                          onClick={handleAddInterested}
                        >
                          {t('auctions.addSelected')} ({selectedInterestedIds.length})
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'dividends' && (
              <div className="card auction-table-card">
                <div className="auction-table-card-header">
                  <h3>{t('auctions.dividendAllocation')}</h3>
                </div>
                {isScheduled ? (
                  <div className="empty-state empty-state-compact">{t('auctions.dividendsPendingNotice')}</div>
                ) : (
                  <>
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
            )}
          </div>
        );
      })()}

      {showFinalizeConfirm && (
        <Modal
          title="Confirm Auction & Select Winner"
          onClose={() => !busy && setShowFinalizeConfirm(false)}
          width={540}
        >
          <div className="modal-form compact-form">
            <div className="form-fields">
              {finalizeError && <div className="banner-error">{finalizeError}</div>}

              {bids.length > 0 && (
                <div className="field">
                  <label>Select Winning Bid</label>
                  <select
                    value={selectedWinner}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedWinner(val);
                      if (val) {
                        const b = bids.find((x) => String(x.id) === String(val));
                        if (b) {
                          setConfirmTicketId(String(b.group_ticket_id));
                          setConfirmDiscount(String(b.bid_amount));
                        }
                      }
                    }}
                  >
                    <option value="">-- Or choose an eligible ticket below --</option>
                    {bids.map((b) => (
                      <option key={b.id} value={b.id}>
                        Ticket #{b.ticket_number} — {b.member_name} (Bid: {formatCurrency(b.bid_amount)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {!selectedWinner && (
                <div className="form-grid form-grid-2">
                  <div className="field">
                    <label>Winning Chit Member / Ticket *</label>
                    <select
                      value={confirmTicketId}
                      onChange={(e) => setConfirmTicketId(e.target.value)}
                    >
                      <option value="">Select eligible member/ticket...</option>
                      {eligibleTickets.map((t) => (
                        <option key={t.id} value={t.id}>
                          Ticket #{t.ticket_number} — {t.member_name || 'Member'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Bid / Discount Amount (₹) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={confirmDiscount}
                      onChange={(e) => setConfirmDiscount(e.target.value)}
                      placeholder="Enter winning discount"
                    />
                  </div>
                </div>
              )}

              <div className="card card-subtle" style={{ padding: 14 }}>
                <div style={{ display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Winner</span>
                    <strong>
                      {selectedBid
                        ? `${selectedBid.member_name} (Ticket #${selectedBid.ticket_number})`
                        : selectedEligibleTicket
                          ? `${selectedEligibleTicket.member_name || 'Member'} (Ticket #${selectedEligibleTicket.ticket_number})`
                          : 'Not selected'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Prize Amount</span>
                    <strong>{modalPrize != null ? formatCurrency(modalPrize) : '-'}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Dividend Per Ticket</span>
                    <strong>{modalDividend != null ? formatCurrency(modalDividend) : '-'}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-muted)' }}>Collection Per Ticket</span>
                    <strong>{modalCollectionPerTicket != null ? formatCurrency(modalCollectionPerTicket) : '-'}</strong>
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
                Confirming will permanently record the winner, auto-approve them for prize settlement, lock in dividends, and exclude the winning ticket from future auctions. Payment status will remain <strong>Unpaid</strong> until you record a Settlement.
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
                disabled={busy || (!selectedBid && (!confirmTicketId || !(Number(confirmDiscount) > 0)))}
              >
                {busy ? 'Confirming...' : 'Confirm & Approve Winner'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {showSettleModal && auction.status === 'completed' && (
        <DisburseModal
          row={{
            id: auction.id,
            group_id: auction.group_id,
            group_name: auction.group_name,
            group_code: auction.group_code,
            winning_ticket_number: auction.winning_ticket_number,
            winning_member_name: auction.winning_member_name,
            winning_member_phone: auction.winning_member_phone,
            prize_amount: auction.prize_amount,
            computed_prize: auction.prize_amount,
            paid_amount: paidAmount,
          }}
          onClose={() => setShowSettleModal(false)}
          onSaved={(payment) => {
            setShowSettleModal(false);
            setBannerSuccess(
              payment?.queued
                ? 'Prize settlement queued for sync.'
                : payment?.is_fully_paid
                  ? 'Prize settlement recorded. Payment status is now Fully Paid.'
                  : 'Partial prize settlement recorded.'
            );
            loadAuction();
          }}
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
