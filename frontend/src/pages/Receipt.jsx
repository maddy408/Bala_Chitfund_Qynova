import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';

export default function Receipt() {
  const { id } = useParams();
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/payments/${id}/receipt`).then(setPayment).catch((err) => setError(err.message));
  }, [id]);

  if (error) return <div className="banner-error" style={{ margin: 24 }}>{error}</div>;
  if (!payment) return <div className="empty-state">Loading...</div>;

  return (
    <div style={{ maxWidth: 480, margin: '40px auto', fontFamily: 'monospace' }}>
      <div className="card">
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0 }}>Chit Fund Manager</h2>
          <div>Payment Receipt</div>
        </div>

        <hr />

        <table style={{ width: '100%', fontSize: 14 }}>
          <tbody>
            <tr><td>Receipt No.</td><td style={{ textAlign: 'right' }}>{payment.receipt_number}</td></tr>
            <tr><td>Date</td><td style={{ textAlign: 'right' }}>{formatDate(payment.payment_date)}</td></tr>
            <tr><td>Member</td><td style={{ textAlign: 'right' }}>{payment.member_name} ({payment.member_code})</td></tr>
            <tr><td>Phone</td><td style={{ textAlign: 'right' }}>{payment.member_phone}</td></tr>
            {payment.group_name && (
              <tr><td>Group / Ticket</td><td style={{ textAlign: 'right' }}>{payment.group_name} #{payment.ticket_number}</td></tr>
            )}
            {payment.installment_number && (
              <tr><td>Installment #</td><td style={{ textAlign: 'right' }}>{payment.installment_number}</td></tr>
            )}
            <tr><td>Payment Mode</td><td style={{ textAlign: 'right' }}>{payment.payment_mode}</td></tr>
            {payment.transaction_reference && (
              <tr><td>Reference</td><td style={{ textAlign: 'right' }}>{payment.transaction_reference}</td></tr>
            )}
          </tbody>
        </table>

        <hr />

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 700 }}>
          <span>Amount</span>
          <span>{formatCurrency(payment.amount)}</span>
        </div>

        <hr />

        <div style={{ textAlign: 'center', fontSize: 12, color: '#6b7a7b', marginTop: 12 }}>
          This is a system-generated receipt.
        </div>

        <button className="btn btn-block" style={{ marginTop: 20 }} onClick={() => window.print()}>
          Print
        </button>
      </div>
    </div>
  );
}
