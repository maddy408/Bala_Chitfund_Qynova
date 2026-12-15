import { useEffect, useRef, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { formatCurrency } from '../utils/format';
import { isOfflineId, queuePrizeDisburse } from '../offline/sync';
import BankAccountSelect, { useBankAccountOptions } from './BankAccountSelect';
import ChequeFields, { validateChequeFields } from './ChequeFields';
import { useLanguage } from '../context/LanguageContext';

function createClientUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pz-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export default function DisburseModal({ row, onClose, onSaved }) {
  const { t } = useLanguage();
  const computedPrize = Math.round(Number(row.computed_prize ?? row.prize_amount ?? 0) * 100) / 100;
  const alreadyPaid = Math.round(Number(row.paid_amount ?? 0) * 100) / 100;
  const remainingBalance = Math.max(0, Math.round((computedPrize - alreadyPaid) * 100) / 100);

  const clientUuidRef = useRef(createClientUuid());
  const [form, setForm] = useState({
    amount: String(remainingBalance),
    payment_mode: 'bank_transfer',
    bank_account_id: '',
    transaction_reference: '',
    cheque_number: '',
    cheque_date: new Date().toISOString().slice(0, 10),
    cheque_bank: '',
    payment_date: new Date().toISOString().slice(0, 10),
    verification_notes: '',
  });
  const { accounts: bankAccounts, defaultAccount } = useBankAccountOptions();
  useEffect(() => {
    if (form.payment_mode !== 'cash' && !form.bank_account_id && defaultAccount) {
      setForm((f) => (f.bank_account_id ? f : { ...f, bank_account_id: String(defaultAccount.id) }));
    }
  }, [defaultAccount, form.payment_mode, form.bank_account_id]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const parsedAmount = Number(form.amount);
  const hasNumericAmount = form.amount !== '' && Number.isFinite(parsedAmount);
  const roundedAmount = hasNumericAmount ? Math.round(parsedAmount * 100) / 100 : 0;
  const amountError = !hasNumericAmount
    ? 'Enter a valid disbursement amount.'
    : roundedAmount <= 0
      ? 'Disbursement amount must be greater than zero.'
      : roundedAmount > remainingBalance
        ? `Amount cannot exceed remaining balance of ${formatCurrency(remainingBalance)}.`
        : '';

  const totalPaidAfter = hasNumericAmount && !amountError
    ? Math.round((alreadyPaid + roundedAmount) * 100) / 100
    : alreadyPaid;
  const balanceAfter = hasNumericAmount && !amountError
    ? Math.max(0, Math.round((remainingBalance - roundedAmount) * 100) / 100)
    : remainingBalance;

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting || amountError) return;
    if (form.payment_mode === 'bank_transfer' && !form.bank_account_id) {
      setError('Please select a bank account for Bank Transfer disbursements.');
      return;
    }
    const chequeErr = validateChequeFields(form, t);
    if (chequeErr) {
      setError(chequeErr);
      return;
    }
    setError('');
    setSubmitting(true);
    const selectedBank = form.payment_mode !== 'cash' && form.bank_account_id
      ? bankAccounts.find((a) => String(a.id) === String(form.bank_account_id))
      : null;
    const payload = {
      ...form,
      bank_account_id: form.payment_mode === 'cash' ? null : (form.bank_account_id ? Number(form.bank_account_id) : null),
      cheque_number: form.payment_mode === 'cheque' ? form.cheque_number.trim() : null,
      cheque_date: form.payment_mode === 'cheque' ? form.cheque_date : null,
      cheque_bank: form.payment_mode === 'cheque' ? form.cheque_bank.trim() : null,
      amount: roundedAmount,
      client_uuid: clientUuidRef.current,
    };
    const meta = {
      group_id: row.group_id,
      group_name: row.group_name,
      winning_member_name: row.winning_member_name,
      bank_name: selectedBank?.bank_name || null,
      bank_account_number: selectedBank?.account_number || null,
    };
    const offlineOnly = isOfflineId(row.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        const entry = await queuePrizeDisburse(row.id, payload, meta);
        onSaved({ ...payload, id: `offline-disb-${entry.uuid}`, queued: true });
        return;
      }
      const payment = await api.post(`/prize-payments/${row.id}/disburse`, payload);
      onSaved(payment);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        const entry = await queuePrizeDisburse(row.id, payload, meta);
        onSaved({ ...payload, id: `offline-disb-${entry.uuid}`, queued: true });
        return;
      }
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Settle Prize Payment" onClose={onClose} width={560}>
      <div className="card card-subtle form-summary-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
        <div>
          <div><strong>{row.winning_member_name}</strong> ({row.winning_member_phone})</div>
          <div style={{ fontSize: 13, color: 'var(--color-muted)' }}>
            {row.group_name} ({row.group_code}) · Ticket #{row.winning_ticket_number}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, paddingTop: 8, borderTop: '1px solid var(--color-border)' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>Computed Prize</div>
            <strong style={{ fontSize: 14 }}>{formatCurrency(computedPrize)}</strong>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>Already Paid</div>
            <strong style={{ fontSize: 14 }}>{formatCurrency(alreadyPaid)}</strong>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>Remaining Balance</div>
            <strong style={{ fontSize: 14, color: 'var(--color-primary)' }}>{formatCurrency(remainingBalance)}</strong>
          </div>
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
                max={remainingBalance}
                value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                required
              />
              {amountError && <div className="error">{amountError}</div>}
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
              <select
                value={form.payment_mode}
                onChange={(e) => {
                  const nextMode = e.target.value;
                  setForm((f) => ({
                    ...f,
                    payment_mode: nextMode,
                    bank_account_id:
                      nextMode === 'cash'
                        ? ''
                        : f.bank_account_id || (defaultAccount ? String(defaultAccount.id) : ''),
                  }));
                }}
              >
                <option value="cash">{t('common.cash')}</option>
                <option value="upi">{t('common.upi')}</option>
                <option value="bank_transfer">{t('common.bankTransfer')}</option>
                <option value="cheque">{t('common.cheque')}</option>
              </select>
            </div>

            <ChequeFields
              idPrefix="disburse-cheque"
              paymentMode={form.payment_mode}
              chequeNumber={form.cheque_number}
              chequeDate={form.cheque_date}
              chequeBank={form.cheque_bank}
              onChange={(field, val) => setForm((f) => ({ ...f, [field]: val }))}
            />

            <BankAccountSelect
              id="disburse-bank-account"
              accounts={bankAccounts}
              paymentMode={form.payment_mode}
              value={form.bank_account_id}
              onChange={(val) => setForm((f) => ({ ...f, bank_account_id: val }))}
            />

            <div className="field">
              <label>UTR / Transaction Reference (Optional)</label>
              <input
                value={form.transaction_reference}
                onChange={(e) => setForm((f) => ({ ...f, transaction_reference: e.target.value }))}
                placeholder="UTR / Cheque / Reference #"
              />
            </div>
          </div>

          <div className="card card-subtle" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>Total Paid After Payment: </span>
              <strong>{formatCurrency(totalPaidAfter)}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--color-muted)' }}>Balance After Payment: </span>
              <strong style={{ color: balanceAfter === 0 && !amountError ? 'var(--color-success)' : 'inherit' }}>
                {amountError ? '-' : formatCurrency(balanceAfter)}
              </strong>
              {!amountError && balanceAfter === 0 && (
                <span className="badge badge-success" style={{ marginLeft: 8 }}>Full Payment</span>
              )}
              {!amountError && balanceAfter > 0 && (
                <span className="badge badge-warning" style={{ marginLeft: 8 }}>Partial Payment</span>
              )}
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
          <button className="btn" type="submit" disabled={submitting || Boolean(amountError) || remainingBalance <= 0}>
            {submitting ? 'Recording...' : 'Confirm Settlement'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
