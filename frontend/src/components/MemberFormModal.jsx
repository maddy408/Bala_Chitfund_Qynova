import { useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';
import {
  getFieldErrorMessage,
  handleEmailPaste,
  handlePhonePaste,
  normalizeEmailInput,
  sanitizePhoneInput,
  validateEmail,
  validatePhone,
} from '../utils/validation';

const EMPTY = {
  name: '', phone: '', alt_phone: '', email: '', address: '',
  id_proof_type: '', id_proof_number: '',
  nominee_name: '', nominee_relation: '', nominee_phone: '',
  guarantor_name: '', guarantor_phone: '', guarantor_address: '',
  notes: '',
};

const PHONE_FIELDS = {
  phone: { required: true, label: 'Phone number' },
  alt_phone: { required: false, label: 'Alternate phone number' },
  nominee_phone: { required: false, label: 'Nominee phone number' },
  guarantor_phone: { required: false, label: 'Guarantor phone number' },
};

export default function MemberFormModal({ member, onClose, onSaved, onSelectExisting }) {
  const [form, setForm] = useState(member ? { ...EMPTY, ...member } : EMPTY);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [bannerError, setBannerError] = useState('');
  const [duplicateMember, setDuplicateMember] = useState(null);

  function validateField(field, value) {
    if (field === 'name') {
      return String(value ?? '').trim() === '' ? 'Full name is required.' : null;
    }
    if (PHONE_FIELDS[field]) {
      return validatePhone(value, PHONE_FIELDS[field]);
    }
    if (field === 'email') {
      return validateEmail(value, { required: false, label: 'Email' });
    }
    return null;
  }

  function setFieldError(field, message) {
    setErrors((prev) => {
      const next = { ...prev };
      if (message) {
        next[field] = message;
      } else {
        delete next[field];
      }
      return next;
    });
  }

  function set(field, value) {
    const nextValue = PHONE_FIELDS[field] ? sanitizePhoneInput(value) : value;
    setForm((f) => ({ ...f, [field]: nextValue }));
    if (field === 'name' || PHONE_FIELDS[field] || field === 'email') {
      setFieldError(field, validateField(field, nextValue));
    }
  }

  function handleEmailBlur() {
    const trimmed = normalizeEmailInput(form.email);
    setForm((f) => ({ ...f, email: trimmed }));
    setFieldError('email', validateField('email', trimmed));
  }

  function validateAll(payload) {
    const nextErrors = {};
    for (const field of ['name', 'phone', 'alt_phone', 'email', 'nominee_phone', 'guarantor_phone']) {
      const message = validateField(field, payload[field]);
      if (message) nextErrors[field] = message;
    }
    return nextErrors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBannerError('');

    const payload = {
      ...form,
      email: normalizeEmailInput(form.email),
    };
    setForm(payload);

    const validationErrors = validateAll(payload);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
    setDuplicateMember(null);
    setSubmitting(true);
    try {
      const saved = member
        ? await api.put(`/members/${member.id}`, payload)
        : await api.post('/members', payload);
      onSaved(saved);
    } catch (err) {
      if (err.errors?.existing_member) {
        setDuplicateMember(err.errors.existing_member);
      }
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save member');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={member ? 'Edit Member' : 'Add Member'} onClose={onClose} width={780}>
      <form className="modal-form compact-form" onSubmit={handleSubmit} noValidate>
        <div className="form-fields">
          {bannerError && (
            <div className="banner-error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>{bannerError}</span>
              {duplicateMember && onSelectExisting && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onSelectExisting(duplicateMember)}
                >
                  Select Existing Member ({duplicateMember.name})
                </button>
              )}
            </div>
          )}

          <h4 className="form-section-title">Basic Details</h4>
          <div className="form-grid form-grid-4">
            <Field label="Full Name *" value={form.name} onChange={(v) => set('name', v)} error={errors.name} />
            <Field
              label="Phone *"
              value={form.phone}
              onChange={(v) => set('phone', v)}
              onPaste={(e) => handlePhonePaste(e, form.phone, (v) => set('phone', v))}
              error={errors.phone}
              inputMode="numeric"
              maxLength={10}
              placeholder="10-digit mobile"
            />
            <Field
              label="Alt Phone"
              value={form.alt_phone}
              onChange={(v) => set('alt_phone', v)}
              onPaste={(e) => handlePhonePaste(e, form.alt_phone, (v) => set('alt_phone', v))}
              error={errors.alt_phone}
              inputMode="numeric"
              maxLength={10}
              placeholder="10-digit mobile"
            />
            <Field
              label="Email"
              type="email"
              value={form.email}
              onChange={(v) => set('email', v)}
              onPaste={(e) => handleEmailPaste(e, form.email, (v) => set('email', v))}
              onBlur={handleEmailBlur}
              error={errors.email}
              placeholder="name@example.com"
            />
            <Field
              label="Address"
              value={form.address}
              onChange={(v) => set('address', v)}
              textarea
              className="form-span-full"
            />
          </div>

          <h4 className="form-section-title">Identity Proof</h4>
          <div className="form-grid form-grid-2">
            <Field label="ID Proof Type" value={form.id_proof_type} onChange={(v) => set('id_proof_type', v)} placeholder="Aadhaar / PAN / Voter ID" />
            <Field label="ID Proof Number" value={form.id_proof_number} onChange={(v) => set('id_proof_number', v)} />
          </div>

          <h4 className="form-section-title">Nominee</h4>
          <div className="form-grid form-grid-3">
            <Field label="Nominee Name" value={form.nominee_name} onChange={(v) => set('nominee_name', v)} />
            <Field label="Relation" value={form.nominee_relation} onChange={(v) => set('nominee_relation', v)} />
            <Field
              label="Nominee Phone"
              value={form.nominee_phone}
              onChange={(v) => set('nominee_phone', v)}
              onPaste={(e) => handlePhonePaste(e, form.nominee_phone, (v) => set('nominee_phone', v))}
              error={errors.nominee_phone}
              inputMode="numeric"
              maxLength={10}
              placeholder="10-digit mobile"
            />
          </div>

          <h4 className="form-section-title">Guarantor</h4>
          <div className="form-grid form-grid-3">
            <Field label="Guarantor Name" value={form.guarantor_name} onChange={(v) => set('guarantor_name', v)} />
            <Field
              label="Guarantor Phone"
              value={form.guarantor_phone}
              onChange={(v) => set('guarantor_phone', v)}
              onPaste={(e) => handlePhonePaste(e, form.guarantor_phone, (v) => set('guarantor_phone', v))}
              error={errors.guarantor_phone}
              inputMode="numeric"
              maxLength={10}
              placeholder="10-digit mobile"
            />
            <Field label="Guarantor Address" value={form.guarantor_address} onChange={(v) => set('guarantor_address', v)} textarea />
          </div>

          <Field label="Notes" value={form.notes} onChange={(v) => set('notes', v)} textarea />
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? 'Saving...' : 'Save Member'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Field({
  label,
  value,
  onChange,
  onPaste,
  onBlur,
  error,
  textarea,
  placeholder,
  className = '',
  type = 'text',
  inputMode,
  maxLength,
}) {
  const errorMsg = getFieldErrorMessage(error);
  return (
    <div className={`field${className ? ` ${className}` : ''}${errorMsg ? ' has-error' : ''}`}>
      <label>{label}</label>
      {textarea ? (
        <textarea rows={1} value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      ) : (
        <input
          type={type}
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPaste}
          onBlur={onBlur}
          placeholder={placeholder}
          inputMode={inputMode}
          maxLength={maxLength}
          aria-invalid={Boolean(errorMsg)}
        />
      )}
      {errorMsg && <div className="error">{errorMsg}</div>}
    </div>
  );
}
