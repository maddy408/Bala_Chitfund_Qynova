import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import ScheduleAuctionModal from '../components/ScheduleAuctionModal';

export default function Auctions() {
  const [auctions, setAuctions] = useState([]);
  const [groups, setGroups] = useState([]);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);

  function load() {
    Promise.all([api.get('/auctions'), api.get('/groups')])
      .then(([a, g]) => { setAuctions(a); setGroups(g); })
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  return (
    <div>
      <div className="page-header">
        <h2>Auctions</h2>
        <button className="btn" onClick={() => setShowModal(true)}>+ Schedule Auction</button>
      </div>

      {error && <div className="banner-error">{error}</div>}

      <div className="card">
        {auctions.length === 0 ? (
          <div className="empty-state">No auctions scheduled yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Group</th>
                <th>Month #</th>
                <th>Date</th>
                <th>Type</th>
                <th>Status</th>
                <th>Min Starting</th>
                <th>Max Starting</th>
                <th>Expected Discount</th>
                <th>Winner</th>
                <th>Actual Discount</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {auctions.map((a) => (
                <tr key={a.id}>
                  <td>{a.group_name} ({a.group_code})</td>
                  <td>{a.installment_number}</td>
                  <td>{formatDate(a.auction_date)}</td>
                  <td>{a.auction_type}</td>
                  <td><span className="badge">{a.status}</span></td>
                  <td>{a.min_starting_amount != null ? formatCurrency(a.min_starting_amount) : '-'}</td>
                  <td>{a.max_starting_amount != null ? formatCurrency(a.max_starting_amount) : '-'}</td>
                  <td>{a.expected_discount_amount != null ? formatCurrency(a.expected_discount_amount) : '-'}</td>
                  <td>{a.winning_member_name ? `${a.winning_member_name} #${a.winning_ticket_number}` : '-'}</td>
                  <td>{a.discount_amount != null ? formatCurrency(a.discount_amount) : '-'}</td>
                  <td><Link to={`/auctions/${a.id}`}>Manage</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal && (
        <ScheduleAuctionModal
          groups={groups}
          onClose={() => setShowModal(false)}
          onSaved={() => { setShowModal(false); load(); }}
        />
      )}
    </div>
  );
}
