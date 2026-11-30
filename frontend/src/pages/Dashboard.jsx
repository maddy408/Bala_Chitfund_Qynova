import { useEffect, useState } from 'react';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';

export default function Dashboard() {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/dashboard/summary')
      .then(setSummary)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Failed to load dashboard'));
  }, []);

  if (error) {
    return <div className="banner-error">{error}</div>;
  }

  if (!summary) {
    return <div className="empty-state">Loading dashboard...</div>;
  }

  return (
    <div>
      <div className="page-header">
        <h2>Dashboard</h2>
      </div>

      <div className="stat-grid">
        <StatCard label="Chit Groups" value={summary.groups.total} sub={`${summary.groups.active} active`} />
        <StatCard label="Members" value={summary.members.total} />
        <StatCard
          label="Tickets"
          value={summary.tickets.total}
          sub={`${summary.tickets.active} active · ${summary.tickets.won} won`}
        />
        <StatCard label="Collected Today" value={formatCurrency(summary.collections.today)} />
        <StatCard label="Collected This Month" value={formatCurrency(summary.collections.this_month)} />
        <StatCard label="Outstanding Dues" value={formatCurrency(summary.outstanding_dues)} />
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Upcoming Auctions</h3>
          {summary.upcoming_auctions.length === 0 ? (
            <div className="empty-state">No auctions scheduled.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Date</th>
                  <th>Type</th>
                </tr>
              </thead>
              <tbody>
                {summary.upcoming_auctions.map((a) => (
                  <tr key={a.id}>
                    <td>{a.group_name} ({a.group_code})</td>
                    <td>{formatDate(a.auction_date)}</td>
                    <td>{a.auction_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3>Recent Transactions</h3>
          {summary.recent_transactions.length === 0 ? (
            <div className="empty-state">No transactions yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Amount</th>
                  <th>Mode</th>
                </tr>
              </thead>
              <tbody>
                {summary.recent_transactions.map((t) => (
                  <tr key={t.id}>
                    <td>{t.member_name}</td>
                    <td>{formatCurrency(t.amount)}</td>
                    <td>{t.payment_mode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, sub }) {
  return (
    <div className="card stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
