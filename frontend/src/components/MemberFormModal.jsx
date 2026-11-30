import { useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';

const EMPTY = {
  name: '', phone: '', alt_phone: '', email: '', address: '',
  id_proof_type: '', id_proof_number: '',
  nominee_name: '', nominee_relation: '', nominee_phone: '',
  guarantor_name: '', guarantor_phone: '', guarantor_address: '',
  notes: '',
};

export default function MemberFormModal({ member, onClose, onSaved }) {
  const [form, setForm] = useState(member ? { ...EMPTY, ...member } : EMPTY);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [bannerError, setBannerError] = useState('');

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrors({});
    setBannerError('');
    setSubmitting(true);
    try {
      const saved = member
        ? await api.put(`/members/${member.id}`, form)
        : await api.post('/members', form);
      onSaved(saved);
    } catch (err) {
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save member');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={member ? 'Edit Member' : 'Add Member'} onClose={onClose} width={640}>
      <form onSubmit={handleSubmit}>
        {bannerError && <div className="banner-error">{bannerError}</div>}

        <h4>Basic Details</h4>
        <div className="grid-2">
          <Field label="Full Name *" value={form.name} onChange={(v) => set('name', v)} error={errors.name} />
          <Field label="Phone *" value={form.phone} onChange={(v) => set('phone', v)} error={errors.phone} />
          <Field label="Alt Phone" value={form.alt_phone} onChange={(v) => set('alt_phone', v)} />
          <Field label="Email" value={form.email} onChange={(v) => set('email', v)} error={errors.email} />
        </div>
        <Field label="Address" value={form.address} onChange={(v) => set('address', v)} textarea />

        <h4>Identity Proof</h4>
        <div className="grid-2">
          <Field label="ID Proof Type" value={form.id_proof_type} onChange={(v) => set('id_proof_type', v)} placeholder="Aadhaar / PAN / Voter ID" />
          <Field label="ID Proof Number" value={form.id_proof_number} onChange={(v) => set('id_proof_number', v)} />
        </div>

        <h4>Nominee</h4>
        <div className="grid-2">
          <Field label="Nominee Name" value={form.nominee_name} onChange={(v) => set('nominee_name', v)} />
          <Field label="Relation" value={form.nominee_relation} onChange={(v) => set('nominee_relation', v)} />
          <Field label="Nominee Phone" value={form.nominee_phone} onChange={(v) => set('nominee_phone', v)} />
        </div>

        <h4>Guarantor</h4>
        <div className="grid-2">
          <Field label="Guarantor Name" value={form.guarantor_name} onChange={(v) => set('guarantor_name', v)} />
          <Field label="Guarantor Phone" value={form.guarantor_phone} onChange={(v) => set('guarantor_phone', v)} />
        </div>
        <Field label="Guarantor Address" value={form.guarantor_address} onChange={(v) => set('guarantor_address', v)} textarea />

        <Field label="Notes" value={form.notes} onChange={(v) => set('notes', v)} textarea />

        <button className="btn btn-block" type="submit" disabled={submitting}>
          {submitting ? 'Saving...' : 'Save Member'}
        </button>
      </form>
    </Modal>
  );
}

function Field({ label, value, onChange, error, textarea, placeholder }) {
  return (
    <div className="field">
      <label>{label}</label>
      {textarea ? (
        <textarea rows={2} value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      ) : (
        <input value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      )}
      {error && <div className="error">{error[0]}</div>}
    </div>
  );
}
