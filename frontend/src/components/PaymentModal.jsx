import { useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { queuePayment } from '../offline/sync';

export default function PaymentModal({ installment, onClose, onSaved }) {
  const remaining = Number(installment.due_amount) - Number(installment.paid_amount);
  const [form, setForm] = useState({
    amount: remaining.toFixed(2),
    payment_mode: 'cash',
    transaction_reference: '',
    payment_date: new Date().toISOString().slice(0, 10),
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    const body = { ...form, installment_id: installment.id };
    try {
      const payment = await api.post('/payments', body);
      onSaved(payment);
    } catch (err) {
      // Offline: queue it instead of failing — it syncs automatically once
      // the connection returns, using a client_uuid so retries can't duplicate it.
      if (err instanceof ApiError && err.status === 0) {
        const entry = await queuePayment(body, {
          member_name: installment.member_name,
          member_code: installment.member_code || '',
          member_phone: installment.member_phone,
          group_name: installment.group_name,
          group_code: installment.group_code,
          ticket_number: installment.ticket_number,
          installment_number: installment.installment_number,
          due_date: installment.due_date,
        });
        onSaved({ ...body, queued: true, offline_uuid: entry.uuid, amount: body.amount, receipt_number: null });
        return;
      }
      setError(err.message || 'Failed to record payment');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Collect Payment" onClose={onClose} width={520}>
      <div className="card card-subtle form-summary-card">
        <div>
          <div><strong>{installment.member_name}</strong> ({installment.member_phone})</div>
          <div>{installment.group_name} ({installment.group_code}) · Ticket #{installment.ticket_number}</div>
          <div>Installment #{installment.installment_number} · Due {formatDate(installment.due_date)}</div>
        </div>
        <div className="form-summary-highlight">
          Remaining Due
          <strong>{formatCurrency(remaining)}</strong>
        </div>
      </div>

      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          <div className="form-grid form-grid-2">
            <div className="field">
              <label>Amount (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={remaining}
                value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                required
              />
            </div>

            <div className="field">
              <label>Payment Date *</label>
              <input
                type="date"
                value={form.payment_date}
                onChange={(e) => setForm((f) => ({ ...f, payment_date: e.target.value }))}
                required
              />
            </div>

            <div className="field">
              <label>Payment Mode *</label>
              <select
                value={form.payment_mode}
                onChange={(e) => setForm((f) => ({ ...f, payment_mode: e.target.value }))}
              >
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>
            </div>

            {form.payment_mode !== 'cash' && (
              <div className="field">
                <label>Transaction Reference</label>
                <input
                  value={form.transaction_reference}
                  onChange={(e) => setForm((f) => ({ ...f, transaction_reference: e.target.value }))}
                />
              </div>
            )}
          </div>
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? 'Recording...' : 'Record Payment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
