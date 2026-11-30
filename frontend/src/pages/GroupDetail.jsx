import { Fragment, useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';

export default function GroupDetail() {
  const { id } = useParams();
  const [group, setGroup] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [installments, setInstallments] = useState([]);
  const [members, setMembers] = useState([]);
  const [error, setError] = useState('');
  const [allocateForm, setAllocateForm] = useState({ member_id: '', ticket_number: '' });
  const [allocating, setAllocating] = useState(false);
  const [allocateError, setAllocateError] = useState('');
  const [expandedTicket, setExpandedTicket] = useState(null);

  const load = useCallback(() => {
    Promise.all([
      api.get(`/groups/${id}`),
      api.get(`/groups/${id}/tickets`),
      api.get(`/groups/${id}/installments`),
      api.get('/members?per_page=200'),
    ])
      .then(([g, t, inst, m]) => {
        setGroup(g);
        setTickets(t);
        setInstallments(inst);
        setMembers(m.items);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  useEffect(load, [load]);

  async function handleAllocate(e) {
    e.preventDefault();
    setAllocateError('');
    setAllocating(true);
    try {
      await api.post(`/groups/${id}/tickets`, allocateForm);
      setAllocateForm({ member_id: '', ticket_number: '' });
      load();
    } catch (err) {
      setAllocateError(err.message);
    } finally {
      setAllocating(false);
    }
  }

  if (error) return <div className="banner-error">{error}</div>;
  if (!group) return <div className="empty-state">Loading...</div>;

  const remainingSlots = group.ticket_count - tickets.length;

  return (
    <div>
      <div className="page-header">
        <h2>{group.name} <span className="badge">{group.group_code}</span></h2>
        <Link to="/groups" className="btn btn-secondary">Back to Groups</Link>
      </div>

      <div className="stat-grid">
        <Stat label="Chit Value" value={formatCurrency(group.chit_value)} />
        <Stat label="Monthly Installment" value={formatCurrency(group.monthly_installment)} />
        <Stat label="Duration" value={`${group.duration_months} months`} />
        <Stat label="Tickets Allocated" value={`${tickets.length} / ${group.ticket_count}`} />
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Tickets</h3>
          {tickets.length === 0 ? (
            <div className="empty-state">No tickets allocated yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Member</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <Fragment key={t.id}>
                    <tr>
                      <td>{t.ticket_number}</td>
                      <td>{t.member_name} ({t.member_code})</td>
                      <td><span className="badge">{t.status}</span></td>
                      <td>
                        <a href="#" onClick={(e) => { e.preventDefault(); setExpandedTicket(expandedTicket === t.id ? null : t.id); }}>
                          {expandedTicket === t.id ? 'Hide' : 'Installments'}
                        </a>
                      </td>
                    </tr>
                    {expandedTicket === t.id && (
                      <tr>
                        <td colSpan={4}>
                          <InstallmentMiniTable rows={installments.filter((i) => i.group_ticket_id === t.id)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3>Allocate Ticket</h3>
          {remainingSlots <= 0 ? (
            <div className="empty-state">All {group.ticket_count} tickets are allocated.</div>
          ) : (
            <form onSubmit={handleAllocate}>
              {allocateError && <div className="banner-error">{allocateError}</div>}
              <div className="field">
                <label>Member *</label>
                <select
                  value={allocateForm.member_id}
                  onChange={(e) => setAllocateForm((f) => ({ ...f, member_id: e.target.value }))}
                  required
                >
                  <option value="">Select member...</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>{m.name} ({m.member_code})</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Ticket Number (optional — auto-assigns next available)</label>
                <input
                  type="number"
                  min={1}
                  max={group.ticket_count}
                  value={allocateForm.ticket_number}
                  onChange={(e) => setAllocateForm((f) => ({ ...f, ticket_number: e.target.value }))}
                />
              </div>
              <button className="btn btn-block" type="submit" disabled={allocating}>
                {allocating ? 'Allocating...' : 'Allocate Ticket'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

function InstallmentMiniTable({ rows }) {
  if (rows.length === 0) return <div className="empty-state">No schedule found.</div>;
  return (
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Due Date</th>
          <th>Due</th>
          <th>Paid</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.id}>
            <td>{i.installment_number}</td>
            <td>{formatDate(i.due_date)}</td>
            <td>{formatCurrency(i.due_amount)}</td>
            <td>{formatCurrency(i.paid_amount)}</td>
            <td><span className="badge">{i.status}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Stat({ label, value }) {
  return (
    <div className="card stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
