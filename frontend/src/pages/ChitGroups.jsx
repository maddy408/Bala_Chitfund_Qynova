import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import GroupFormModal from '../components/GroupFormModal';

export default function ChitGroups() {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);

  function load() {
    setLoading(true);
    api.get('/groups').then(setGroups).catch((err) => setError(err.message)).finally(() => setLoading(false));
  }

  useEffect(load, []);

  return (
    <div>
      <div className="page-header">
        <h2>Chit Groups</h2>
        <button className="btn" onClick={() => setShowModal(true)}>
          + New Group
        </button>
      </div>

      {error && <div className="banner-error">{error}</div>}

      <div className="card">
        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : groups.length === 0 ? (
          <div className="empty-state">No chit groups yet. Create one to get started.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Chit Value</th>
                <th>Tickets</th>
                <th>Duration</th>
                <th>Start Date</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id}>
                  <td>{g.group_code}</td>
                  <td>{g.name}</td>
                  <td>{formatCurrency(g.chit_value)}</td>
                  <td>{g.allocated_tickets} / {g.ticket_count}</td>
                  <td>{g.duration_months} months</td>
                  <td>{formatDate(g.start_date)}</td>
                  <td><span className="badge">{g.status}</span></td>
                  <td><Link to={`/groups/${g.id}`}>Manage</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal && (
        <GroupFormModal
          onClose={() => setShowModal(false)}
          onSaved={() => { setShowModal(false); load(); }}
        />
      )}
    </div>
  );
}
