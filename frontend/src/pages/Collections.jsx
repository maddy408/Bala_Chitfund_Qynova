import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import {
  subscribeOutboxState,
  retryOutboxEntry,
  discardOutboxEntry,
  syncOutbox,
} from '../offline/sync';
import PaymentModal from '../components/PaymentModal';
import WhatsAppModal from '../components/WhatsAppModal';

const STATUS_FILTERS = [
  { value: '', label: 'All Due (pending/partial/overdue)' },
  { value: 'overdue', label: 'Overdue Only' },
  { value: 'pending', label: 'Pending Only' },
  { value: 'partial', label: 'Partially Paid' },
];

export default function Collections() {
  const [due, setDue] = useState([]);
  const [payments, setPayments] = useState([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedInstallment, setSelectedInstallment] = useState(null);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [reminderInstallment, setReminderInstallment] = useState(null);
  const [outbox, setOutbox] = useState({ entries: [], pendingCount: 0, failedCount: 0 });
  const [retryAmounts, setRetryAmounts] = useState({});
  const [syncError, setSyncError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get(`/installments/due${status ? `?status=${status}` : ''}`),
      api.get('/payments?payment_type=collection'),
    ])
      .then(([d, p]) => {
        setDue(d);
        setPayments(p);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [status]);

  useEffect(load, [load]);

  useEffect(() => {
    const unsubscribe = subscribeOutboxState(setOutbox);
    const onSynced = () => load();
    window.addEventListener('chitfund:outbox-synced', onSynced);
    return () => {
      unsubscribe();
      window.removeEventListener('chitfund:outbox-synced', onSynced);
    };
  }, [load]);

  function handleSaved(payment) {
    setSelectedInstallment(null);
    setLastReceipt(payment);
    if (!payment.queued) {
      load();
    }
  }

  async function handleRetry(entry) {
    setSyncError('');
    try {
      const customAmount = retryAmounts[entry.uuid];
      const nextAmt = customAmount !== undefined && customAmount !== String(entry.body.amount)
        ? customAmount
        : null;
      await retryOutboxEntry(entry.uuid, nextAmt);
      load();
    } catch (err) {
      setSyncError(err.message || 'Retry failed');
    }
  }

  async function handleDiscard(entry) {
    if (!window.confirm('Discard this failed offline transaction from the local queue? This cannot be undone and will NOT be sent to the server.')) {
      return;
    }
    await discardOutboxEntry(entry.uuid);
  }

  return (
    <div>
      <div className="page-header">
        <h2>Collections</h2>
      </div>

      {error && <div className="banner-error">{error}</div>}

      {lastReceipt && lastReceipt.queued && (
        <div className="card" style={{ marginBottom: 16, background: '#fff8e1' }}>
          You're offline — payment of {formatCurrency(lastReceipt.amount)} has been queued and will sync automatically once you're back online.{' '}
          {lastReceipt.offline_uuid && (
            <Link to={`/offline-receipts/${lastReceipt.offline_uuid}`} target="_blank">
              View / Print Provisional Receipt
            </Link>
          )}
        </div>
      )}
      {lastReceipt && !lastReceipt.queued && (
        <div className="card" style={{ marginBottom: 16, background: '#e8f5e9' }}>
          Payment of {formatCurrency(lastReceipt.amount)} recorded successfully.{' '}
          <Link to={`/payments/${lastReceipt.id}/receipt`} target="_blank">View / Print Receipt</Link>
        </div>
      )}

      {outbox.entries.length > 0 && (
        <div className="card" style={{ marginBottom: 16, borderColor: outbox.failedCount > 0 ? 'var(--color-danger)' : 'var(--color-warning)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>
              Offline Sync Queue ({outbox.pendingCount} pending, {outbox.failedCount} failed)
            </h3>
            {outbox.pendingCount > 0 && navigator.onLine && (
              <button className="btn btn-secondary" onClick={() => syncOutbox()}>
                Sync Pending Now
              </button>
            )}
          </div>
          {syncError && <div className="banner-error">{syncError}</div>}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Member / Group</th>
                  <th>Amount (₹)</th>
                  <th>Mode / Date</th>
                  <th>Details / Reason</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {outbox.entries.map((entry) => {
                  const isFailed = entry.status === 'failed';
                  const displayAmt = retryAmounts[entry.uuid] ?? String(entry.body.amount);
                  return (
                    <tr key={entry.uuid} style={isFailed ? { background: '#fdecea' } : { background: '#fff8e1' }}>
                      <td>
                        <span className="badge" style={isFailed ? { background: '#c62828', color: '#fff' } : { background: '#b26a00', color: '#fff' }}>
                          {isFailed ? 'Failed / Needs Attention' : 'Pending Sync'}
                        </span>
                      </td>
                      <td>
                        {entry.meta?.member_name || `Installment #${entry.body.installment_id}`}
                        {entry.meta?.group_name ? ` · ${entry.meta.group_name} #${entry.meta.ticket_number}` : ''}
                      </td>
                      <td>
                        {isFailed ? (
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            style={{ width: 110, padding: '6px 8px' }}
                            value={displayAmt}
                            onChange={(e) => setRetryAmounts((m) => ({ ...m, [entry.uuid]: e.target.value }))}
                            aria-label="Adjusted retry amount"
                          />
                        ) : (
                          formatCurrency(entry.body.amount)
                        )}
                      </td>
                      <td>{entry.body.payment_mode} · {formatDate(entry.body.payment_date)}</td>
                      <td style={{ fontSize: 13 }}>
                        {isFailed ? (
                          <span style={{ color: 'var(--color-danger)' }}>
                            {entry.error_message || 'Rejected by server'} (HTTP {entry.error_status})
                          </span>
                        ) : (
                          <span style={{ color: 'var(--color-muted)' }}>
                            {entry.error_message ? `Waiting (${entry.error_message})` : 'Queued locally'}
                          </span>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <Link to={`/offline-receipts/${entry.uuid}`} target="_blank" style={{ marginRight: 8 }}>
                          Receipt
                        </Link>
                        {isFailed && (
                          <>
                            <button className="btn" style={{ marginRight: 6, padding: '6px 10px' }} onClick={() => handleRetry(entry)}>
                              Retry
                            </button>
                            <button className="btn btn-secondary" style={{ padding: '6px 10px' }} onClick={() => handleDiscard(entry)}>
                              Discard
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="field" style={{ maxWidth: 320, marginBottom: 0 }}>
          <label>Filter</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Due Installments</h3>
        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : due.length === 0 ? (
          <div className="empty-state">Nothing due. All caught up!</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Group / Ticket</th>
                  <th>Installment #</th>
                  <th>Due Date</th>
                  <th>Remaining</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {due.map((i) => (
                  <tr key={i.id}>
                    <td>{i.member_name} ({i.member_phone})</td>
                    <td>{i.group_name} #{i.ticket_number}</td>
                    <td>{i.installment_number}</td>
                    <td>{formatDate(i.due_date)}</td>
                    <td>{formatCurrency(i.due_amount - i.paid_amount)}</td>
                    <td><span className="badge">{i.status}</span></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn" onClick={() => setSelectedInstallment(i)} style={{ marginRight: 8 }}>
                        Collect
                      </button>
                      <button className="btn btn-secondary" onClick={() => setReminderInstallment(i)}>
                        Remind
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>Recent Collections</h3>
        {payments.length === 0 ? (
          <div className="empty-state">No collections recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Receipt #</th>
                  <th>Member</th>
                  <th>Group / Ticket</th>
                  <th>Amount</th>
                  <th>Mode</th>
                  <th>Date</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td>{p.receipt_number}</td>
                    <td>{p.member_name}</td>
                    <td>{p.group_name ? `${p.group_name} #${p.ticket_number}` : '-'}</td>
                    <td>{formatCurrency(p.amount)}</td>
                    <td>{p.payment_mode}</td>
                    <td>{formatDate(p.payment_date)}</td>
                    <td><Link to={`/payments/${p.id}/receipt`} target="_blank">Receipt</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedInstallment && (
        <PaymentModal
          installment={selectedInstallment}
          onClose={() => setSelectedInstallment(null)}
          onSaved={handleSaved}
        />
      )}

      {reminderInstallment && (
        <WhatsAppModal
          templateKey={reminderInstallment.status === 'partial' ? 'partial_payment_reminder' : reminderInstallment.status === 'overdue' ? 'overdue_reminder' : 'due_reminder'}
          context={{ installment_id: reminderInstallment.id }}
          memberId={reminderInstallment.member_id}
          groupTicketId={reminderInstallment.group_ticket_id}
          onClose={() => setReminderInstallment(null)}
        />
      )}
    </div>
  );
}
