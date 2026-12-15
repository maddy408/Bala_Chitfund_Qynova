import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Modal from './Modal';
import { api } from '../services/api';
import { formatChequeSummary, formatCurrency, formatDate, formatPaymentMode } from '../utils/format';
import { useLanguage } from '../context/LanguageContext';
import { PrinterIcon } from './ActionIcons';
import { applyOutboxToInstallmentHistory, getActiveOutboxEntries } from '../offline/overlay';
import { isOfflineId } from '../offline/sync';

function formatModeLabel(mode, t) {
  return formatPaymentMode(mode, t);
}

function typeBadgeClass(type) {
  if (type === 'refund') return 'badge-warning';
  if (type === 'prize') return 'badge-pending';
  return 'badge-success';
}

function typeLabel(type) {
  if (type === 'refund') return 'Refund';
  if (type === 'prize') return 'Prize';
  return 'Collection';
}

export default function InstallmentHistoryModal({ installment, onClose, onEdit, onRefund }) {
  const { t } = useLanguage();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    const loadHistory = isOfflineId(installment.id)
      ? Promise.resolve({
          summary: {
            due_amount: Number(installment.due_amount || 0),
            total_collected: 0,
            total_refunded: 0,
            net_paid: 0,
            balance: Number(installment.due_amount || 0),
          },
          transactions: [],
        })
      : api.get(`/installments/${installment.id}/history`);
    loadHistory
      .then(async (res) => {
        if (!active) return;
        const outboxEntries = await getActiveOutboxEntries();
        const overlaid = applyOutboxToInstallmentHistory(res, installment.id, outboxEntries);
        if (active) setData(overlaid);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load installment history');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [installment.id]);

  const summary = data?.summary;
  const transactions = data?.transactions || [];

  return (
    <Modal title={`Installment #${installment.installment_number} History`} onClose={onClose} width={760}>
      <div className="card card-subtle form-summary-card" style={{ marginBottom: 14 }}>
        <div>
          <div><strong>{installment.member_name}</strong> ({installment.member_phone})</div>
          <div>
            {installment.group_name}{installment.group_code ? ` (${installment.group_code})` : ''} · Ticket #{installment.ticket_number}
          </div>
          {summary && (
            <div style={{ fontSize: 12.5, color: 'var(--color-muted)', marginTop: 4 }}>
              Due: {formatCurrency(summary.due_amount)} · Collected: {formatCurrency(summary.total_collected)} · Refunded: {formatCurrency(summary.total_refunded)}
            </div>
          )}
        </div>
        <div className="form-summary-highlight">
          Net Paid / Balance
          <strong>
            {formatCurrency(summary ? summary.net_paid : installment.paid_amount)} /{' '}
            {formatCurrency(summary ? summary.balance : Math.max(0, Number(installment.due_amount) - Number(installment.paid_amount)))}
          </strong>
        </div>
      </div>

      {error && <div className="banner-error">{error}</div>}

      {loading ? (
        <div className="empty-state">Loading installment history...</div>
      ) : transactions.length === 0 ? (
        <div className="empty-state">No payment or refund transactions recorded for this installment yet.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Receipt #</th>
                <th>Type</th>
                <th>Mode / Ref</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th>Status</th>
                <th>Notes / Reason</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <tr key={tx.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDate(tx.payment_date)}</td>
                  <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                    <div>{tx.receipt_number || `#${tx.id}`}</div>
                    {tx.refund_of_receipt_number && (
                      <div style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--color-muted)' }}>
                        Against {tx.refund_of_receipt_number}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${typeBadgeClass(tx.payment_type)}`}>
                      {typeLabel(tx.payment_type)}
                    </span>
                  </td>
                  <td>
                    <div>{formatModeLabel(tx.payment_mode, t)}</div>
                    {tx.payment_mode === 'cheque' && formatChequeSummary(tx) && (
                      <div style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>{formatChequeSummary(tx)}</div>
                    )}
                    {tx.transaction_reference && (
                      <div style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>{tx.transaction_reference}</div>
                    )}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600 }}>
                    {tx.payment_type === 'refund' ? `-${formatCurrency(tx.amount)}` : formatCurrency(tx.amount)}
                  </td>
                  <td>
                    <span className={`badge ${tx.is_offline ? 'badge-warning' : tx.status === 'cancelled' ? 'badge-danger' : 'badge-success'}`}>
                      {tx.is_offline ? tx.sync_status || 'Pending Sync' : tx.status}
                    </span>
                  </td>
                  <td style={{ fontSize: 12.5, maxWidth: 180 }}>
                    {tx.verification_notes || '-'}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div className="row-actions">
                      <Link
                        className="icon-btn"
                        title="View Receipt"
                        aria-label="View Receipt"
                        to={tx.is_offline ? `/offline-receipts/${tx.offline_uuid}` : `/payments/${tx.id}/receipt`}
                        target="_blank"
                      >
                        <PrinterIcon />
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="form-actions" style={{ marginTop: 16 }}>
        {Number(summary?.net_paid ?? installment.paid_amount) > 0 && onEdit && (
          <button type="button" className="btn btn-secondary" onClick={onEdit}>
            Edit Payment Details
          </button>
        )}
        {Number(summary?.net_paid ?? installment.paid_amount) > 0 && onRefund && (
          <button type="button" className="btn btn-danger" onClick={onRefund}>
            Refund
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
