import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import MemberFormModal from './MemberFormModal';
import { api, ApiError } from '../services/api';
import {
  applyOutboxToGroupTickets,
  applyOutboxToMemberOptions,
  getActiveOutboxEntries,
} from '../offline/overlay';
import { applyTicketMutationsToList } from '../offline/moduleOverlays';
import { isOfflineId, queueTicketAllocationBulk } from '../offline/sync';

export default function GroupMemberAssignModal({ group, onClose, onSaved }) {
  const [members, setMembers] = useState([]);
  const [takenNumbers, setTakenNumbers] = useState(new Set());
  const [existingByMember, setExistingByMember] = useState({});
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]); // [{ key, member, ticket_number }]
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showNewMember, setShowNewMember] = useState(false);

  const totalTickets = Number(group?.ticket_count || 0);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [memberOpts, allTickets, activeOutbox] = await Promise.all([
        api.get('/members/options'),
        isOfflineId(group.id) ? Promise.resolve([]) : api.get(`/groups/${group.id}/tickets/all`),
        getActiveOutboxEntries(),
      ]);
      const mergedMembers = applyOutboxToMemberOptions(Array.isArray(memberOpts) ? memberOpts : [], activeOutbox);
      setMembers(mergedMembers);
      const baseList = Array.isArray(allTickets) ? allTickets : (allTickets?.items || []);
      const mutated = applyTicketMutationsToList(baseList, { page: 1, limit: 1000, total_records: baseList.length }, group.id, activeOutbox);
      const overlaidTickets = applyOutboxToGroupTickets(mutated.items, mutated.pagination, group.id, activeOutbox, mergedMembers);
      const ticketList = overlaidTickets.items || [];
      const taken = new Set(ticketList.map((t) => Number(t.ticket_number)));
      const byMember = {};
      for (const t of ticketList) {
        const mid = String(t.member_id);
        if (!byMember[mid]) byMember[mid] = [];
        byMember[mid].push(Number(t.ticket_number));
      }
      setTakenNumbers(taken);
      setExistingByMember(byMember);
    } catch (err) {
      setError(err.message || 'Failed to load members and tickets');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [group.id]);

  const availableNumbers = useMemo(() => {
    const usedInDraft = new Set(selected.map((s) => Number(s.ticket_number)));
    const nums = [];
    for (let n = 1; n <= totalTickets; n++) {
      if (!takenNumbers.has(n) && !usedInDraft.has(n)) {
        nums.push(n);
      }
    }
    return nums;
  }, [totalTickets, takenNumbers, selected]);

  const remainingAfterSelection = Math.max(0, totalTickets - takenNumbers.size - selected.length);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.phone || '').toLowerCase().includes(q) ||
        (m.member_code || '').toLowerCase().includes(q)
    );
  }, [members, search]);

  function addMember(member) {
    setError('');
    if (availableNumbers.length === 0) {
      setError('All tickets in this group are already assigned.');
      return;
    }
    const nextTicket = availableNumbers[0];
    setSelected((prev) => [
      ...prev,
      {
        key: `${member.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        member,
        ticket_number: nextTicket,
      },
    ]);
  }

  function removeSelected(key) {
    setSelected((prev) => prev.filter((item) => item.key !== key));
  }

  function updateTicketNumber(key, nextNum) {
    const num = Number(nextNum);
    setSelected((prev) =>
      prev.map((item) => (item.key === key ? { ...item, ticket_number: num } : item))
    );
  }

  async function handleAssign(e) {
    e.preventDefault();
    if (selected.length === 0) {
      setError('Please select at least one member to assign.');
      return;
    }
    setError('');
    setSubmitting(true);
    const assignments = selected.map((s) => ({
      member_id: s.member.id,
      ticket_number: Number(s.ticket_number),
    }));
    const bulkMeta = {
      group_id: isOfflineId(group.id) ? group.id : Number(group.id),
      group_name: group?.name || '',
      group_code: group?.group_code || '',
      chit_value: group?.chit_value || 0,
      monthly_installment: group?.monthly_installment || 0,
      duration_months: group?.duration_months || 0,
      start_date: group?.start_date || '',
    };
    const offlineOnly =
      isOfflineId(group.id) ||
      assignments.some((a) => isOfflineId(a.member_id)) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueTicketAllocationBulk(group.id, assignments, bulkMeta);
        onSaved(selected.length);
        return;
      }
      await api.post(`/groups/${group.id}/tickets/bulk`, { assignments });
      onSaved(selected.length);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueTicketAllocationBulk(group.id, assignments, bulkMeta);
        onSaved(selected.length);
        return;
      }
      setError(err.message || 'Failed to assign members');
    } finally {
      setSubmitting(false);
    }
  }

  function handleMemberCreated(newMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => m.id === newMember.id);
      return exists ? prev : [newMember, ...prev];
    });
    addMember(newMember);
  }

  function handleSelectExistingFromDuplicate(existingMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => m.id === existingMember.id);
      return exists ? prev : [existingMember, ...prev];
    });
    addMember(existingMember);
  }

  return (
    <>
      <Modal
        title={`Assign Members — ${group.name} (${group.group_code})`}
        onClose={onClose}
        width={860}
      >
        <form className="modal-form compact-form" onSubmit={handleAssign}>
          <div className="form-fields">
            {error && <div className="banner-error">{error}</div>}

            <div className="assign-progress-bar">
              <div className="assign-stat">
                <span className="assign-stat-label">Total Tickets</span>
                <strong>{totalTickets}</strong>
              </div>
              <div className="assign-stat">
                <span className="assign-stat-label">Already Assigned</span>
                <strong>{takenNumbers.size}</strong>
              </div>
              <div className="assign-stat">
                <span className="assign-stat-label">Selected Now</span>
                <strong>{selected.length}</strong>
              </div>
              <div className="assign-stat">
                <span className="assign-stat-label">Remaining</span>
                <strong style={{ color: remainingAfterSelection === 0 ? 'var(--color-muted)' : 'var(--color-primary)' }}>
                  {remainingAfterSelection}
                </strong>
              </div>
            </div>

            <div className="assign-grid">
              <div className="assign-panel">
                <div className="assign-panel-header">
                  <h4>Existing Members</h4>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowNewMember(true)}
                    disabled={remainingAfterSelection === 0}
                  >
                    + Create New Member
                  </button>
                </div>

                <div className="field" style={{ marginBottom: 8 }}>
                  <input
                    placeholder="Search by name, mobile number or code..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                <div className="assign-member-list">
                  {loading ? (
                    <div className="empty-state" style={{ padding: 16 }}>Loading members...</div>
                  ) : filteredMembers.length === 0 ? (
                    <div className="empty-state" style={{ padding: 16 }}>
                      No matching members found. Use "+ Create New Member" above.
                    </div>
                  ) : (
                    filteredMembers.map((m) => {
                      const existingTickets = existingByMember[String(m.id)] || [];
                      return (
                        <div key={m.id} className="assign-member-row">
                          <div className="assign-member-info">
                            <div className="assign-member-name">
                              {m.name} <span className="assign-member-code">({m.member_code})</span>
                              {existingTickets.length > 0 && (
                                <span className="badge" style={{ marginLeft: 6, fontSize: 10 }}>
                                  In group (#{existingTickets.join(', #')})
                                </span>
                              )}
                            </div>
                            <div className="assign-member-phone">
                              {m.phone}
                              {m.address ? ` · ${m.address}` : m.email ? ` · ${m.email}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => addMember(m)}
                            disabled={remainingAfterSelection === 0}
                          >
                            + Select
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="assign-panel">
                <div className="assign-panel-header">
                  <h4>Selected for Assignment ({selected.length})</h4>
                </div>

                <div className="assign-selected-list">
                  {selected.length === 0 ? (
                    <div className="empty-state" style={{ padding: 20 }}>
                      Select existing members or create a new member to assign tickets.
                    </div>
                  ) : (
                    selected.map((item) => {
                      const options = [
                        item.ticket_number,
                        ...availableNumbers,
                      ].sort((a, b) => a - b);

                      return (
                        <div key={item.key} className="assign-selected-row">
                          <div className="assign-member-info">
                            <div className="assign-member-name">
                              {item.member.name}{' '}
                              <span className="assign-member-code">({item.member.member_code})</span>
                            </div>
                            <div className="assign-member-phone">{item.member.phone}</div>
                          </div>
                          <div className="assign-ticket-controls">
                            <label className="assign-ticket-label">Ticket #</label>
                            <select
                              value={item.ticket_number}
                              onChange={(e) => updateTicketNumber(item.key, e.target.value)}
                              style={{ width: 82 }}
                            >
                              {options.map((n) => (
                                <option key={n} value={n}>
                                  #{n}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => removeSelected(item.key)}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn" disabled={submitting || selected.length === 0}>
              {submitting ? 'Assigning...' : `Confirm & Assign (${selected.length})`}
            </button>
          </div>
        </form>
      </Modal>

      {showNewMember && (
        <MemberFormModal
          onClose={() => setShowNewMember(false)}
          onSaved={handleMemberCreated}
          onSelectExisting={handleSelectExistingFromDuplicate}
        />
      )}
    </>
  );
}
