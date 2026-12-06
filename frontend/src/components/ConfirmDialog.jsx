import { useState } from 'react';
import Modal from './Modal';
import { useLanguage } from '../context/LanguageContext';

export default function ConfirmDialog({
  title,
  message,
  details = '',
  confirmLabel,
  confirmVariant = 'danger',
  showReason = true,
  requireReason = false,
  reasonLabel,
  reasonPlaceholder,
  onConfirm,
  onClose,
}) {
  const { t } = useLanguage();
  const effectiveConfirmLabel = confirmLabel || t('common.delete');
  const effectiveReasonPlaceholder = reasonPlaceholder || t('common.optional');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = reason.trim();
    if (requireReason && !trimmed) {
      setError('Please enter a reason for this action.');
      return;
    }

    setError('');
    setBusy(true);
    try {
      await onConfirm(trimmed);
    } catch (err) {
      setError(err?.message || 'Action failed. Please try again.');
      setBusy(false);
    }
  }

  const btnClass = confirmVariant === 'danger' ? 'btn btn-danger' : 'btn';
  const effectiveReasonLabel =
    reasonLabel || `${t('common.reason')} (${requireReason ? t('common.required') : t('common.optional')})${requireReason ? ' *' : ''}`;

  return (
    <Modal title={title} onClose={busy ? () => {} : onClose} width={480}>
      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          <p style={{ margin: 0, lineHeight: 1.5, color: 'var(--color-text)' }}>{message}</p>

          {details && (
            <div className="card card-subtle" style={{ padding: '10px 12px', fontSize: 13 }}>
              {details}
            </div>
          )}

          {showReason && (
            <div className="field">
              <label htmlFor="confirm-reason">{effectiveReasonLabel}</label>
              <textarea
                id="confirm-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={effectiveReasonPlaceholder}
                disabled={busy}
                autoFocus={requireReason}
              />
            </div>
          )}
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button type="submit" className={btnClass} disabled={busy}>
            {busy ? t('common.saving') : effectiveConfirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
