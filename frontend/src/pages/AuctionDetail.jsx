import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import WhatsAppModal from '../components/WhatsAppModal';

export default function AuctionDetail() {
  const { id } = useParams();
  const [auction, setAuction] = useState(null);
  const [error, setError] = useState('');
  const [bidForm, setBidForm] = useState({ group_ticket_id: '', bid_amount: '' });
  const [bidError, setBidError] = useState('');
  const [finalizeError, setFinalizeError] = useState('');
  const [selectedWinner, setSelectedWinner] = useState('');
  const [busy, setBusy] = useState(false);
  const [showWinnerNotify, setShowWinnerNotify] = useState(false);

  const load = useCallback(() => {
    api.get(`/auctions/${id}`).then(setAuction).catch((err) => setError(err.message));
  }, [id]);

  useEffect(load, [load]);

  async function handleBid(e) {
    e.preventDefault();
    setBidError('');
    setBusy(true);
    try {
      await api.post(`/auctions/${id}/bids`, bidForm);
      setBidForm({ group_ticket_id: '', bid_amount: '' });
      load();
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
      await api.post(`/auctions/${id}/finalize`, { winning_bid_id: Number(selectedWinner) });
      load();
    } catch (err) {
      setFinalizeError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <div className="banner-error">{error}</div>;
  if (!auction) return <div className="empty-state">Loading...</div>;

  const isScheduled = auction.status === 'scheduled';

  return (
    <div>
      <div className="page-header">
        <h2>{auction.group_name} <span className="badge">Month #{auction.installment_number}</span></h2>
        <div>
          {auction.status === 'completed' && (
            <button className="btn btn-secondary" style={{ marginRight: 8 }} onClick={() => setShowWinnerNotify(true)}>
              Notify Winner
            </button>
          )}
          <Link to="/auctions" className="btn btn-secondary">Back to Auctions</Link>
        </div>
      </div>

      <div className="stat-grid">
        <Stat label="Status" value={auction.status} />
        <Stat label="Chit Value" value={formatCurrency(auction.chit_value)} />
        <Stat
          label="Min Starting Amount"
          value={auction.min_starting_amount != null ? formatCurrency(auction.min_starting_amount) : '-'}
        />
        <Stat
          label="Max Starting Amount"
          value={auction.max_starting_amount != null ? formatCurrency(auction.max_starting_amount) : '-'}
        />
        <Stat
          label="Expected Discount"
          value={auction.expected_discount_amount != null ? formatCurrency(auction.expected_discount_amount) : '-'}
        />
        {auction.discount_amount != null && <Stat label="Actual Discount" value={formatCurrency(auction.discount_amount)} />}
        {auction.prize_amount != null && <Stat label="Prize Amount" value={formatCurrency(auction.prize_amount)} />}
        {auction.dividend_per_ticket != null && <Stat label="Dividend / Ticket" value={formatCurrency(auction.dividend_per_ticket)} />}
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Bids</h3>
          {auction.bids.length === 0 ? (
            <div className="empty-state">No bids recorded yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Member</th>
                  <th>Bid (Discount)</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {auction.bids.map((b) => (
                  <tr key={b.id} style={b.is_winner ? { background: '#e8f5e9' } : undefined}>
                    <td>#{b.ticket_number}</td>
                    <td>{b.member_name}</td>
                    <td>{formatCurrency(b.bid_amount)}</td>
                    <td>
                      {b.is_winner ? (
                        <span className="badge">Winner</span>
                      ) : isScheduled ? (
                        <label>
                          <input
                            type="radio"
                            name="winner"
                            checked={selectedWinner === String(b.id)}
                            onChange={() => setSelectedWinner(String(b.id))}
                          /> Select as winner
                        </label>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {isScheduled && auction.bids.length > 0 && (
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
              <form onSubmit={handleBid}>
                {bidError && <div className="banner-error">{bidError}</div>}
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
                <button className="btn btn-block" type="submit" disabled={busy}>
                  Record Bid
                </button>
              </form>
            </>
          ) : (
            <>
              <h3>Dividend Allocation</h3>
              {auction.dividends.length === 0 ? (
                <div className="empty-state">No dividends recorded.</div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Member</th>
                      <th>Dividend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auction.dividends.map((d) => (
                      <tr key={d.id}>
                        <td>#{d.ticket_number}</td>
                        <td>{d.member_name}</td>
                        <td>{formatCurrency(d.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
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
