import { useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';
import { formatCurrency } from '../utils/format';

export default function DisburseModal({ row, onClose, onSaved }) {
  const [form, setForm] = useState({
    amount: row.prize_amount,
    payment_mode: 'bank_transfer',
    transaction_reference: '',
    payment_date: new Date().toISOString().slice(0, 10),
    verification_notes: '',
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const payment = await api.post(`/prize-payments/${row.id}/disburse`, form);
      onSaved(payment);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Disburse Prize Payment" onClose={onClose} width={540}>
      <div className="card card-subtle form-summary-card">
        <div>
          <div><strong>{row.winning_member_name}</strong> ({row.winning_member_phone})</div>
          <div>{row.group_name} ({row.group_code}) · Ticket #{row.winning_ticket_number}</div>
        </div>
        <div className="form-summary-highlight">
          Computed Prize
          <strong>{formatCurrency(row.prize_amount)}</strong>
        </div>
      </div>

      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          <div className="form-grid form-grid-2">
            <div className="field">
              <label>Actual Payout Amount (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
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
              <select value={form.payment_mode} onChange={(e) => setForm((f) => ({ ...f, payment_mode: e.target.value }))}>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>
            </div>

            <div className="field">
              <label>Transaction Reference</label>
              <input
                value={form.transaction_reference}
                onChange={(e) => setForm((f) => ({ ...f, transaction_reference: e.target.value }))}
              />
            </div>
          </div>

          <div className="field">
            <label>Verification Notes</label>
            <textarea
              rows={1}
              value={form.verification_notes}
              onChange={(e) => setForm((f) => ({ ...f, verification_notes: e.target.value }))}
              placeholder="Document / identity verification details"
            />
          </div>
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? 'Recording...' : 'Confirm Disbursement'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
