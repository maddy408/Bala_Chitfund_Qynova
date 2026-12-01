import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../services/api';
import { outboxGet } from '../offline/db';
import { formatCurrency, formatDate } from '../utils/format';

export default function Receipt() {
  const { id, uuid } = useParams();
  const [payment, setPayment] = useState(null);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/settings').then(setSettings).catch(() => {});

    if (uuid) {
      outboxGet(uuid)
        .then((entry) => {
          if (!entry) {
            setError('Offline receipt not found (it may have already synced).');
            return;
          }
          setPayment({
            receipt_number: `PENDING-${entry.uuid.slice(0, 8).toUpperCase()}`,
            payment_date: entry.body.payment_date,
            member_name: entry.meta?.member_name || 'Member',
            member_code: entry.meta?.member_code || '',
            member_phone: entry.meta?.member_phone || '',
            group_name: entry.meta?.group_name || '',
            ticket_number: entry.meta?.ticket_number || '',
            installment_number: entry.meta?.installment_number || '',
            payment_mode: entry.body.payment_mode,
            transaction_reference: entry.body.transaction_reference || '',
            amount: entry.body.amount,
            is_offline: true,
            sync_status: entry.status === 'failed' ? 'Failed Sync' : 'Pending Sync',
          });
        })
        .catch((err) => setError(err.message));
    } else {
      api.get(`/payments/${id}/receipt`).then(setPayment).catch((err) => setError(err.message));
    }
  }, [id, uuid]);

  if (error) return <div className="banner-error" style={{ margin: 24 }}>{error}</div>;
  if (!payment) return <div className="empty-state">Loading...</div>;

  const companyName = settings?.company_name?.trim() || 'Chit Fund Manager';
  const footerNote = settings?.receipt_footer_note?.trim() || 'This is a system-generated receipt.';

  return (
    <div style={{ maxWidth: 480, margin: '40px auto', fontFamily: 'monospace' }}>
      <div className="card">
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0 }}>{companyName}</h2>
          <div>{payment.is_offline ? 'Provisional Offline Receipt' : 'Payment Receipt'}</div>
        </div>

        <hr />

        <table style={{ width: '100%', fontSize: 14 }}>
          <tbody>
            <tr><td>Receipt No.</td><td style={{ textAlign: 'right' }}>{payment.receipt_number}</td></tr>
            {payment.is_offline && (
              <tr><td>Sync Status</td><td style={{ textAlign: 'right' }}>{payment.sync_status}</td></tr>
            )}
            <tr><td>Date</td><td style={{ textAlign: 'right' }}>{formatDate(payment.payment_date)}</td></tr>
            <tr>
              <td>Member</td>
              <td style={{ textAlign: 'right' }}>
                {payment.member_name}{payment.member_code ? ` (${payment.member_code})` : ''}
              </td>
            </tr>
            {payment.member_phone && (
              <tr><td>Phone</td><td style={{ textAlign: 'right' }}>{payment.member_phone}</td></tr>
            )}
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
          {footerNote}
        </div>

        <button className="btn btn-block" style={{ marginTop: 20 }} onClick={() => window.print()}>
          Print
        </button>
      </div>
    </div>
  );
}
