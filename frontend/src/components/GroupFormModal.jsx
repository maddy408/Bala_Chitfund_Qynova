import { useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';

const EMPTY = {
  name: '', chit_value: '', ticket_count: '', duration_months: '',
  monthly_installment: '', start_date: '', auction_day_of_month: '', notes: '',
};

export default function GroupFormModal({ onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  // Convenience auto-fill: duration_months defaults to ticket_count (the common case),
  // and monthly_installment defaults to chit_value / ticket_count if not yet typed.
  function handleTicketCount(v) {
    set('ticket_count', v);
    if (!form.duration_months) set('duration_months', v);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrors({});
    setBannerError('');
    setSubmitting(true);
    try {
      const saved = await api.post('/groups', form);
      onSaved(saved);
    } catch (err) {
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save chit group');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="New Chit Group" onClose={onClose} width={640}>
      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {bannerError && <div className="banner-error">{bannerError}</div>}

          <div className="form-grid form-grid-2-1">
            <Field label="Group Name *" value={form.name} onChange={(v) => set('name', v)} error={errors.name} />
            <Field label="Start Date *" type="date" value={form.start_date} onChange={(v) => set('start_date', v)} error={errors.start_date} />
          </div>

          <div className="form-grid form-grid-3">
            <Field label="Chit Value (₹) *" type="number" min="1" value={form.chit_value} onChange={(v) => set('chit_value', v)} error={errors.chit_value} />
            <Field label="Ticket Count *" type="number" min="1" value={form.ticket_count} onChange={handleTicketCount} error={errors.ticket_count} />
            <Field label="Duration (months) *" type="number" min="1" value={form.duration_months} onChange={(v) => set('duration_months', v)} error={errors.duration_months} />
          </div>

          <div className="form-grid form-grid-2">
            <Field label="Monthly Installment (₹) *" type="number" min="1" value={form.monthly_installment} onChange={(v) => set('monthly_installment', v)} error={errors.monthly_installment} />
            <Field label="Auction Day of Month" type="number" min="1" max="31" value={form.auction_day_of_month} onChange={(v) => set('auction_day_of_month', v)} />
          </div>

          <Field label="Notes" value={form.notes} onChange={(v) => set('notes', v)} textarea />
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Chit Group'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Field({ label, value, onChange, error, textarea, type = 'text', min, max }) {
  return (
    <div className="field">
      <label>{label}</label>
      {textarea ? (
        <textarea rows={1} value={value || ''} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input type={type} min={min} max={max} value={value || ''} onChange={(e) => onChange(e.target.value)} />
      )}
      {error && <div className="error">{error[0]}</div>}
    </div>
  );
}
