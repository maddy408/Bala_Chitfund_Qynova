import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import PaymentModal from '../components/PaymentModal';
import WhatsAppModal from '../components/WhatsAppModal';

const STATUS_FILTERS = [
  { value: '', label: 'All Due (pending/partial/overdue)' },
  { value: 'overdue', label: 'Overdue Only' },
  { value: 'pending', label: 'Pending Only' },
  { value: 'partial', label: 'Partially Paid' },
];

export default function Collections() {
  const [due, setDue] = useState([]);
  const [payments, setPayments] = useState([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedInstallment, setSelectedInstallment] = useState(null);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [reminderInstallment, setReminderInstallment] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get(`/installments/due${status ? `?status=${status}` : ''}`),
      api.get('/payments?payment_type=collection'),
    ])
      .then(([d, p]) => {
        setDue(d);
        setPayments(p);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [status]);

  useEffect(load, [load]);

  function handleSaved(payment) {
    setSelectedInstallment(null);
    setLastReceipt(payment);
    load();
  }

  return (
    <div>
      <div className="page-header">
        <h2>Collections</h2>
      </div>

      {error && <div className="banner-error">{error}</div>}

      {lastReceipt && lastReceipt.queued && (
        <div className="card" style={{ marginBottom: 16, background: '#fff8e1' }}>
          You're offline — payment of {formatCurrency(lastReceipt.amount)} has been queued and will sync automatically once you're back online.
        </div>
      )}
      {lastReceipt && !lastReceipt.queued && (
        <div className="card" style={{ marginBottom: 16, background: '#e8f5e9' }}>
          Payment of {formatCurrency(lastReceipt.amount)} recorded successfully.{' '}
          <Link to={`/payments/${lastReceipt.id}/receipt`} target="_blank">View / Print Receipt</Link>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="field" style={{ maxWidth: 320 }}>
          <label>Filter</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Due Installments</h3>
        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : due.length === 0 ? (
          <div className="empty-state">Nothing due. All caught up!</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Group / Ticket</th>
                <th>Installment #</th>
                <th>Due Date</th>
                <th>Remaining</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {due.map((i) => (
                <tr key={i.id}>
                  <td>{i.member_name} ({i.member_phone})</td>
                  <td>{i.group_name} #{i.ticket_number}</td>
                  <td>{i.installment_number}</td>
                  <td>{formatDate(i.due_date)}</td>
                  <td>{formatCurrency(i.due_amount - i.paid_amount)}</td>
                  <td><span className="badge">{i.status}</span></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn" onClick={() => setSelectedInstallment(i)} style={{ marginRight: 8 }}>
                      Collect
                    </button>
                    <button className="btn btn-secondary" onClick={() => setReminderInstallment(i)}>
                      Remind
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h3>Recent Collections</h3>
        {payments.length === 0 ? (
          <div className="empty-state">No collections recorded yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Receipt #</th>
                <th>Member</th>
                <th>Group / Ticket</th>
                <th>Amount</th>
                <th>Mode</th>
                <th>Date</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{p.receipt_number}</td>
                  <td>{p.member_name}</td>
                  <td>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</td>
                  <td>{formatCurrency(p.amount)}</td>
                  <td>{p.payment_mode}</td>
                  <td>{formatDate(p.payment_date)}</td>
                  <td><Link to={`/payments/${p.id}/receipt`} target="_blank">Receipt</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selectedInstallment && (
        <PaymentModal
          installment={selectedInstallment}
          onClose={() => setSelectedInstallment(null)}
          onSaved={handleSaved}
        />
      )}

      {reminderInstallment && (
        <WhatsAppModal
          templateKey={reminderInstallment.status === 'partial' ? 'partial_payment_reminder' : reminderInstallment.status === 'overdue' ? 'overdue_reminder' : 'due_reminder'}
          context={{ installment_id: reminderInstallment.id }}
          memberId={reminderInstallment.member_id}
          groupTicketId={reminderInstallment.group_ticket_id}
          onClose={() => setReminderInstallment(null)}
        />
      )}
    </div>
  );
}
