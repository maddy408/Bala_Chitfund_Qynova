import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { useLanguage } from '../context/LanguageContext';

export function useBankAccountOptions() {
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = () => {
      api
        .get('/bank-accounts/options?include_inactive=0')
        .then((rows) => {
          if (active) setAccounts(Array.isArray(rows) ? rows : []);
        })
        .catch(() => {
          if (active) setAccounts([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    load();
    window.addEventListener('chitfund:outbox-synced', load);
    return () => {
      active = false;
      window.removeEventListener('chitfund:outbox-synced', load);
    };
  }, []);

  const defaultAccount = accounts.find((a) => Number(a.is_default) === 1) || accounts[0] || null;
  return { accounts, defaultAccount, loading };
}

export default function BankAccountSelect({
  accounts,
  value,
  onChange,
  paymentMode,
  id = 'bank-account-select',
  disabled = false,
  historicalLabel = '',
}) {
  const { t } = useLanguage();
  if (paymentMode === 'cash') return null;

  const isRequired = paymentMode === 'bank_transfer';
  const hasSelected = value !== '' && value !== null && value !== undefined;
  const inActiveList = hasSelected && accounts.some((a) => String(a.id) === String(value));

  return (
    <div className="field">
      <label htmlFor={id}>
        {t('bankDetails.selectAccount')} {isRequired ? '*' : `(${t('common.optional')})`}
      </label>
      <select
        id={id}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        required={isRequired}
        disabled={disabled}
      >
        <option value="">
          {accounts.length === 0 ? t('bankDetails.noActiveAccountsOption') : t('bankDetails.selectAccountPlaceholder')}
        </option>
        {hasSelected && !inActiveList && historicalLabel && (
          <option value={String(value)}>{historicalLabel}</option>
        )}
        {accounts.map((acc) => (
          <option key={acc.id} value={acc.id}>
            {acc.bank_name} — {acc.account_number}
            {acc.upi_id && paymentMode === 'upi' ? ` (${acc.upi_id})` : ''}
            {Number(acc.is_default) === 1 ? ` · ${t('bankDetails.defaultBadge')}` : ''}
          </option>
        ))}
      </select>
      {isRequired && accounts.length === 0 && (
        <div className="field-hint" style={{ color: 'var(--color-danger)' }}>
          {t('bankDetails.addAccountHint')}
        </div>
      )}
    </div>
  );
}
