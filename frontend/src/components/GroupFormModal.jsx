import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import MemberFormModal from './MemberFormModal';
import { api } from '../services/api';
import {
  filterMemberOptions,
  getUnassignedTicketNumbers,
  reconcileSelectedTickets,
  validateGroupMemberAssignments,
} from '../utils/groupMembers';

const EMPTY = {
  name: '', chit_value: '', ticket_count: '', duration_months: '',
  monthly_installment: '', start_date: '', auction_day_of_month: '', notes: '',
};

export default function GroupFormModal({ group = null, onClose, onSaved }) {
  const isEdit = Boolean(group);
  const [form, setForm] = useState(
    group
      ? {
          name: group.name || '',
          chit_value: group.chit_value ?? '',
          ticket_count: group.ticket_count ?? '',
          duration_months: group.duration_months ?? '',
          monthly_installment: group.monthly_installment ?? '',
          start_date: group.start_date || '',
          auction_day_of_month: group.auction_day_of_month ?? '',
          notes: group.notes || '',
        }
      : EMPTY
  );
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Add Group Members state (New Chit Group only)
  const [members, setMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(!isEdit);
  const [memberSearch, setMemberSearch] = useState('');
  const [selected, setSelected] = useState([]); // [{ member, ticket_number }]
  const [showNewMember, setShowNewMember] = useState(false);

  useEffect(() => {
    if (isEdit) return;
    let active = true;
    setLoadingMembers(true);
    api
      .get('/members/options')
      .then((opts) => {
        if (active) setMembers(Array.isArray(opts) ? opts : []);
      })
      .catch((err) => {
        if (active) setBannerError(err.message || 'Failed to load members');
      })
      .finally(() => {
        if (active) setLoadingMembers(false);
      });
    return () => {
      active = false;
    };
  }, [isEdit]);

  const hasFinancialHistory =
    isEdit &&
    (Number(group?.completed_auctions_count || 0) > 0 ||
      Number(group?.active_payments_count || 0) > 0);
  const hasTickets = isEdit && Number(group?.allocated_tickets || 0) > 0;

  const totalTickets = Math.max(0, Number(form.ticket_count) || 0);

  const unassignedNumbers = useMemo(
    () => getUnassignedTicketNumbers(totalTickets, selected),
    [totalTickets, selected]
  );

  const assignedNumbers = useMemo(
    () =>
      selected
        .map((s) => Number(s.ticket_number))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalTickets)
        .sort((a, b) => a - b),
    [selected, totalTickets]
  );

  const selectedMemberIds = useMemo(
    () => new Set(selected.map((s) => Number(s.member.id))),
    [selected]
  );

  const filteredMembers = useMemo(
    () => filterMemberOptions(members, memberSearch),
    [members, memberSearch]
  );

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  // Convenience auto-fill: duration_months defaults to ticket_count (the common case).
  function handleTicketCount(v) {
    setForm((f) => ({
      ...f,
      ticket_count: v,
      duration_months: !isEdit && !f.duration_months ? v : f.duration_months,
    }));
    if (!isEdit) {
      setSelected((prev) => reconcileSelectedTickets(prev, v));
    }
  }

  function addMember(member) {
    setBannerError('');
    const memberId = Number(member?.id);
    if (!memberId) return;
    if (selectedMemberIds.has(memberId)) {
      setBannerError(`Member "${member.name}" is already selected.`);
      return;
    }
    if (totalTickets > 0 && selected.length >= totalTickets) {
      setBannerError(`All ${totalTickets} ticket(s) are already assigned.`);
      return;
    }
    const nextTicket = unassignedNumbers[0] ?? '';
    setSelected((prev) => [...prev, { member, ticket_number: nextTicket }]);
  }

  function removeSelected(memberId) {
    setBannerError('');
    setSelected((prev) => prev.filter((item) => Number(item.member.id) !== Number(memberId)));
  }

  function updateTicketNumber(memberId, nextNum) {
    const num = nextNum === '' ? '' : Number(nextNum);
    if (
      num !== '' &&
      selected.some((item) => Number(item.member.id) !== Number(memberId) && Number(item.ticket_number) === num)
    ) {
      setBannerError(`Ticket #${num} is already assigned to another member.`);
      return;
    }
    setBannerError('');
    setSelected((prev) =>
      prev.map((item) =>
        Number(item.member.id) === Number(memberId) ? { ...item, ticket_number: num } : item
      )
    );
  }

  function handleMemberCreated(newMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => Number(m.id) === Number(newMember.id));
      return exists ? prev : [newMember, ...prev];
    });
    addMember(newMember);
  }

  function handleSelectExistingFromDuplicate(existingMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => Number(m.id) === Number(existingMember.id));
      return exists ? prev : [existingMember, ...prev];
    });
    if (!selectedMemberIds.has(Number(existingMember.id))) {
      addMember(existingMember);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrors({});
    setBannerError('');

    if (!isEdit && selected.length > 0) {
      const assignmentError = validateGroupMemberAssignments(selected, totalTickets);
      if (assignmentError) {
        setBannerError(assignmentError);
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = isEdit
        ? form
        : {
            ...form,
            assignments: selected.map((s) => ({
              member_id: Number(s.member.id),
              ticket_number: Number(s.ticket_number),
            })),
          };
      const saved = isEdit
        ? await api.put(`/groups/${group.id}`, payload)
        : await api.post('/groups', payload);
      onSaved(saved);
    } catch (err) {
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save chit group');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Modal
        title={isEdit ? `Edit Chit Group — ${group.group_code}` : 'New Chit Group'}
        onClose={onClose}
        width={isEdit ? 640 : 880}
      >
        <form className="modal-form compact-form" onSubmit={handleSubmit}>
          <div className="form-fields">
            {bannerError && <div className="banner-error">{bannerError}</div>}

            <div className="form-grid form-grid-2-1">
              <Field label="Group Name *" value={form.name} onChange={(v) => set('name', v)} error={errors.name} />
              <Field label="Start Date *" type="date" value={form.start_date} onChange={(v) => set('start_date', v)} error={errors.start_date} disabled={hasFinancialHistory || hasTickets} />
            </div>

            <div className="form-grid form-grid-3">
              <Field label="Chit Value (₹) *" type="number" min="1" value={form.chit_value} onChange={(v) => set('chit_value', v)} error={errors.chit_value} disabled={hasFinancialHistory} />
              <Field label="Ticket Count *" type="number" min={isEdit ? Math.max(1, Number(group?.allocated_tickets || 0)) : 1} value={form.ticket_count} onChange={handleTicketCount} error={errors.ticket_count} disabled={hasFinancialHistory} />
              <Field label="Duration (months) *" type="number" min="1" value={form.duration_months} onChange={(v) => set('duration_months', v)} error={errors.duration_months} disabled={hasFinancialHistory || hasTickets} />
            </div>

            <div className="form-grid form-grid-2">
              <Field label="Monthly Installment (₹) *" type="number" min="1" value={form.monthly_installment} onChange={(v) => set('monthly_installment', v)} error={errors.monthly_installment} disabled={hasFinancialHistory || hasTickets} />
              <Field label="Auction Day of Month" type="number" min="1" max="31" value={form.auction_day_of_month} onChange={(v) => set('auction_day_of_month', v)} />
            </div>

            <Field label="Notes" value={form.notes} onChange={(v) => set('notes', v)} textarea />

            {!isEdit && (
              <>
                <h4 className="form-section-title">Add Group Members</h4>

                <div className="assign-progress-bar">
                  <div className="assign-stat">
                    <span className="assign-stat-label">Total Tickets</span>
                    <strong>{totalTickets}</strong>
                  </div>
                  <div className="assign-stat">
                    <span className="assign-stat-label">Assigned</span>
                    <strong>{assignedNumbers.length}</strong>
                  </div>
                  <div className="assign-stat">
                    <span className="assign-stat-label">Unassigned</span>
                    <strong style={{ color: unassignedNumbers.length === 0 ? 'var(--color-muted)' : 'var(--color-primary)' }}>
                      {unassignedNumbers.length}
                    </strong>
                  </div>
                  <div className="assign-stat">
                    <span className="assign-stat-label">Selected Members</span>
                    <strong>{selected.length}</strong>
                  </div>
                </div>

                {totalTickets > 0 && (
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--color-muted)',
                      marginBottom: 10,
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '6px 14px',
                    }}
                  >
                    <span>
                      <strong>Assigned Tickets:</strong>{' '}
                      {assignedNumbers.length > 0
                        ? assignedNumbers.map((n) => `#${n}`).join(', ')
                        : 'None'}
                    </span>
                    <span>
                      <strong>Unassigned Tickets:</strong>{' '}
                      {unassignedNumbers.length === 0
                        ? 'None (All assigned)'
                        : unassignedNumbers.length <= 15
                          ? unassignedNumbers.map((n) => `#${n}`).join(', ')
                          : `${unassignedNumbers.slice(0, 12).map((n) => `#${n}`).join(', ')} (+${unassignedNumbers.length - 12} more)`}
                    </span>
                  </div>
                )}

                <div className="assign-grid">
                  <div className="assign-panel">
                    <div className="assign-panel-header">
                      <h4>Select Existing Members</h4>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setShowNewMember(true)}
                      >
                        + Create Member
                      </button>
                    </div>

                    <div className="field" style={{ marginBottom: 8 }}>
                      <input
                        placeholder="Search by name, phone or member code..."
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                      />
                    </div>

                    <div className="assign-member-list">
                      {loadingMembers ? (
                        <div className="empty-state" style={{ padding: 16 }}>Loading members...</div>
                      ) : filteredMembers.length === 0 ? (
                        <div className="empty-state" style={{ padding: 16 }}>
                          No matching members found. Use "+ Create Member" above.
                        </div>
                      ) : (
                        filteredMembers.map((m) => {
                          const isSelected = selectedMemberIds.has(Number(m.id));
                          const atTicketLimit = totalTickets > 0 && selected.length >= totalTickets;
                          return (
                            <div key={m.id} className="assign-member-row">
                              <div className="assign-member-info">
                                <div className="assign-member-name">
                                  {m.name} <span className="assign-member-code">({m.member_code})</span>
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
                                disabled={isSelected || atTicketLimit}
                              >
                                {isSelected ? 'Selected' : '+ Select'}
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="assign-panel">
                    <div className="assign-panel-header">
                      <h4>Ticket Assignment ({selected.length})</h4>
                    </div>

                    <div className="assign-selected-list">
                      {selected.length === 0 ? (
                        <div className="empty-state" style={{ padding: 20 }}>
                          Select existing members or click "+ Create Member" to assign tickets. You can also add fewer members than tickets or assign later.
                        </div>
                      ) : (
                        selected.map((item) => {
                          const currentNum = Number(item.ticket_number);
                          const hasValidCurrent =
                            Number.isInteger(currentNum) && currentNum >= 1 && currentNum <= totalTickets;
                          const options = [
                            ...(hasValidCurrent ? [currentNum] : []),
                            ...unassignedNumbers,
                          ].sort((a, b) => a - b);

                          return (
                            <div key={item.member.id} className="assign-selected-row">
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
                                  aria-label={`Ticket number for ${item.member.name}`}
                                  value={hasValidCurrent ? currentNum : ''}
                                  onChange={(e) => updateTicketNumber(item.member.id, e.target.value)}
                                  style={{ width: 82 }}
                                  disabled={totalTickets < 1}
                                >
                                  {!hasValidCurrent && <option value="">Select</option>}
                                  {options.map((n) => (
                                    <option key={n} value={n}>
                                      #{n}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => removeSelected(item.member.id)}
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
              </>
            )}
          </div>

          <div className="form-actions">
            <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button className="btn" type="submit" disabled={submitting}>
              {submitting ? (isEdit ? 'Saving...' : 'Creating...') : (isEdit ? 'Save Changes' : 'Create Chit Group')}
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

function Field({ label, value, onChange, error, textarea, type = 'text', min, max, disabled = false }) {
  return (
    <div className="field">
      <label>{label}</label>
      {textarea ? (
        <textarea rows={1} value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
      ) : (
        <input type={type} min={min} max={max} value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
      )}
      {error && <div className="error">{error[0]}</div>}
    </div>
  );
}
