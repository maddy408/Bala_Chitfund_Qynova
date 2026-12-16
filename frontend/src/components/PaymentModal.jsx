import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { queuePayment, isOfflineId } from '../offline/sync';
import { applyOutboxToDueInstallments, applyOutboxToInstallments, getActiveOutboxEntries } from '../offline/overlay';
import BankAccountSelect, { useBankAccountOptions } from './BankAccountSelect';
import ChequeFields, { validateChequeFields } from './ChequeFields';
import { useLanguage } from '../context/LanguageContext';

function formatMonthLabel(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function statusBadgeClass(status, isPaid) {
  if (isPaid || status === 'paid') return 'badge-success';
  if (status === 'partial') return 'badge-warning';
  if (status === 'overdue') return 'badge-danger';
  return 'badge-pending';
}

function makeClientUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pay-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export default function PaymentModal({ installment, onClose, onSaved }) {
  const { t } = useLanguage();
  const defaultRemaining = Math.max(0, Number(installment.due_amount) - Number(installment.paid_amount));
  const [clientUuid] = useState(makeClientUuid);
  const [schedule, setSchedule] = useState(
    Array.isArray(installment.schedule) && installment.schedule.length > 0
      ? installment.schedule
      : [installment]
  );
  const [loadingSchedule, setLoadingSchedule] = useState(
    !(Array.isArray(installment.schedule) && installment.schedule.length > 0) && !isOfflineId(installment.group_ticket_id)
  );
  const [selectedMap, setSelectedMap] = useState({
    [installment.id]: defaultRemaining.toFixed(2),
  });
  const [form, setForm] = useState({
    payment_mode: 'cash',
    bank_account_id: '',
    transaction_reference: '',
    cheque_number: '',
    cheque_date: new Date().toISOString().slice(0, 10),
    cheque_bank: '',
    payment_date: new Date().toISOString().slice(0, 10),
  });
  const { accounts: bankAccounts, defaultAccount } = useBankAccountOptions();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (Array.isArray(installment.schedule) && installment.schedule.length > 0) {
      setSchedule(installment.schedule);
      setLoadingSchedule(false);
      return undefined;
    }
    let active = true;
    setLoadingSchedule(true);
    if (isOfflineId(installment.group_ticket_id)) {
      getActiveOutboxEntries()
        .then((activeOutbox) => {
          if (!active) return;
          const overlaid = applyOutboxToDueInstallments([], null, null, activeOutbox, {});
          const ticketRows = (overlaid.items || [])
            .filter((row) => String(row.group_ticket_id) === String(installment.group_ticket_id))
            .sort((a, b) => Number(a.installment_number) - Number(b.installment_number));
          if (ticketRows.length > 0) {
            setSchedule(ticketRows);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingSchedule(false);
        });
      return () => {
        active = false;
      };
    }
    api
      .get(`/tickets/${installment.group_ticket_id}/installments`)
      .then(async (rows) => {
        if (!active || !Array.isArray(rows) || rows.length === 0) return;
        const activeOutbox = await getActiveOutboxEntries();
        if (!active) return;
        const overlaid = applyOutboxToInstallments(rows, null, activeOutbox);
        setSchedule(overlaid.items || rows);
      })
      .catch(() => {
        // Offline or unreachable: keep single installment fallback
      })
      .finally(() => {
        if (active) setLoadingSchedule(false);
      });
    return () => {
      active = false;
    };
  }, [installment.group_ticket_id, installment.schedule]);

  const allocations = useMemo(() => {
    const list = [];
    for (const row of schedule) {
      if (selectedMap[row.id] !== undefined) {
        const rem = Math.max(0, Number(row.due_amount) - Number(row.paid_amount));
        if (rem > 0) {
          list.push({
            installment: row,
            remaining: rem,
            amount: selectedMap[row.id],
          });
        }
      }
    }
    return list;
  }, [schedule, selectedMap]);

  const totalAmount = useMemo(() => {
    return allocations.reduce((sum, item) => {
      const val = Number(item.amount);
      return sum + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
  }, [allocations]);

  function toggleInstallment(row) {
    const rem = Math.max(0, Number(row.due_amount) - Number(row.paid_amount));
    if (rem <= 0) return;
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[row.id] !== undefined) {
        delete next[row.id];
      } else {
        next[row.id] = rem.toFixed(2);
      }
      return next;
    });
  }

  function updateAllocationAmount(id, val) {
    setSelectedMap((prev) => ({
      ...prev,
      [id]: val,
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (allocations.length === 0) {
      setError('Please select at least one unpaid installment.');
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

    for (const item of allocations) {
      const amt = Number(item.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        setError(`Enter a valid amount for Installment #${item.installment.installment_number}.`);
        return;
      }
      if (amt > item.remaining + 0.001) {
        setError(
          `Amount for Installment #${item.installment.installment_number} cannot exceed ${formatCurrency(item.remaining)}.`
        );
        return;
      }
    }

    setSubmitting(true);

    const selectedBank = form.payment_mode !== 'cash' && form.bank_account_id
      ? bankAccounts.find((a) => String(a.id) === String(form.bank_account_id))
      : null;
    const payloadBase = {
      ...form,
      bank_account_id: form.payment_mode === 'cash' ? null : (form.bank_account_id ? Number(form.bank_account_id) : null),
      cheque_number: form.payment_mode === 'cheque' ? form.cheque_number.trim() : null,
      cheque_date: form.payment_mode === 'cheque' ? form.cheque_date : null,
      cheque_bank: form.payment_mode === 'cheque' ? form.cheque_bank.trim() : null,
    };

    const hasOfflineInst = allocations.some((item) => isOfflineId(item.installment.id));
    if (hasOfflineInst || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      let lastEntry = null;
      for (const item of allocations) {
        const body = {
          ...payloadBase,
          amount: Number(item.amount).toFixed(2),
          installment_id: item.installment.id,
        };
        lastEntry = await queuePayment(body, {
          member_id: installment.member_id ?? null,
          group_ticket_id: installment.group_ticket_id ?? null,
          group_id: installment.group_id ?? null,
          member_name: installment.member_name,
          member_code: installment.member_code,
          group_name: installment.group_name,
          group_code: installment.group_code,
          ticket_number: installment.ticket_number,
          installment_number: item.installment.installment_number,
          due_date: item.installment.due_date,
          amount: Number(item.amount).toFixed(2),
          bank_name: selectedBank?.bank_name || null,
          bank_account_number: selectedBank?.account_number || null,
        });
      }
      setSubmitting(false);
      onSaved({
        queued: true,
        amount: totalAmount.toFixed(2),
        offline_uuid: lastEntry?.uuid,
      });
      return;
    }

    try {
      if (allocations.length === 1) {
        const only = allocations[0];
        const body = {
          ...payloadBase,
          amount: Number(only.amount).toFixed(2),
          installment_id: only.installment.id,
          client_uuid: clientUuid,
        };
        const payment = await api.post('/payments', body);
        onSaved(payment, {
          isPartial: Number(only.amount) + 0.009 < only.remaining,
          installment: only.installment,
        });
        return;
      }

      const bulkBody = {
        ...payloadBase,
        client_uuid: clientUuid,
        allocations: allocations.map((a) => ({
          installment_id: a.installment.id,
          amount: Number(a.amount).toFixed(2),
        })),
      };
      const payment = await api.post('/payments/bulk', bulkBody);
      onSaved(payment, {
        isPartial: false,
        installment: allocations[0].installment,
        multiCount: allocations.length,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        let lastEntry = null;
        for (const item of allocations) {
          const body = {
            ...payloadBase,
            amount: Number(item.amount).toFixed(2),
            installment_id: item.installment.id,
          };
          lastEntry = await queuePayment(body, {
            member_id: installment.member_id ?? null,
            member_name: installment.member_name,
            member_code: installment.member_code || '',
            member_phone: installment.member_phone,
            group_id: installment.group_id ?? null,
            group_ticket_id: installment.group_ticket_id ?? null,
            group_name: installment.group_name,
            group_code: installment.group_code,
            ticket_number: installment.ticket_number,
            installment_id: item.installment.id,
            installment_number: item.installment.installment_number,
            due_date: item.installment.due_date,
            bank_name: selectedBank?.bank_name || null,
            bank_account_number: selectedBank?.account_number || null,
          });
        }
        onSaved({
          ...payloadBase,
          queued: true,
          offline_uuid: lastEntry?.uuid,
          amount: totalAmount.toFixed(2),
          receipt_number: null,
        });
        return;
      }
      setError(err.message || 'Failed to record payment');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Collect Payment" onClose={onClose} width={640}>
      <div className="card card-subtle form-summary-card">
        <div>
          <div><strong>{installment.member_name}</strong> ({installment.member_phone})</div>
          <div>{installment.group_name} ({installment.group_code}) · Ticket #{installment.ticket_number}</div>
          <div>{allocations.length} installment(s) selected</div>
        </div>
        <div className="form-summary-highlight">
          Total Payment
          <strong>{formatCurrency(totalAmount)}</strong>
        </div>
      </div>

      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          <div className="field">
            <label>Select Installments (Current, Overdue &amp; Advance Future Months)</label>
            <div className="assign-member-list" style={{ maxHeight: 210, border: '1px solid var(--color-border)', borderRadius: 8, padding: 6 }}>
              {loadingSchedule ? (
                <div className="empty-state" style={{ padding: 12 }}>Loading ticket installments...</div>
              ) : (
                schedule.map((row) => {
                  const rem = Math.max(0, Number(row.due_amount) - Number(row.paid_amount));
                  const isPaid = row.status === 'paid' || rem <= 0;
                  const isChecked = selectedMap[row.id] !== undefined && !isPaid;

                  return (
                    <div key={row.id} className="assign-member-row" style={{ opacity: isPaid ? 0.65 : 1 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, margin: 0, cursor: isPaid ? 'default' : 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={isPaid}
                          onChange={() => toggleInstallment(row)}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>
                            #{row.installment_number} · {formatMonthLabel(row.due_date)}{' '}
                            <span className={`badge ${statusBadgeClass(row.status, isPaid)}`} style={{ marginLeft: 4 }}>
                              {row.status}
                            </span>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                            Due {formatDate(row.due_date)} · Due {formatCurrency(row.due_amount)}
                            {Number(row.winner_extra_amount || 0) > 0 ? ` (incl. +${formatCurrency(row.winner_extra_amount)} winner extra)` : ''} · Remaining {formatCurrency(rem)}
                          </div>
                        </div>
                      </label>

                      {isChecked && (
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={rem}
                          value={selectedMap[row.id]}
                          onChange={(e) => updateAllocationAmount(row.id, e.target.value)}
                          style={{ width: 105 }}
                          aria-label={`Amount for installment #${row.installment_number}`}
                          required
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="form-grid form-grid-2">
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
              idPrefix="collect-cheque"
              paymentMode={form.payment_mode}
              chequeNumber={form.cheque_number}
              chequeDate={form.cheque_date}
              chequeBank={form.cheque_bank}
              onChange={(field, val) => setForm((f) => ({ ...f, [field]: val }))}
            />

            <BankAccountSelect
              id="collect-bank-account"
              accounts={bankAccounts}
              paymentMode={form.payment_mode}
              value={form.bank_account_id}
              onChange={(val) => setForm((f) => ({ ...f, bank_account_id: val }))}
            />

            {form.payment_mode !== 'cash' && (
              <div className="field">
                <label>UTR / Transaction Reference (Optional)</label>
                <input
                  value={form.transaction_reference}
                  placeholder="UTR / Reference #"
                  onChange={(e) => setForm((f) => ({ ...f, transaction_reference: e.target.value }))}
                />
              </div>
            )}
          </div>
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting || allocations.length === 0}>
            {submitting ? 'Recording...' : `Record Payment (${formatCurrency(totalAmount)})`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
