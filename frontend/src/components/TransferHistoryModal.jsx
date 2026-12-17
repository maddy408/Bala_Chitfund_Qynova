import { useEffect, useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { isOfflineId } from '../offline/sync';
import { getActiveOutboxEntries } from '../offline/overlay';
import { applyOutboxToTransferHistory } from '../offline/moduleOverlays';

export default function TransferHistoryModal({ group, ticket = null, onClose }) {
  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    const load = isOfflineId(group.id)
      ? Promise.resolve([])
      : api.get(`/groups/${group.id}/transfers${ticket ? `?ticket_id=${ticket.id}` : ''}`);

    Promise.all([load, getActiveOutboxEntries()])
      .then(([rows, outbox]) => {
        if (!active) return;
        const overlaid = applyOutboxToTransferHistory(rows, group.id, ticket?.id || null, outbox);
        setTransfers(overlaid);
      })
      .catch(async (err) => {
        if (!active) return;
        const outbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToTransferHistory([], group.id, ticket?.id || null, outbox);
        if (overlaid.length > 0) {
          setTransfers(overlaid);
        } else {
          setError(err.message || 'Failed to load transfer history');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [group.id, ticket?.id]);

  return (
    <Modal
      title={ticket ? `Transfer History · Ticket #${ticket.ticket_number}` : `Transfer History · ${group.name}`}
      onClose={onClose}
      width={840}
    >
      {error && <div className="banner-error">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading transfer history...</div>
      ) : transfers.length === 0 ? (
        <div className="empty-state">No member replacements or ticket transfers recorded yet.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Transfer Date</th>
                <th>Effective</th>
                <th>Ticket</th>
                <th>From → To</th>
                <th style={{ textAlign: 'right' }}>Paid Before</th>
                <th style={{ textAlign: 'right' }}>Past Unpaid</th>
                <th>Balance Rule</th>
                <th>Staff / Notes</th>
              </tr>
            </thead>
            <tbody>
              {transfers.map((tr) => (
                <tr key={tr.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div>{formatDate((tr.created_at || '').slice(0, 10))}</div>
                    {tr.is_offline && (
                      <span className="badge badge-warning" style={{ fontSize: 10.5 }}>
                        {tr.sync_status || 'Pending Sync'}
                      </span>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDate(tr.effective_date)}</td>
                  <td style={{ fontWeight: 600 }}>
                    #{tr.ticket_number}
                    {Number(tr.is_winner_ticket) === 1 && (
                      <div style={{ fontSize: 11, color: 'var(--color-muted)' }}>Winner Ticket</div>
                    )}
                  </td>
                  <td>
                    <div>
                      <span style={{ color: 'var(--color-muted)' }}>{tr.old_member_name}</span>
                      {' → '}
                      <strong>{tr.new_member_name}</strong>
                    </div>
                  </td>
                  <td style={{ textAlign: 'right' }}>{formatCurrency(tr.paid_amount_at_transfer)}</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrency(tr.outstanding_balance_amount)}</td>
                  <td>
                    {Number(tr.transfer_outstanding_balance) === 1 ? (
                      <span className="badge badge-warning">Transferred (Owner)</span>
                    ) : (
                      <span className="badge badge-neutral">Kept on Old Member</span>
                    )}
                  </td>
                  <td style={{ fontSize: 12.5 }}>
                    <div>{tr.transferred_by_name || tr.transferred_by_username || '-'}</div>
                    {tr.reason && <div style={{ color: 'var(--color-muted)' }}>{tr.reason}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="form-actions" style={{ marginTop: 16 }}>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
