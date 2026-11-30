import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import DisburseModal from '../components/DisburseModal';
import WhatsAppModal from '../components/WhatsAppModal';

const STATUS_LABEL = {
  pending_approval: 'Pending Owner Approval',
  approved_pending_disbursement: 'Approved — Awaiting Disbursement',
  disbursed: 'Disbursed',
};

export default function PrizePayments() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [disburseRow, setDisburseRow] = useState(null);
  const [notifyRow, setNotifyRow] = useState(null);

  function load() {
    api.get('/prize-payments').then(setRows).catch((err) => setError(err.message));
  }

  useEffect(load, []);

  async function handleApprove(row) {
    setActionError('');
    setBusyId(row.id);
    try {
      await api.post(`/prize-payments/${row.id}/approve`);
      load();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <h2>Prize Payments</h2>
      </div>

      {error && <div className="banner-error">{error}</div>}
      {actionError && <div className="banner-error">{actionError}</div>}

      <div className="card">
        {rows.length === 0 ? (
          <div className="empty-state">No auction winners awaiting prize payment yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Group / Ticket</th>
                <th>Winner</th>
                <th>Prize Amount</th>
                <th>Status</th>
                <th>Receipt</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.group_name} ({r.group_code}) #{r.winning_ticket_number}</td>
                  <td>{r.winning_member_name} ({r.winning_member_phone})</td>
                  <td>{formatCurrency(r.prize_amount)}</td>
                  <td><span className="badge">{STATUS_LABEL[r.workflow_status]}</span></td>
                  <td>{r.receipt_number || '-'}</td>
                  <td>
                    {r.workflow_status === 'pending_approval' && (
                      user.role === 'owner' ? (
                        <button className="btn" disabled={busyId === r.id} onClick={() => handleApprove(r)}>
                          Approve
                        </button>
                      ) : (
                        <span style={{ color: 'var(--color-muted)', fontSize: 13 }}>Needs owner</span>
                      )
                    )}
                    {r.workflow_status === 'approved_pending_disbursement' && (
                      <button className="btn" onClick={() => setDisburseRow(r)}>
                        Disburse
                      </button>
                    )}
                    {r.workflow_status === 'disbursed' && (
                      <>
                        <span style={{ marginRight: 8 }}>{formatDate(r.payment_date)} · {r.payment_mode}</span>
                        <button className="btn btn-secondary" onClick={() => setNotifyRow(r)}>Notify</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {disburseRow && (
        <DisburseModal
          row={disburseRow}
          onClose={() => setDisburseRow(null)}
          onSaved={() => { setDisburseRow(null); load(); }}
        />
      )}

      {notifyRow && (
        <WhatsAppModal
          templateKey="prize_notification"
          context={{ auction_id: notifyRow.id }}
          memberId={notifyRow.winning_member_id}
          groupTicketId={notifyRow.winning_ticket_id}
          onClose={() => setNotifyRow(null)}
        />
      )}
    </div>
  );
}
