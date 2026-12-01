import { useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';

const EMPTY = {
  name: '', chit_value: '', ticket_count: '', duration_months: '',
  monthly_installment: '', start_date: '', auction_day_of_month: '', notes: '',
};

export default function GroupFormModal({ group = null, onClose, onSaved }) {
  const isEdit = Boolean(group);
  const [form, setForm] = useState(
    group
      ? {
          name: group.name || '',
          chit_value: group.chit_value ?? '',
          ticket_count: group.ticket_count ?? '',
          duration_months: group.duration_months ?? '',
          monthly_installment: group.monthly_installment ?? '',
          start_date: group.start_date || '',
          auction_day_of_month: group.auction_day_of_month ?? '',
          notes: group.notes || '',
        }
      : EMPTY
  );
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const hasFinancialHistory =
    isEdit &&
    (Number(group?.completed_auctions_count || 0) > 0 ||
      Number(group?.active_payments_count || 0) > 0);
  const hasTickets = isEdit && Number(group?.allocated_tickets || 0) > 0;

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  // Convenience auto-fill: duration_months defaults to ticket_count (the common case),
  // and monthly_installment defaults to chit_value / ticket_count if not yet typed.
  function handleTicketCount(v) {
    set('ticket_count', v);
    if (!isEdit && !form.duration_months) set('duration_months', v);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrors({});
    setBannerError('');
    setSubmitting(true);
    try {
      const saved = isEdit
        ? await api.put(`/groups/${group.id}`, form)
        : await api.post('/groups', form);
      onSaved(saved);
    } catch (err) {
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save chit group');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={isEdit ? `Edit Chit Group — ${group.group_code}` : 'New Chit Group'} onClose={onClose} width={640}>
      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {bannerError && <div className="banner-error">{bannerError}</div>}

          <div className="form-grid form-grid-2-1">
            <Field label="Group Name *" value={form.name} onChange={(v) => set('name', v)} error={errors.name} />
            <Field label="Start Date *" type="date" value={form.start_date} onChange={(v) => set('start_date', v)} error={errors.start_date} disabled={hasFinancialHistory || hasTickets} />
          </div>

          <div className="form-grid form-grid-3">
            <Field label="Chit Value (₹) *" type="number" min="1" value={form.chit_value} onChange={(v) => set('chit_value', v)} error={errors.chit_value} disabled={hasFinancialHistory} />
            <Field label="Ticket Count *" type="number" min={isEdit ? Math.max(1, Number(group?.allocated_tickets || 0)) : 1} value={form.ticket_count} onChange={handleTicketCount} error={errors.ticket_count} disabled={hasFinancialHistory} />
            <Field label="Duration (months) *" type="number" min="1" value={form.duration_months} onChange={(v) => set('duration_months', v)} error={errors.duration_months} disabled={hasFinancialHistory || hasTickets} />
          </div>

          <div className="form-grid form-grid-2">
            <Field label="Monthly Installment (₹) *" type="number" min="1" value={form.monthly_installment} onChange={(v) => set('monthly_installment', v)} error={errors.monthly_installment} disabled={hasFinancialHistory || hasTickets} />
            <Field label="Auction Day of Month" type="number" min="1" max="31" value={form.auction_day_of_month} onChange={(v) => set('auction_day_of_month', v)} />
          </div>

          <Field label="Notes" value={form.notes} onChange={(v) => set('notes', v)} textarea />
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? (isEdit ? 'Saving...' : 'Creating...') : (isEdit ? 'Save Changes' : 'Create Chit Group')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Field({ label, value, onChange, error, textarea, type = 'text', min, max, disabled = false }) {
  return (
    <div className="field">
      <label>{label}</label>
      {textarea ? (
        <textarea rows={1} value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
      ) : (
        <input type={type} min={min} max={max} value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
      )}
      {error && <div className="error">{error[0]}</div>}
    </div>
  );
}
