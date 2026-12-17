import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { isOfflineId, queueRefund } from '../offline/sync';
import { applyOutboxToInstallmentHistory, getActiveOutboxEntries } from '../offline/overlay';
import BankAccountSelect, { useBankAccountOptions } from './BankAccountSelect';
import ChequeFields, { validateChequeFields } from './ChequeFields';
import { useLanguage } from '../context/LanguageContext';
import { formatPaymentMode } from '../utils/format';

function makeClientUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ref-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export default function InstallmentRefundModal({ installment, onClose, onSaved }) {
  const { t } = useLanguage();
  const [clientUuid] = useState(makeClientUuid);
  const [loading, setLoading] = useState(true);
  const [refundablePayments, setRefundablePayments] = useState([]);
  const [selectedPaymentId, setSelectedPaymentId] = useState('');
  const [form, setForm] = useState({
    amount: '',
    payment_mode: 'cash',
    bank_account_id: '',
    payment_date: new Date().toISOString().slice(0, 10),
    transaction_reference: '',
    cheque_number: '',
    cheque_date: new Date().toISOString().slice(0, 10),
    cheque_bank: '',
    reason: '',
  });
  const { accounts: bankAccounts, defaultAccount } = useBankAccountOptions();
  const [confirming, setConfirming] = useState(false);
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
      return Promise.all([base, outboxPromise]).then(([res, outboxEntries]) => {
        const overlaid = applyOutboxToInstallmentHistory(res, tk.id, outboxEntries);
        return (overlaid.transactions || [])
          .filter(
            (tx) =>
              tx.payment_type === 'collection' &&
              tx.status !== 'cancelled' &&
              Number(tx.refundable_amount ?? tx.amount) > 0
          )
          .map((tx) => ({
            ...tx,
            ticket_number: tx.ticket_number ?? tk.ticket_number,
            _ticket: tk,
          }));
      });
    };

    Promise.all(tickets.map(loadOne))
      .then((lists) => {
        if (!active) return;
        const list = lists
          .flat()
          .sort((a, b) => String(b.created_at || b.payment_date || '').localeCompare(String(a.created_at || a.payment_date || '')));
        setRefundablePayments(list);
        if (list.length > 0) {
          setSelectedPaymentId(String(list[0].id));
          setForm((f) => ({
            ...f,
            amount: Number(list[0].refundable_amount).toFixed(2),
            payment_mode: list[0].payment_mode || 'cash',
            bank_account_id:
              list[0].payment_mode && list[0].payment_mode !== 'cash'
                ? (list[0].bank_account_id ? String(list[0].bank_account_id) : f.bank_account_id)
                : '',
          }));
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
    () => refundablePayments.find((p) => String(p.id) === String(selectedPaymentId)) || null,
    [refundablePayments, selectedPaymentId]
  );

  const maxRefundable = selectedPayment ? Number(selectedPayment.refundable_amount) : 0;

  function handleSelectPayment(pid) {
    setSelectedPaymentId(pid);
    const found = refundablePayments.find((p) => String(p.id) === String(pid));
    if (found) {
      setForm((f) => ({
        ...f,
        amount: Number(found.refundable_amount).toFixed(2),
        payment_mode: found.payment_mode || f.payment_mode,
        bank_account_id:
          found.payment_mode && found.payment_mode !== 'cash'
            ? (found.bank_account_id ? String(found.bank_account_id) : f.bank_account_id)
            : '',
      }));
    }
    setConfirming(false);
    setError('');
  }

  function handleReview(e) {
    e.preventDefault();
    setError('');

    if (!selectedPayment) {
      setError('No refundable payment selected.');
      return;
    }
    const amt = Number(form.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Refund amount must be greater than zero.');
      return;
    }
    if (amt > maxRefundable + 0.001) {
      setError(`Refund amount cannot exceed ${formatCurrency(maxRefundable)}.`);
      return;
    }
    if (!form.payment_date) {
      setError('Refund date is required.');
      return;
    }
    if (form.payment_mode === 'bank_transfer' && !form.bank_account_id) {
      setError('Please select a bank account for Bank Transfer refunds.');
      return;
    }
    const chequeErr = validateChequeFields(form, t);
    if (chequeErr) {
      setError(chequeErr);
      return;
    }
    if (!form.reason.trim()) {
      setError('A refund reason is required.');
      return;
    }

    setConfirming(true);
  }

  async function handleConfirmRefund() {
    setError('');
    setSubmitting(true);
    const selectedBank = form.payment_mode !== 'cash' && form.bank_account_id
      ? bankAccounts.find((a) => String(a.id) === String(form.bank_account_id))
      : null;
    const body = {
      payment_id: isOfflineId(selectedPayment.id) ? selectedPayment.id : Number(selectedPayment.id),
      amount: Number(form.amount).toFixed(2),
      payment_mode: form.payment_mode,
      bank_account_id: form.payment_mode === 'cash' ? null : (form.bank_account_id ? Number(form.bank_account_id) : null),
      payment_date: form.payment_date,
      transaction_reference: form.transaction_reference.trim() || null,
      cheque_number: form.payment_mode === 'cheque' ? form.cheque_number.trim() : null,
      cheque_date: form.payment_mode === 'cheque' ? form.cheque_date : null,
      cheque_bank: form.payment_mode === 'cheque' ? form.cheque_bank.trim() : null,
      reason: form.reason.trim(),
      client_uuid: clientUuid,
    };
    const targetTicket = selectedPayment._ticket || installment;
    const meta = {
      member_id: targetTicket.member_id ?? installment.member_id ?? null,
      member_name: targetTicket.member_name || installment.member_name,
      member_code: targetTicket.member_code || installment.member_code || '',
      member_phone: targetTicket.member_phone || installment.member_phone,
      group_id: targetTicket.group_id ?? installment.group_id ?? null,
      group_ticket_id: targetTicket.group_ticket_id ?? null,
      group_name: targetTicket.group_name || installment.group_name,
      group_code: targetTicket.group_code || installment.group_code,
      ticket_number: targetTicket.ticket_number ?? selectedPayment.ticket_number,
      installment_id: targetTicket.id,
      installment_number: targetTicket.installment_number ?? installment.installment_number,
      due_date: targetTicket.due_date || installment.due_date,
      refund_of_receipt_number: selectedPayment.receipt_number || null,
      bank_name: selectedBank?.bank_name || null,
      bank_account_number: selectedBank?.account_number || null,
    };
    const offlineOnly =
      isOfflineId(targetTicket.id) ||
      isOfflineId(selectedPayment.id) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        const entry = await queueRefund(targetTicket.id, body, meta);
        onSaved({
          ...body,
          payment_type: 'refund',
          queued: true,
          offline_uuid: entry.uuid,
          receipt_number: null,
        });
        return;
      }
      const refund = await api.post(`/installments/${targetTicket.id}/refund`, body);
      onSaved(refund);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        const entry = await queueRefund(targetTicket.id, body, meta);
        onSaved({
          ...body,
          payment_type: 'refund',
          queued: true,
          offline_uuid: entry.uuid,
          receipt_number: null,
        });
        return;
      }
      setError(err.message || 'Failed to process refund');
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={`Refund Installment #${installment.installment_number}`} onClose={onClose} width={540}>
      <div className="card card-subtle form-summary-card" style={{ marginBottom: 14 }}>
        <div>
          <div><strong>{installment.member_name}</strong> ({installment.member_phone})</div>
          <div>
            {installment.group_name}{installment.group_code ? ` (${installment.group_code})` : ''} · Ticket #{installment.ticket_number}
          </div>
        </div>
        <div className="form-summary-highlight">
          Paid Amount
          <strong>{formatCurrency(installment.paid_amount)}</strong>
        </div>
      </div>

      {error && <div className="banner-error">{error}</div>}

      {loading ? (
        <div className="empty-state">Loading refundable payments...</div>
      ) : refundablePayments.length === 0 ? (
        <>
          <div className="empty-state">No refundable payments remain for this installment.</div>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
          </div>
        </>
      ) : confirming ? (
        <div className="modal-form compact-form">
          <div className="banner-warning">
            <strong>Confirm Refund:</strong> This will create a separate refund transaction linked to receipt{' '}
            <strong>{selectedPayment.receipt_number}</strong> and update Installment #{installment.installment_number}&apos;s paid amount and status. Original payment records are preserved.
          </div>
          <div className="card card-subtle" style={{ padding: 12, fontSize: 13.5, display: 'grid', gap: 6 }}>
            <div><strong>Original Receipt:</strong> {selectedPayment.receipt_number} ({formatCurrency(selectedPayment.amount)})</div>
            <div><strong>Refund Amount:</strong> {formatCurrency(form.amount)}</div>
            <div><strong>Refund Method:</strong> {formatPaymentMode(form.payment_mode, t)}</div>
            <div><strong>Refund Date:</strong> {formatDate(form.payment_date)}</div>
            {form.payment_mode === 'cheque' && (
              <>
                <div><strong>{t('cheque.chequeNumber')}:</strong> {form.cheque_number.trim()}</div>
                <div><strong>{t('cheque.chequeDate')}:</strong> {formatDate(form.cheque_date)}</div>
                <div><strong>{t('cheque.issuingBank')}:</strong> {form.cheque_bank.trim()}</div>
              </>
            )}
            {form.transaction_reference.trim() && (
              <div><strong>Reference:</strong> {form.transaction_reference.trim()}</div>
            )}
            <div><strong>Reason:</strong> {form.reason.trim()}</div>
          </div>
          <div className="form-actions" style={{ marginTop: 14 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)} disabled={submitting}>
              Back
            </button>
            <button type="button" className="btn btn-danger" onClick={handleConfirmRefund} disabled={submitting}>
              {submitting ? 'Processing...' : 'Confirm Refund'}
            </button>
          </div>
        </div>
      ) : (
        <form className="modal-form compact-form" onSubmit={handleReview}>
          <div className="form-fields">
            {refundablePayments.length > 1 && (
              <div className="field">
                <label>Original Payment Receipt</label>
                <select value={selectedPaymentId} onChange={(e) => handleSelectPayment(e.target.value)}>
                  {refundablePayments.map((p) => (
                    <option key={p.id} value={p.id}>
                      {isMultiTicket && p.ticket_number ? `Ticket #${p.ticket_number} · ` : ''}
                      {p.receipt_number} · Paid {formatCurrency(p.amount)} · Refundable {formatCurrency(p.refundable_amount)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-grid form-grid-2">
              <div className="field">
                <label>Refund Amount (Max {formatCurrency(maxRefundable)})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={maxRefundable}
                  value={form.amount}
                  onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                  required
                />
              </div>

              <div className="field">
                <label>Refund Method</label>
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
                <label>Refund Date</label>
                <input
                  type="date"
                  value={form.payment_date}
                  onChange={(e) => setForm((f) => ({ ...f, payment_date: e.target.value }))}
                  required
                />
              </div>

              <ChequeFields
                idPrefix="refund-cheque"
                paymentMode={form.payment_mode}
                chequeNumber={form.cheque_number}
                chequeDate={form.cheque_date}
                chequeBank={form.cheque_bank}
                onChange={(field, val) => setForm((f) => ({ ...f, [field]: val }))}
              />

              <BankAccountSelect
                id="refund-bank-account"
                accounts={bankAccounts}
                paymentMode={form.payment_mode}
                value={form.bank_account_id}
                onChange={(val) => setForm((f) => ({ ...f, bank_account_id: val }))}
              />

              <div className="field">
                <label>UTR / Reference (Optional)</label>
                <input
                  placeholder="UTR / Cheque / Ref #"
                  value={form.transaction_reference}
                  onChange={(e) => setForm((f) => ({ ...f, transaction_reference: e.target.value }))}
                />
              </div>
            </div>

            <div className="field">
              <label>Reason for Refund</label>
              <textarea
                rows={2}
                placeholder="Explain why this refund is being issued..."
                value={form.reason}
                onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-danger">
              Review Refund
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
