import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';

export default function MemberLedger() {
  const { id } = useParams();
  const [member, setMember] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get(`/members/${id}`), api.get(`/members/${id}/ledger`)])
      .then(([m, l]) => {
        setMember(m);
        setLedger(l);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) return <div className="banner-error">{error}</div>;
  if (!member || !ledger) return <div className="empty-state">Loading...</div>;

  return (
    <div>
      <div className="page-header">
        <h2>{member.name}'s Ledger</h2>
        <Link to="/members" className="btn btn-secondary">
          Back to Members
        </Link>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <strong>{member.member_code}</strong> · {member.phone} {member.email ? `· ${member.email}` : ''}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Tickets</h3>
        {ledger.tickets.length === 0 ? (
          <div className="empty-state">No tickets allocated yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Group</th>
                <th>Ticket #</th>
                <th>Chit Value</th>
                <th>Monthly Installment</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {ledger.tickets.map((t) => (
                <tr key={t.id}>
                  <td>{t.group_name} ({t.group_code})</td>
                  <td>{t.ticket_number}</td>
                  <td>{formatCurrency(t.chit_value)}</td>
                  <td>{formatCurrency(t.monthly_installment)}</td>
                  <td><span className="badge">{t.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h3>Payment History</h3>
        {ledger.payments.length === 0 ? (
          <div className="empty-state">No payments recorded yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Group / Ticket</th>
                <th>Type</th>
                <th>Amount</th>
                <th>Mode</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {ledger.payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.payment_date)}</td>
                  <td>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</td>
                  <td>{p.payment_type}</td>
                  <td>{formatCurrency(p.amount)}</td>
                  <td>{p.payment_mode}</td>
                  <td><span className="badge">{p.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
