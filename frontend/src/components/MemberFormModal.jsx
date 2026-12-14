import { useEffect, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { useLanguage } from '../context/LanguageContext';
import { findLocalMemberByPhone } from '../offline/overlay';
import { isOfflineId, queueMember, saveMemberOfflineEdit } from '../offline/sync';
import {
  getFieldErrorMessage,
  handlePhonePaste,
  PHONE_LENGTH,
  sanitizePhoneInput,
  validatePhone,
} from '../utils/validation';

const EMPTY = {
  name: '',
  phone: '',
  address: '',
};

export default function MemberFormModal({ member, onClose, onSaved, onSelectExisting }) {
  const { t } = useLanguage();
  const isEditing = Boolean(member && member.id);

  const [form, setForm] = useState(
    member
      ? {
          name: member.name || '',
          phone: sanitizePhoneInput(member.phone || ''),
          address: member.address || '',
        }
      : EMPTY
  );
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const [bannerError, setBannerError] = useState('');
  const [duplicateMember, setDuplicateMember] = useState(null);

  const lookupExistingByPhone = async (phoneValue) => {
    const cleanPhone = sanitizePhoneInput(phoneValue);
    if (cleanPhone.length !== PHONE_LENGTH) {
      return null;
    }
    if (isEditing && sanitizePhoneInput(member.phone) === cleanPhone) {
      return null;
    }

    const localMatch = await findLocalMemberByPhone(cleanPhone, isEditing ? member.id : null);
    if (localMatch && (!isEditing || String(localMatch.id) !== String(member.id))) {
      return localMatch;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const res = await api.get(`/members?search=${encodeURIComponent(cleanPhone)}&status=all&limit=5`);
        const items = Array.isArray(res?.items) ? res.items : [];
        const exact = items.find(
          (m) =>
            sanitizePhoneInput(m.phone) === cleanPhone &&
            (!isEditing || Number(m.id) !== Number(member.id))
        );
        if (exact) return exact;
      } catch {
        // Network unavailable or server unreachable — local check already ran.
      }
    }

    return null;
  };

  useEffect(() => {
    let cancelled = false;
    const cleanPhone = sanitizePhoneInput(form.phone);
    if (isEditing || cleanPhone.length !== PHONE_LENGTH) {
      setDuplicateMember(null);
      setCheckingDuplicate(false);
      return undefined;
    }

    setCheckingDuplicate(true);
    lookupExistingByPhone(cleanPhone)
      .then((found) => {
        if (!cancelled) {
          setDuplicateMember(found);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingDuplicate(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [form.phone, isEditing]);

  function validateField(field, value) {
    if (field === 'name') {
      return String(value ?? '').trim() === '' ? t('validation.customerNameRequired') : null;
    }
    if (field === 'phone') {
      return validatePhone(value, { required: true, label: t('members.mobileNumber') });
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
    const nextValue = field === 'phone' ? sanitizePhoneInput(value) : value;
    setForm((f) => ({ ...f, [field]: nextValue }));
    if (field === 'name' || field === 'phone') {
      setFieldError(field, validateField(field, nextValue));
    }
    if (field === 'phone') {
      setBannerError('');
    }
  }

  function validateAll(payload) {
    const nextErrors = {};
    for (const field of ['name', 'phone']) {
      const message = validateField(field, payload[field]);
      if (message) nextErrors[field] = message;
    }
    return nextErrors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBannerError('');

    const payload = {
      name: String(form.name || '').trim(),
      phone: sanitizePhoneInput(form.phone),
      address: String(form.address || '').trim(),
    };

    const validationErrors = validateAll(payload);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const existing = await lookupExistingByPhone(payload.phone);
      if (existing) {
        setDuplicateMember(existing);
        setBannerError(t('members.duplicateFoundTitle'));
        setSubmitting(false);
        return;
      }

      if (isEditing) {
        if (isOfflineId(member.id) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          const saved = await saveMemberOfflineEdit(member, payload);
          onSaved(saved);
          return;
        }
        try {
          const saved = await api.put(`/members/${member.id}`, payload);
          onSaved(saved);
          return;
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            const saved = await saveMemberOfflineEdit(member, payload);
            onSaved(saved);
            return;
          }
          throw err;
        }
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const entry = await queueMember(payload, {
          name: payload.name,
          phone: payload.phone,
          address: payload.address,
        });
        onSaved({
          id: `offline-${entry.uuid}`,
          is_offline: true,
          member_code: t('common.pendingSync'),
          ...payload,
        });
        return;
      }

      try {
        const saved = await api.post('/members', payload);
        onSaved(saved);
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          const entry = await queueMember(payload, {
            name: payload.name,
            phone: payload.phone,
            address: payload.address,
          });
          onSaved({
            id: `offline-${entry.uuid}`,
            is_offline: true,
            member_code: t('common.pendingSync'),
            ...payload,
          });
          return;
        }
        throw err;
      }
    } catch (err) {
      if (err.errors?.existing_member) {
        setDuplicateMember(err.errors.existing_member);
      }
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || t('common.noData'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={isEditing ? t('members.editCustomer') : t('members.addCustomer')} onClose={onClose} width={540}>
      <form className="modal-form compact-form" onSubmit={handleSubmit} noValidate>
        <div className="form-fields">
          {bannerError && <div className="banner-error">{bannerError}</div>}

          {duplicateMember && (
            <div
              className="banner-warning"
              role="status"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div>
                <strong>{t('members.duplicateFoundTitle')}</strong>
                <div style={{ fontSize: 13, marginTop: 2 }}>{t('members.duplicateFoundHint')}</div>
              </div>
              <div
                style={{
                  background: 'rgba(255,255,255,0.75)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  fontSize: 13,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong>{duplicateMember.name}</strong>{' '}
                  {duplicateMember.member_code ? (
                    <span className="badge">{duplicateMember.member_code}</span>
                  ) : null}
                  <div style={{ marginTop: 2, color: 'var(--color-muted)' }}>
                    {duplicateMember.phone}
                    {duplicateMember.address ? ` · ${duplicateMember.address}` : ''}
                  </div>
                </div>
                {onSelectExisting && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onSelectExisting(duplicateMember)}
                  >
                    {t('members.selectExisting')}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="form-grid form-grid-2">
            <Field
              label={t('members.customerNameStar')}
              value={form.name}
              onChange={(v) => set('name', v)}
              error={errors.name}
            />
            <Field
              label={t('members.mobileNumberStar')}
              value={form.phone}
              onChange={(v) => set('phone', v)}
              onPaste={(e) => handlePhonePaste(e, form.phone, (v) => set('phone', v))}
              error={errors.phone}
              inputMode="numeric"
              maxLength={10}
              placeholder={t('members.mobilePlaceholder')}
              hint={checkingDuplicate ? t('members.checkingMobile') : ''}
            />
            <Field
              label={t('members.address')}
              value={form.address}
              onChange={(v) => set('address', v)}
              placeholder={t('members.addressPlaceholder')}
              textarea
              className="form-span-full"
            />
          </div>
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            {t('common.cancel')}
          </button>
          <button className="btn" type="submit" disabled={submitting || Boolean(duplicateMember)}>
            {submitting ? t('common.saving') : t('members.saveCustomer')}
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
  hint,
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
        <textarea
          rows={3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
      ) : (
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPaste}
          onBlur={onBlur}
          placeholder={placeholder}
          inputMode={inputMode}
          maxLength={maxLength}
        />
      )}
      {hint && !errorMsg && <span className="field-hint">{hint}</span>}
      {errorMsg && <span className="field-error">{errorMsg}</span>}
    </div>
  );
}
