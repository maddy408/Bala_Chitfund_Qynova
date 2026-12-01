import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { BuildingIcon } from '../ThemeIcons';
import SectionCard from './SectionCard';
import {
  getFieldErrorMessage,
  handleEmailPaste,
  handlePhonePaste,
  normalizeEmailInput,
  sanitizePhoneInput,
  validateEmail,
  validatePhone,
} from '../../utils/validation';

export default function CompanySettingsSection() {
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get('/settings')
      .then(setForm)
      .catch((err) => setBannerError(err.message || 'Failed to load company settings'));
  }, []);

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

  function handlePhoneChange(value) {
    const sanitized = sanitizePhoneInput(value);
    setForm((f) => ({ ...f, company_phone: sanitized }));
    setFieldError('company_phone', validatePhone(sanitized, { required: false, label: 'Phone number' }));
  }

  function handleEmailChange(value) {
    setForm((f) => ({ ...f, company_email: value }));
    setFieldError('company_email', validateEmail(value, { required: false, label: 'Email' }));
  }

  function handleEmailBlur() {
    const trimmed = normalizeEmailInput(form?.company_email);
    setForm((f) => ({ ...f, company_email: trimmed }));
    setFieldError('company_email', validateEmail(trimmed, { required: false, label: 'Email' }));
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaved(false);
    setBannerError('');

    const trimmedEmail = normalizeEmailInput(form.company_email);
    const payload = { ...form, company_email: trimmedEmail };
    setForm(payload);

    const nextErrors = {};
    const phoneErr = validatePhone(payload.company_phone, { required: false, label: 'Phone number' });
    if (phoneErr) nextErrors.company_phone = phoneErr;
    const emailErr = validateEmail(payload.company_email, { required: false, label: 'Email' });
    if (emailErr) nextErrors.company_email = emailErr;

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await api.put('/settings', payload);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  const phoneError = getFieldErrorMessage(errors.company_phone);
  const emailError = getFieldErrorMessage(errors.company_email);

  return (
    <SectionCard
      id="section-company"
      title="Company Settings"
      description="Business name, contact details, and footer note printed on member receipts."
      icon={BuildingIcon}
    >
      {!form ? (
        bannerError ? (
          <div className="banner-error">{bannerError}</div>
        ) : (
          <div className="empty-state">Loading company settings...</div>
        )
      ) : (
        <form className="compact-form" onSubmit={handleSave} noValidate>
          {bannerError && <div className="banner-error">{bannerError}</div>}

          <div className="form-grid form-grid-2">
            <div className="field">
              <label htmlFor="company-name">Company Name</label>
              <input
                id="company-name"
                value={form.company_name || ''}
                onChange={(e) => setForm((f) => ({ ...f, company_name: e.target.value }))}
                placeholder="e.g. Sri Bala Chit Funds"
              />
            </div>

            <div className={`field${phoneError ? ' has-error' : ''}`}>
              <label htmlFor="company-phone">Phone Number</label>
              <input
                id="company-phone"
                value={form.company_phone || ''}
                onChange={(e) => handlePhoneChange(e.target.value)}
                onPaste={(e) => handlePhonePaste(e, form.company_phone, handlePhoneChange)}
                inputMode="numeric"
                maxLength={10}
                placeholder="10-digit mobile number"
                aria-invalid={Boolean(phoneError)}
              />
              {phoneError && <div className="error">{phoneError}</div>}
            </div>

            <div className={`field${emailError ? ' has-error' : ''}`}>
              <label htmlFor="company-email">Email Address</label>
              <input
                id="company-email"
                type="email"
                value={form.company_email || ''}
                onChange={(e) => handleEmailChange(e.target.value)}
                onPaste={(e) => handleEmailPaste(e, form.company_email, handleEmailChange)}
                onBlur={handleEmailBlur}
                placeholder="office@example.com"
                aria-invalid={Boolean(emailError)}
              />
              {emailError && <div className="error">{emailError}</div>}
            </div>

            <div className="field">
              <label htmlFor="company-country-code">Default Country Code</label>
              <input
                id="company-country-code"
                value={form.default_country_code || ''}
                onChange={(e) => setForm((f) => ({ ...f, default_country_code: e.target.value }))}
                placeholder="91"
              />
              <div className="field-hint">Used when opening WhatsApp messages (e.g. 91 for India).</div>
            </div>
          </div>

          <div className="form-grid form-grid-2" style={{ marginTop: 4 }}>
            <div className="field">
              <label htmlFor="company-address">Office Address</label>
              <textarea
                id="company-address"
                rows={2}
                value={form.company_address || ''}
                onChange={(e) => setForm((f) => ({ ...f, company_address: e.target.value }))}
                placeholder="Street, area, city, and PIN code"
              />
            </div>

            <div className="field">
              <label htmlFor="company-footer-note">Receipt Footer Note</label>
              <input
                id="company-footer-note"
                value={form.receipt_footer_note || ''}
                onChange={(e) => setForm((f) => ({ ...f, receipt_footer_note: e.target.value }))}
                placeholder="e.g. Thank you for your timely payment."
              />
              <div className="field-hint">Printed at the bottom of payment receipts.</div>
            </div>
          </div>

          <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
            <button className="btn" type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
            {saved && (
              <span className="badge badge-success">Company settings saved</span>
            )}
          </div>
        </form>
      )}
    </SectionCard>
  );
}
