import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { queueBulkPayment, queuePayment, isOfflineId } from '../offline/sync';
import { applyOutboxToDueInstallments, applyOutboxToInstallments, getActiveOutboxEntries } from '../offline/overlay';
import { allocateAmountAcrossTickets } from '../utils/groupInstallments';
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
  const isMultiTicket = Array.isArray(installment.tickets) && installment.tickets.length > 1;
  const baseInstallment =
    Array.isArray(installment.tickets) && installment.tickets.length === 1
      ? installment.tickets[0]
      : installment;

  const multiTickets = useMemo(() => {
    if (!isMultiTicket) return [];
    return [...installment.tickets].sort((a, b) =>
      String(a.ticket_number ?? '').localeCompare(String(b.ticket_number ?? ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    );
  }, [isMultiTicket, installment.tickets]);

  const combinedRemaining = useMemo(() => {
    if (!isMultiTicket) {
      return Math.max(0, Number(baseInstallment.due_amount) - Number(baseInstallment.paid_amount));
    }
    const sum = multiTickets.reduce(
      (acc, tk) => acc + Math.max(0, Number(tk.due_amount || 0) - Number(tk.paid_amount || 0)),
      0
    );
    return Math.round((sum + Number.EPSILON) * 100) / 100;
  }, [isMultiTicket, multiTickets, baseInstallment.due_amount, baseInstallment.paid_amount]);

  const [combinedAmount, setCombinedAmount] = useState(() => combinedRemaining.toFixed(2));
  const [clientUuid] = useState(makeClientUuid);
  const [schedule, setSchedule] = useState(
    Array.isArray(baseInstallment.schedule) && baseInstallment.schedule.length > 0
      ? baseInstallment.schedule
      : [baseInstallment]
  );
  const [loadingSchedule, setLoadingSchedule] = useState(
    !isMultiTicket &&
      !(Array.isArray(baseInstallment.schedule) && baseInstallment.schedule.length > 0) &&
      !isOfflineId(baseInstallment.group_ticket_id)
  );
  const [selectedMap, setSelectedMap] = useState({
    [baseInstallment.id]: combinedRemaining.toFixed(2),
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
    if (isMultiTicket) {
      setLoadingSchedule(false);
      return undefined;
    }
    if (Array.isArray(baseInstallment.schedule) && baseInstallment.schedule.length > 0) {
      setSchedule(baseInstallment.schedule);
      setLoadingSchedule(false);
      return undefined;
    }
    let active = true;
    setLoadingSchedule(true);
    if (isOfflineId(baseInstallment.group_ticket_id)) {
      getActiveOutboxEntries()
        .then((activeOutbox) => {
          if (!active) return;
          const overlaid = applyOutboxToDueInstallments([], null, null, activeOutbox, {});
          const ticketRows = (overlaid.items || [])
            .filter((row) => String(row.group_ticket_id) === String(baseInstallment.group_ticket_id))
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
      .get(`/tickets/${baseInstallment.group_ticket_id}/installments`)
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
  }, [isMultiTicket, baseInstallment.group_ticket_id, baseInstallment.schedule]);

  const multiAllocations = useMemo(() => {
    if (!isMultiTicket) return [];
    return allocateAmountAcrossTickets(multiTickets, combinedAmount);
  }, [isMultiTicket, multiTickets, combinedAmount]);

  const allocations = useMemo(() => {
    if (isMultiTicket) {
      return multiAllocations
        .filter((a) => a.amount > 0)
        .map((a) => ({
          installment: a.ticket,
          remaining: a.remaining,
          amount: a.amount.toFixed(2),
          remainingAfter: a.remainingAfter,
        }));
    }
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
  }, [isMultiTicket, multiAllocations, schedule, selectedMap]);

  const totalAmount = useMemo(() => {
    if (isMultiTicket) {
      const val = Number(combinedAmount);
      return Number.isFinite(val) && val > 0 ? Math.min(val, combinedRemaining) : 0;
    }
    return allocations.reduce((sum, item) => {
      const val = Number(item.amount);
      return sum + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
  }, [isMultiTicket, combinedAmount, combinedRemaining, allocations]);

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

    if (isMultiTicket) {
      const amt = Number(combinedAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        setError('Enter a valid payment amount greater than zero.');
        return;
      }
      if (amt > combinedRemaining + 0.001) {
        setError(`Amount cannot exceed combined remaining balance of ${formatCurrency(combinedRemaining)}.`);
        return;
      }
    }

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

    const queueOffline = async () => {
      if (isMultiTicket && allocations.length > 1) {
        const bulkBody = {
          ...payloadBase,
          client_uuid: clientUuid,
          allocations: allocations.map((a) => ({
            installment_id: a.installment.id,
            amount: Number(a.amount).toFixed(2),
          })),
        };
        const entry = await queueBulkPayment(bulkBody, {
          member_id: baseInstallment.member_id ?? null,
          member_name: baseInstallment.member_name,
          member_code: baseInstallment.member_code || '',
          member_phone: baseInstallment.member_phone,
          group_id: baseInstallment.group_id ?? null,
          group_name: baseInstallment.group_name,
          group_code: baseInstallment.group_code,
          installment_number: baseInstallment.installment_number,
          due_date: baseInstallment.due_date,
          total_amount: totalAmount.toFixed(2),
          bank_name: selectedBank?.bank_name || null,
          bank_account_number: selectedBank?.account_number || null,
          allocations: allocations.map((a) => ({
            installment_id: a.installment.id,
            group_ticket_id: a.installment.group_ticket_id ?? null,
            ticket_number: a.installment.ticket_number,
            installment_number: a.installment.installment_number,
            due_date: a.installment.due_date,
            amount: Number(a.amount).toFixed(2),
          })),
        });
        return {
          ...payloadBase,
          queued: true,
          offline_uuid: entry?.uuid,
          amount: totalAmount.toFixed(2),
          receipt_number: null,
        };
      }

      let lastEntry = null;
      for (const item of allocations) {
        const body = {
          ...payloadBase,
          amount: Number(item.amount).toFixed(2),
          installment_id: item.installment.id,
        };
        lastEntry = await queuePayment(body, {
          member_id: item.installment.member_id ?? baseInstallment.member_id ?? null,
          member_name: item.installment.member_name || baseInstallment.member_name,
          member_code: item.installment.member_code || baseInstallment.member_code || '',
          member_phone: item.installment.member_phone || baseInstallment.member_phone,
          group_id: item.installment.group_id ?? baseInstallment.group_id ?? null,
          group_ticket_id: item.installment.group_ticket_id ?? baseInstallment.group_ticket_id ?? null,
          group_name: item.installment.group_name || baseInstallment.group_name,
          group_code: item.installment.group_code || baseInstallment.group_code,
          ticket_number: item.installment.ticket_number ?? baseInstallment.ticket_number,
          installment_id: item.installment.id,
          installment_number: item.installment.installment_number,
          due_date: item.installment.due_date,
          amount: Number(item.amount).toFixed(2),
          bank_name: selectedBank?.bank_name || null,
          bank_account_number: selectedBank?.account_number || null,
        });
      }
      return {
        ...payloadBase,
        queued: true,
        offline_uuid: lastEntry?.uuid,
        amount: totalAmount.toFixed(2),
        receipt_number: null,
      };
    };

    const hasOfflineInst = allocations.some((item) => isOfflineId(item.installment.id));
    if (hasOfflineInst || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      const queuedRes = await queueOffline();
      setSubmitting(false);
      onSaved(queuedRes, {
        isPartial: isMultiTicket && totalAmount + 0.009 < combinedRemaining,
        installment: allocations[0]?.installment || baseInstallment,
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
      const partialTicket = isMultiTicket
        ? (multiAllocations.find((a) => a.remainingAfter > 0.009)?.ticket || allocations[0].installment)
        : allocations[0].installment;
      onSaved(payment, {
        isPartial: isMultiTicket ? totalAmount + 0.009 < combinedRemaining : false,
        installment: partialTicket,
        multiCount: allocations.length,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        const queuedRes = await queueOffline();
        onSaved(queuedRes, {
          isPartial: isMultiTicket && totalAmount + 0.009 < combinedRemaining,
          installment: allocations[0]?.installment || baseInstallment,
        });
        return;
      }
      setError(err.message || 'Failed to record payment');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Collect Payment" onClose={onClose} width={isMultiTicket ? 680 : 640}>
      <div className="card card-subtle form-summary-card">
        <div>
          <div><strong>{baseInstallment.member_name}</strong> ({baseInstallment.member_phone})</div>
          {isMultiTicket ? (
            <>
              <div>
                {baseInstallment.group_name} ({baseInstallment.group_code}) · Installment #{baseInstallment.installment_number} ({formatMonthLabel(baseInstallment.due_date)})
              </div>
              <div>{multiTickets.length} Tickets · Combined Balance {formatCurrency(combinedRemaining)}</div>
            </>
          ) : (
            <>
              <div>{baseInstallment.group_name} ({baseInstallment.group_code}) · Ticket #{baseInstallment.ticket_number}</div>
              <div>{allocations.length} installment(s) selected</div>
            </>
          )}
        </div>
        <div className="form-summary-highlight">
          Total Payment
          <strong>{formatCurrency(totalAmount)}</strong>
        </div>
      </div>

      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          {isMultiTicket ? (
            <>
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label style={{ marginBottom: 0 }}>Combined Payment Amount (₹) *</label>
                  {Math.abs((Number(combinedAmount) || 0) - combinedRemaining) > 0.009 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCombinedAmount(combinedRemaining.toFixed(2))}
                    >
                      Pay Full Balance ({formatCurrency(combinedRemaining)})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={combinedRemaining}
                  value={combinedAmount}
                  onChange={(e) => setCombinedAmount(e.target.value)}
                  placeholder="Enter full or partial amount"
                  aria-label="Combined payment amount"
                  required
                />
              </div>

              <div className="field">
                <label>Ticket-Wise Allocation</label>
                <div className="table-wrap" style={{ maxHeight: 220, border: '1px solid var(--color-border)', borderRadius: 8 }}>
                  <table style={{ fontSize: 13, margin: 0 }}>
                    <thead>
                      <tr>
                        <th>Ticket</th>
                        <th style={{ textAlign: 'right' }}>Due</th>
                        <th style={{ textAlign: 'right' }}>Paid</th>
                        <th style={{ textAlign: 'right' }}>Balance</th>
                        <th style={{ textAlign: 'right' }}>This Payment</th>
                        <th style={{ textAlign: 'right' }}>New Bal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {multiAllocations.map(({ ticket, remaining, amount, remainingAfter }) => {
                        const isTicketPaid = remaining <= 0.009;
                        return (
                          <tr key={ticket.id} style={{ opacity: isTicketPaid ? 0.65 : 1 }}>
                            <td style={{ fontWeight: 600 }}>
                              #{ticket.ticket_number}
                              {isTicketPaid && (
                                <span className="badge badge-success" style={{ marginLeft: 6, fontSize: 10.5 }}>
                                  Paid
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: 'right' }}>{formatCurrency(ticket.due_amount)}</td>
                            <td style={{ textAlign: 'right' }}>{formatCurrency(ticket.paid_amount)}</td>
                            <td style={{ textAlign: 'right' }}>{formatCurrency(remaining)}</td>
                            <td style={{ textAlign: 'right', fontWeight: amount > 0 ? 600 : 400, color: amount > 0 ? 'var(--color-primary)' : 'var(--color-muted)' }}>
                              {formatCurrency(amount)}
                            </td>
                            <td style={{ textAlign: 'right' }}>{formatCurrency(remainingAfter)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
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
          )}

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
