import { useLanguage } from '../context/LanguageContext';

export function validateChequeFields(form, t) {
  if (form.payment_mode !== 'cheque') return '';
  if (!String(form.cheque_number || '').trim()) {
    return t ? t('cheque.errChequeNumberRequired') : 'Cheque number is required for Cheque payments.';
  }
  if (!String(form.cheque_date || '').trim()) {
    return t ? t('cheque.errChequeDateRequired') : 'Cheque date is required for Cheque payments.';
  }
  if (!String(form.cheque_bank || '').trim()) {
    return t ? t('cheque.errIssuingBankRequired') : 'Issuing bank name is required for Cheque payments.';
  }
  return '';
}

export default function ChequeFields({
  paymentMode,
  chequeNumber,
  chequeDate,
  chequeBank,
  onChange,
  idPrefix = 'cheque',
  disabled = false,
}) {
  const { t } = useLanguage();
  if (paymentMode !== 'cheque') return null;

  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-number`}>{t('cheque.chequeNumber')} *</label>
        <input
          id={`${idPrefix}-number`}
          value={chequeNumber || ''}
          onChange={(e) => onChange('cheque_number', e.target.value)}
          placeholder={t('cheque.chequeNumberPlaceholder')}
          maxLength={50}
          disabled={disabled}
          required
        />
      </div>

      <div className="field">
        <label htmlFor={`${idPrefix}-date`}>{t('cheque.chequeDate')} *</label>
        <input
          id={`${idPrefix}-date`}
          type="date"
          value={chequeDate || ''}
          onChange={(e) => onChange('cheque_date', e.target.value)}
          disabled={disabled}
          required
        />
      </div>

      <div className="field form-span-2">
        <label htmlFor={`${idPrefix}-bank`}>{t('cheque.issuingBank')} *</label>
        <input
          id={`${idPrefix}-bank`}
          value={chequeBank || ''}
          onChange={(e) => onChange('cheque_bank', e.target.value)}
          placeholder={t('cheque.issuingBankPlaceholder')}
          maxLength={120}
          disabled={disabled}
          required
        />
      </div>
    </>
  );
}
