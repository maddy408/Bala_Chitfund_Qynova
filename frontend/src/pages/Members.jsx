import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import MemberFormModal from '../components/MemberFormModal';

export default function Members() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalMember, setModalMember] = useState(undefined); // undefined = closed, null = new, object = edit

  const perPage = 20;

  const load = useCallback(() => {
    setLoading(true);
    api
      .get(`/members?search=${encodeURIComponent(search)}&page=${page}&per_page=${perPage}`)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [search, page]);

  useEffect(() => {
    load();
  }, [load]);

  function handleSaved() {
    setModalMember(undefined);
    load();
  }

  const totalPages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div>
      <div className="page-header">
        <h2>Members</h2>
        <button className="btn" onClick={() => setModalMember(null)}>
          + Add Member
        </button>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <input
          placeholder="Search by name, phone or member code..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {error && <div className="banner-error">{error}</div>}

      <div className="card">
        {loading ? (
          <div className="empty-state">Loading...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">No members found.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Phone</th>
                <th>Email</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((m) => (
                <tr key={m.id}>
                  <td>{m.member_code}</td>
                  <td>{m.name}</td>
                  <td>{m.phone}</td>
                  <td>{m.email || '-'}</td>
                  <td>
                    <Link to={`/members/${m.id}/ledger`} style={{ marginRight: 12 }}>
                      Ledger
                    </Link>
                    <a href="#" onClick={(e) => { e.preventDefault(); setModalMember(m); }}>
                      Edit
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {totalPages > 1 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'center' }}>
          <button className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span style={{ alignSelf: 'center' }}>
            Page {page} of {totalPages}
          </span>
          <button className="btn btn-secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}

      {modalMember !== undefined && (
        <MemberFormModal
          member={modalMember}
          onClose={() => setModalMember(undefined)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
