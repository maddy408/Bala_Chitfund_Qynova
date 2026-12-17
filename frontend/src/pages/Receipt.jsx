import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useCompanySettings } from '../context/CompanySettingsContext';
import { api } from '../services/api';
import { outboxGet } from '../offline/db';
import { formatCurrency, formatDate, formatPaymentMode } from '../utils/format';
import { useLanguage } from '../context/LanguageContext';

function formatMonthLabel(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export default function Receipt() {
  const { t } = useLanguage();
  const { id, uuid } = useParams();
  const { companyName, settings } = useCompanySettings();
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (uuid) {
      outboxGet(uuid)
        .then((entry) => {
          if (!entry) {
            setError('Offline receipt not found (it may have already synced).');
            return;
          }
          const isRefund = entry.kind === 'refund' || /^\/installments\/\d+\/refund$/.test(entry.endpoint || '');
          const isBulk = entry.kind === 'collection_bulk' || Array.isArray(entry.body?.allocations);
          const bulkItems = isBulk
            ? (entry.meta?.allocations || entry.body?.allocations || []).map((a, idx) => ({
                id: `${entry.uuid}-${idx}`,
                receipt_number: `PENDING-${entry.uuid.slice(0, 8).toUpperCase()}`,
                ticket_number: a.ticket_number || '',
                installment_number: a.installment_number || entry.meta?.installment_number || '',
                due_date: a.due_date || entry.meta?.due_date || '',
                amount: a.amount,
              }))
            : null;
          const totalAmt = isBulk
            ? entry.meta?.total_amount ||
              (entry.body?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0).toFixed(2)
            : entry.body.amount;
          setPayment({
            receipt_number: `PENDING-${entry.uuid.slice(0, 8).toUpperCase()}`,
            payment_type: isRefund ? 'refund' : 'collection',
            refund_of_receipt_number: entry.meta?.refund_of_receipt_number || null,
            payment_date: entry.body.payment_date,
            member_name: entry.meta?.member_name || 'Member',
            member_code: entry.meta?.member_code || '',
            member_phone: entry.meta?.member_phone || '',
            group_name: entry.meta?.group_name || '',
            ticket_number: entry.meta?.ticket_number || '',
            installment_number: entry.meta?.installment_number || '',
            payment_mode: entry.body.payment_mode,
            transaction_reference: entry.body.transaction_reference || '',
            cheque_number: entry.body.cheque_number || '',
            cheque_date: entry.body.cheque_date || '',
            cheque_bank: entry.body.cheque_bank || '',
            bank_name: entry.meta?.bank_name || '',
            bank_account_number: entry.meta?.bank_account_number || '',
            verification_notes: entry.body.reason || '',
            amount: totalAmt,
            batch_items: bulkItems && bulkItems.length > 1 ? bulkItems : null,
            batch_total: bulkItems && bulkItems.length > 1 ? totalAmt : null,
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

  const footerNote = settings?.receipt_footer_note?.trim() || 'This is a system-generated receipt.';
  const batchTickets = Array.isArray(payment.batch_items)
    ? [...new Set(payment.batch_items.map((i) => i.ticket_number).filter((t) => t !== undefined && t !== null && t !== ''))]
    : [];
  const hasMultiTickets = batchTickets.length > 1;

  return (
    <div className="receipt-wrap">
      <div className="card">
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0 }}>{companyName}</h2>
          <div>
            {payment.is_offline
              ? payment.payment_type === 'refund'
                ? 'Provisional Offline Refund Receipt'
                : 'Provisional Offline Receipt'
              : payment.payment_type === 'refund'
                ? 'Refund Receipt'
                : 'Payment Receipt'}
          </div>
          {payment.status === 'cancelled' && (
            <div className="banner-error" style={{ marginTop: 10, marginBottom: 0 }}>
              <strong>CANCELLED / REVERSED</strong> — This payment has been reversed and is no longer valid.
            </div>
          )}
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
              <tr>
                <td>{hasMultiTickets ? 'Group / Tickets' : 'Group / Ticket'}</td>
                <td style={{ textAlign: 'right' }}>
                  {hasMultiTickets
                    ? `${payment.group_name} (${batchTickets.map((tn) => `#${tn}`).join(', ')})`
                    : `${payment.group_name}${payment.ticket_number ? ` #${payment.ticket_number}` : ''}`}
                </td>
              </tr>
            )}
            {payment.installment_number && (
              <tr>
                <td>Installment #</td>
                <td style={{ textAlign: 'right' }}>
                  #{payment.installment_number}
                  {payment.installment_due_date ? ` (${formatMonthLabel(payment.installment_due_date)})` : ''}
                </td>
              </tr>
            )}
            <tr><td>Payment Mode</td><td style={{ textAlign: 'right' }}>{formatPaymentMode(payment.payment_mode, t)}</td></tr>
            {payment.payment_mode === 'cheque' && payment.cheque_number && (
              <tr><td>{t('cheque.chequeNumber')}</td><td style={{ textAlign: 'right' }}>{payment.cheque_number}</td></tr>
            )}
            {payment.payment_mode === 'cheque' && payment.cheque_date && (
              <tr><td>{t('cheque.chequeDate')}</td><td style={{ textAlign: 'right' }}>{formatDate(payment.cheque_date)}</td></tr>
            )}
            {payment.payment_mode === 'cheque' && payment.cheque_bank && (
              <tr><td>{t('cheque.issuingBank')}</td><td style={{ textAlign: 'right' }}>{payment.cheque_bank}</td></tr>
            )}
            {payment.bank_name && (
              <tr>
                <td>Bank Account</td>
                <td style={{ textAlign: 'right' }}>
                  {payment.bank_name}{payment.bank_account_number ? ` (${payment.bank_account_number})` : ''}
                </td>
              </tr>
            )}
            {payment.payment_type === 'refund' && payment.refund_of_receipt_number && (
              <tr><td>Refunded Against</td><td style={{ textAlign: 'right' }}>{payment.refund_of_receipt_number}</td></tr>
            )}
            {payment.transaction_reference && (
              <tr><td>Reference</td><td style={{ textAlign: 'right' }}>{payment.transaction_reference}</td></tr>
            )}
            {payment.payment_type === 'refund' && payment.verification_notes && (
              <tr><td>Reason</td><td style={{ textAlign: 'right' }}>{payment.verification_notes}</td></tr>
            )}
          </tbody>
        </table>

        <hr />

        {Array.isArray(payment.batch_items) && payment.batch_items.length > 1 && (
          <>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              {hasMultiTickets ? 'Ticket-Wise Payment Allocation' : 'Month-Wise Installment Allocation'}
            </div>
            <table style={{ width: '100%', fontSize: 13, marginBottom: 10 }}>
              <thead>
                <tr>
                  {hasMultiTickets && <th style={{ textAlign: 'left' }}>Ticket #</th>}
                  <th style={{ textAlign: 'left' }}>Inst #</th>
                  <th style={{ textAlign: 'left' }}>Month</th>
                  <th style={{ textAlign: 'left' }}>Due Date</th>
                  <th style={{ textAlign: 'left' }}>Receipt</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {payment.batch_items.map((item) => (
                  <tr key={item.id}>
                    {hasMultiTickets && <td>#{item.ticket_number}</td>}
                    <td>#{item.installment_number}</td>
                    <td>{formatMonthLabel(item.due_date) || '-'}</td>
                    <td>{formatDate(item.due_date)}</td>
                    <td>{item.receipt_number}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(item.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <hr />
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 700 }}>
          <span>
            {payment.payment_type === 'refund'
              ? 'Refund Amount'
              : Array.isArray(payment.batch_items) && payment.batch_items.length > 1
                ? 'Total Received'
                : 'Amount'}
          </span>
          <span>{formatCurrency(payment.batch_total ?? payment.amount)}</span>
        </div>

        <hr />

        <div className="receipt-footer-note">
          {footerNote}
        </div>

        <button className="btn btn-block" style={{ marginTop: 20 }} onClick={() => window.print()}>
          Print
        </button>
      </div>
    </div>
  );
}
