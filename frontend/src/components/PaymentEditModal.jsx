import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { formatCurrency } from '../utils/format';
import { isOfflineId, savePaymentOfflineEdit } from '../offline/sync';
import { applyOutboxToInstallmentHistory, getActiveOutboxEntries } from '../offline/overlay';
import BankAccountSelect, { useBankAccountOptions } from './BankAccountSelect';
import ChequeFields, { validateChequeFields } from './ChequeFields';
import { useLanguage } from '../context/LanguageContext';

export default function PaymentEditModal({ installment, onClose, onSaved }) {
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [payments, setPayments] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [form, setForm] = useState({
    payment_mode: 'cash',
    bank_account_id: '',
    payment_date: '',
    transaction_reference: '',
    cheque_number: '',
    cheque_date: '',
    cheque_bank: '',
    reason: '',
  });
  const { accounts: bankAccounts, defaultAccount } = useBankAccountOptions();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isMultiTicket = Array.isArray(installment.tickets) && installment.tickets.length > 1;
  const tickets = isMultiTicket ? installment.tickets : [installment];

  useEffect(() => {
    let active = true;
    setLoading(true);
    const outboxPromise = getActiveOutboxEntries();

    const loadOne = (tk) => {
      const base = isOfflineId(tk.id)
        ? Promise.resolve({
            summary: {
              due_amount: Number(tk.due_amount || 0),
              total_collected: 0,
              total_refunded: 0,
              net_paid: 0,
              balance: Number(tk.due_amount || 0),
            },
            transactions: [],
          })
        : api.get(`/installments/${tk.id}/history`);
      return Promise.all([base, outboxPromise]).then(([res, activeOutbox]) => {
        const overlaid = applyOutboxToInstallmentHistory(res, tk.id, activeOutbox);
        return (overlaid.transactions || [])
          .filter((tx) => tx.payment_type === 'collection' && tx.status !== 'cancelled')
          .map((tx) => ({
            ...tx,
            ticket_number: tx.ticket_number ?? tk.ticket_number,
          }));
      });
    };

    Promise.all(tickets.map(loadOne))
      .then((lists) => {
        if (!active) return;
        const list = lists
          .flat()
          .sort((a, b) => String(b.created_at || b.payment_date || '').localeCompare(String(a.created_at || a.payment_date || '')));
        setPayments(list);
        if (list.length > 0) {
          const first = list[0];
          setSelectedId(String(first.id));
          setForm({
            payment_mode: first.payment_mode || 'cash',
            bank_account_id: first.bank_account_id ? String(first.bank_account_id) : '',
            payment_date: first.payment_date || '',
            transaction_reference: first.transaction_reference || '',
            cheque_number: first.cheque_number || '',
            cheque_date: first.cheque_date || first.payment_date || '',
            cheque_bank: first.cheque_bank || '',
            reason: '',
          });
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load payment details');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [installment.id]);

  const selectedPayment = useMemo(
    () => payments.find((p) => String(p.id) === String(selectedId)) || null,
    [payments, selectedId]
  );

  function handleSelect(pid) {
    setSelectedId(pid);
    const found = payments.find((p) => String(p.id) === String(pid));
    if (found) {
      setForm({
        payment_mode: found.payment_mode || 'cash',
        bank_account_id: found.bank_account_id ? String(found.bank_account_id) : '',
        payment_date: found.payment_date || '',
        transaction_reference: found.transaction_reference || '',
        cheque_number: found.cheque_number || '',
        cheque_date: found.cheque_date || found.payment_date || '',
        cheque_bank: found.cheque_bank || '',
        reason: '',
      });
    }
    setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!selectedPayment) {
      setError('No editable payment selected.');
      return;
    }
    if (!form.payment_date) {
      setError('Payment date is required.');
      return;
    }
    if (form.payment_mode === 'bank_transfer' && !form.bank_account_id) {
      setError('Please select a bank account for Bank Transfer payments.');
      return;
    }
    const chequeErr = validateChequeFields(form, t);
    if (chequeErr) {
      setError(chequeErr);
      return;
    }
    if (!form.reason.trim()) {
      setError('A reason is required to record this edit in the audit log.');
      return;
    }

    setSubmitting(true);
    const payload = {
      payment_mode: form.payment_mode,
      bank_account_id: form.payment_mode === 'cash' ? null : (form.bank_account_id ? Number(form.bank_account_id) : null),
      payment_date: form.payment_date,
      transaction_reference: form.transaction_reference.trim() || null,
      cheque_number: form.payment_mode === 'cheque' ? form.cheque_number.trim() : null,
      cheque_date: form.payment_mode === 'cheque' ? form.cheque_date : null,
      cheque_bank: form.payment_mode === 'cheque' ? form.cheque_bank.trim() : null,
      reason: form.reason.trim(),
    };
    const offlineOnly = isOfflineId(selectedPayment.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        const updated = await savePaymentOfflineEdit(selectedPayment, payload);
        onSaved({ ...updated, queued: true });
        return;
      }
      const updated = await api.put(`/payments/${selectedPayment.id}`, payload);
      onSaved(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        const updated = await savePaymentOfflineEdit(selectedPayment, payload);
        onSaved({ ...updated, queued: true });
        return;
      }
      setError(err.message || 'Failed to update payment details');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={`Edit Payment — Installment #${installment.installment_number}`} onClose={onClose} width={520}>
      <div className="card card-subtle form-summary-card" style={{ marginBottom: 14 }}>
        <div>
          <div><strong>{installment.member_name}</strong> ({installment.member_phone})</div>
          <div>
            {installment.group_name}{installment.group_code ? ` (${installment.group_code})` : ''} · Ticket #{installment.ticket_number}
          </div>
        </div>
        {selectedPayment && (
          <div className="form-summary-highlight">
            {selectedPayment.receipt_number}
            <strong>{formatCurrency(selectedPayment.amount)}</strong>
          </div>
        )}
      </div>

      {error && <div className="banner-error">{error}</div>}

      {loading ? (
        <div className="empty-state">Loading payment details...</div>
      ) : payments.length === 0 ? (
        <>
          <div className="empty-state">No completed collection payments found for this installment.</div>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
          </div>
        </>
      ) : (
        <form className="modal-form compact-form" onSubmit={handleSubmit}>
          <div className="form-fields">
            <div style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>
              Only payment mode, date, and reference can be corrected here. Amounts and financial history cannot be altered; use Collect or Refund to adjust amounts.
            </div>

            {payments.length > 1 && (
              <div className="field">
                <label>Payment Receipt</label>
                <select value={selectedId} onChange={(e) => handleSelect(e.target.value)}>
                  {payments.map((p) => (
                    <option key={p.id} value={p.id}>
                      {isMultiTicket && p.ticket_number ? `Ticket #${p.ticket_number} · ` : ''}
                      {p.receipt_number} · {formatCurrency(p.amount)} · {p.payment_date}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-grid form-grid-2">
              <div className="field">
                <label>Payment Mode</label>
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

              <div className="field">
                <label>Payment Date</label>
                <input
                  type="date"
                  value={form.payment_date}
                  onChange={(e) => setForm((f) => ({ ...f, payment_date: e.target.value }))}
                  required
                />
              </div>

              <ChequeFields
                idPrefix="edit-cheque"
                paymentMode={form.payment_mode}
                chequeNumber={form.cheque_number}
                chequeDate={form.cheque_date}
                chequeBank={form.cheque_bank}
                onChange={(field, val) => setForm((f) => ({ ...f, [field]: val }))}
              />
            </div>

            <BankAccountSelect
              id="edit-bank-account"
              accounts={bankAccounts}
              paymentMode={form.payment_mode}
              value={form.bank_account_id}
              historicalLabel={
                selectedPayment?.bank_name
                  ? `${selectedPayment.bank_name} — ${selectedPayment.bank_account_number || ''} (Inactive)`
                  : ''
              }
              onChange={(val) => setForm((f) => ({ ...f, bank_account_id: val }))}
            />

            <div className="field">
              <label>Transaction Reference (Optional)</label>
              <input
                placeholder="UTR / Cheque / Ref #"
                value={form.transaction_reference}
                onChange={(e) => setForm((f) => ({ ...f, transaction_reference: e.target.value }))}
              />
            </div>

            <div className="field">
              <label>Reason for Edit</label>
              <textarea
                rows={2}
                placeholder="e.g. Corrected payment mode from Cash to UPI"
                value={form.reason}
                onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
