import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import MemberFormModal from './MemberFormModal';
import { api, ApiError } from '../services/api';
import { filterMemberOptions } from '../utils/groupMembers';
import { applyOutboxToGroupTickets, applyOutboxToMemberOptions, getActiveOutboxEntries } from '../offline/overlay';
import { applyTicketMutationsToList } from '../offline/moduleOverlays';
import { isOfflineId, queueTicketAllocation, queueTicketDelete, queueTicketReplace } from '../offline/sync';

export default function ManageGroupMembersModal({ group, onClose, onChanged }) {
  const [tickets, setTickets] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Add member search & ticket selection
  const [addSearch, setAddSearch] = useState('');
  const [selectedTicketNum, setSelectedTicketNum] = useState('');
  const [showNewMember, setShowNewMember] = useState(false);
  const addSearchRef = useRef(null);

  // Filter current group tickets
  const [listFilter, setListFilter] = useState('');

  // Inline replace state: { ticket, search, selectedMember }
  const [replaceState, setReplaceState] = useState(null);

  // Inline remove confirmation: ticketId
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);

  const totalTickets = Number(group?.ticket_count || 0);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const activeOutbox = await getActiveOutboxEntries();
      const [allTickets, memberOpts] = await Promise.all([
        isOfflineId(group.id) ? Promise.resolve([]) : api.get(`/groups/${group.id}/tickets/all`),
        api.get('/members/options'),
      ]);
      const mergedMembers = applyOutboxToMemberOptions(Array.isArray(memberOpts) ? memberOpts : [], activeOutbox);
      const baseList = Array.isArray(allTickets) ? allTickets : (allTickets?.items || []);
      const mutated = applyTicketMutationsToList(baseList, { page: 1, limit: 1000, total_records: baseList.length }, group.id, activeOutbox);
      const overlaid = applyOutboxToGroupTickets(mutated.items, mutated.pagination, group.id, activeOutbox, mergedMembers);
      setTickets(overlaid.items || []);
      setMembers(mergedMembers);
    } catch (err) {
      setError(err.message || 'Failed to load group members');
    } finally {
      setLoading(false);
    }
  }, [group.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!addSearch) return;
    function handleOutside(e) {
      if (addSearchRef.current && !addSearchRef.current.contains(e.target)) {
        setAddSearch('');
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [addSearch]);

  const takenNumbers = useMemo(
    () => new Set(tickets.map((t) => Number(t.ticket_number))),
    [tickets]
  );

  const availableNumbers = useMemo(() => {
    const nums = [];
    for (let n = 1; n <= totalTickets; n++) {
      if (!takenNumbers.has(n)) nums.push(n);
    }
    return nums;
  }, [totalTickets, takenNumbers]);

  const effectiveTicketNum = useMemo(() => {
    const chosen = Number(selectedTicketNum);
    if (chosen && availableNumbers.includes(chosen)) return chosen;
    return availableNumbers[0] ?? '';
  }, [selectedTicketNum, availableNumbers]);

  const totalMembersCount = useMemo(() => {
    const ids = new Set(tickets.map((t) => Number(t.member_id)));
    return ids.size;
  }, [tickets]);

  const ticketCountByMember = useMemo(() => {
    const map = new Map();
    for (const t of tickets) {
      const mid = Number(t.member_id);
      map.set(mid, (map.get(mid) || 0) + 1);
    }
    return map;
  }, [tickets]);

  const addCandidates = useMemo(
    () => filterMemberOptions(members, addSearch),
    [members, addSearch]
  );

  const replaceCandidates = useMemo(() => {
    if (!replaceState) return [];
    const currentId = Number(replaceState.ticket.member_id);
    const list = filterMemberOptions(members, replaceState.search);
    return list.filter((m) => Number(m.id) !== currentId);
  }, [members, replaceState]);

  const filteredTickets = useMemo(() => {
    const q = listFilter.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter(
      (t) =>
        String(t.ticket_number).includes(q) ||
        (t.member_name || '').toLowerCase().includes(q) ||
        (t.member_code || '').toLowerCase().includes(q) ||
        (t.member_phone || '').toLowerCase().includes(q)
    );
  }, [tickets, listFilter]);

  async function notifyParentAndReload(message) {
    setNotice(message);
    await loadData();
    if (onChanged) {
      await onChanged();
    }
  }

  async function handleAssignMember(member) {
    if (!effectiveTicketNum) {
      setError('All tickets in this group are already allocated.');
      return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    const payload = {
      member_id: isOfflineId(member.id) ? member.id : Number(member.id),
      ticket_number: Number(effectiveTicketNum),
    };
    const offlineOnly = isOfflineId(group.id) || isOfflineId(member.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueTicketAllocation(group.id, payload, {
          group_id: group.id,
          group_name: group?.name || '',
          group_code: group?.group_code || '',
          chit_value: group?.chit_value || 0,
          monthly_installment: group?.monthly_installment || 0,
          duration_months: group?.duration_months || 0,
          start_date: group?.start_date || '',
          member_name: member.name,
          member_phone: member.phone || '',
          ticket_number: payload.ticket_number,
        });
        setAddSearch('');
        setSelectedTicketNum('');
        await notifyParentAndReload(`Assigned Ticket #${effectiveTicketNum} to ${member.name} (queued for sync).`);
        return;
      }
      await api.post(`/groups/${group.id}/tickets`, payload);
      setAddSearch('');
      setSelectedTicketNum('');
      await notifyParentAndReload(`Assigned Ticket #${effectiveTicketNum} to ${member.name}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueTicketAllocation(group.id, payload, {
          group_id: group.id,
          group_name: group?.name || '',
          group_code: group?.group_code || '',
          chit_value: group?.chit_value || 0,
          monthly_installment: group?.monthly_installment || 0,
          duration_months: group?.duration_months || 0,
          start_date: group?.start_date || '',
          member_name: member.name,
          member_phone: member.phone || '',
          ticket_number: payload.ticket_number,
        });
        setAddSearch('');
        setSelectedTicketNum('');
        await notifyParentAndReload(`Assigned Ticket #${effectiveTicketNum} to ${member.name} (queued for sync).`);
        return;
      }
      setError(err.message || 'Failed to assign member');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReplace() {
    if (!replaceState?.selectedMember) return;
    const { ticket, selectedMember } = replaceState;
    setError('');
    setNotice('');
    setBusy(true);
    const offlineOnly =
      isOfflineId(group.id) ||
      isOfflineId(ticket.id) ||
      isOfflineId(selectedMember.id) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueTicketReplace(group.id, ticket, selectedMember);
        setReplaceState(null);
        await notifyParentAndReload(
          `Ticket #${ticket.ticket_number} reassigned to ${selectedMember.name} (queued for sync).`
        );
        return;
      }
      await api.post(`/groups/${group.id}/tickets/${ticket.id}/replace`, {
        member_id: Number(selectedMember.id),
      });
      setReplaceState(null);
      await notifyParentAndReload(
        `Ticket #${ticket.ticket_number} reassigned to ${selectedMember.name}. Previous member history preserved.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueTicketReplace(group.id, ticket, selectedMember);
        setReplaceState(null);
        await notifyParentAndReload(
          `Ticket #${ticket.ticket_number} reassigned to ${selectedMember.name} (queued for sync).`
        );
        return;
      }
      setError(err.message || 'Failed to replace member');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveTicket(ticket) {
    setError('');
    setNotice('');
    setBusy(true);
    const offlineOnly = isOfflineId(group.id) || isOfflineId(ticket.id) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueTicketDelete(group.id, ticket);
        setConfirmRemoveId(null);
        await notifyParentAndReload(
          `Removed Ticket #${ticket.ticket_number} (${ticket.member_name}) (queued for sync).`
        );
        return;
      }
      await api.delete(`/groups/${group.id}/tickets/${ticket.id}`);
      setConfirmRemoveId(null);
      await notifyParentAndReload(
        `Removed Ticket #${ticket.ticket_number} (${ticket.member_name}).`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueTicketDelete(group.id, ticket);
        setConfirmRemoveId(null);
        await notifyParentAndReload(
          `Removed Ticket #${ticket.ticket_number} (${ticket.member_name}) (queued for sync).`
        );
        return;
      }
      setError(err.message || 'Failed to remove ticket');
    } finally {
      setBusy(false);
    }
  }

  function handleMemberCreated(newMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => Number(m.id) === Number(newMember.id));
      return exists ? prev : [newMember, ...prev];
    });
    if (availableNumbers.length > 0) {
      handleAssignMember(newMember);
    }
  }

  function handleSelectExistingFromDuplicate(existingMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => Number(m.id) === Number(existingMember.id));
      return exists ? prev : [existingMember, ...prev];
    });
    if (availableNumbers.length > 0) {
      handleAssignMember(existingMember);
    }
  }

  return (
    <>
      <Modal
        title={`Manage Members — ${group.name} (${group.group_code})`}
        onClose={busy ? () => {} : onClose}
        width={680}
        className="modal-manage-members"
      >
        <div className="modal-form compact-form">
          <div className="form-fields manage-members-body">
            {error && <div className="banner-error">{error}</div>}
            {notice && <div className="banner-success">{notice}</div>}

            <div className="ticket-summary-bar" aria-label="Group Member Summary">
              <div className="ticket-summary-item">
                <span className="ticket-summary-label">Total Members</span>
                <strong className="ticket-summary-value">{totalMembersCount}</strong>
              </div>
              <div className="ticket-summary-item">
                <span className="ticket-summary-label">Allocated Tickets</span>
                <strong className="ticket-summary-value text-primary">
                  {tickets.length} / {totalTickets}
                </strong>
              </div>
              <div className="ticket-summary-item">
                <span className="ticket-summary-label">Available</span>
                <strong
                  className={`ticket-summary-value ${
                    availableNumbers.length === 0 ? 'text-muted' : ''
                  }`}
                >
                  {availableNumbers.length}
                </strong>
              </div>
            </div>

            {/* Add / Assign Member Row */}
            <div className="manage-add-row" ref={addSearchRef}>
              <div className="member-search-input-wrap">
                <input
                  type="text"
                  aria-label="Search members to add"
                  placeholder={
                    availableNumbers.length === 0
                      ? 'All tickets are allocated'
                      : 'Search member by name, phone or code to assign...'
                  }
                  value={addSearch}
                  onChange={(e) => setAddSearch(e.target.value)}
                  disabled={busy || availableNumbers.length === 0}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setAddSearch('');
                    }
                  }}
                />
                {addSearch.trim().length > 0 && availableNumbers.length > 0 && (
                  <div className="member-search-dropdown" role="listbox">
                    {addCandidates.length === 0 ? (
                      <div className="member-search-empty">
                        No matching members found. Use &ldquo;+ Create Member&rdquo;.
                      </div>
                    ) : (
                      addCandidates.slice(0, 8).map((m) => {
                        const held = ticketCountByMember.get(Number(m.id)) || 0;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            className="member-search-option"
                            disabled={busy}
                            onClick={() => handleAssignMember(m)}
                          >
                            <div className="member-search-option-info">
                              <span className="member-search-option-name">
                                {m.name}{' '}
                                <span className="assign-member-code">({m.member_code})</span>
                              </span>
                              <span className="member-search-option-meta">{m.phone}</span>
                            </div>
                            <span className="member-search-option-action">
                              {held > 0 ? `+ Assign (${held} held)` : `+ Ticket #${effectiveTicketNum}`}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {availableNumbers.length > 0 && (
                <select
                  aria-label="Ticket number to assign"
                  className="manage-ticket-select"
                  value={effectiveTicketNum}
                  onChange={(e) => setSelectedTicketNum(e.target.value)}
                  disabled={busy}
                >
                  {availableNumbers.map((n) => (
                    <option key={n} value={n}>
                      Ticket #{n}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                className="btn btn-sm member-create-btn"
                onClick={() => setShowNewMember(true)}
                disabled={busy}
              >
                + Create Member
              </button>
            </div>

            {/* Inline Replace Panel */}
            {replaceState && (
              <div className="manage-replace-panel">
                <div className="manage-replace-header">
                  <span>
                    Replace member on <strong>Ticket #{replaceState.ticket.ticket_number}</strong>{' '}
                    (currently <strong>{replaceState.ticket.member_name}</strong>)
                  </span>
                  <button
                    type="button"
                    className="btn btn-xs btn-secondary"
                    onClick={() => setReplaceState(null)}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                </div>
                <div className="manage-replace-note">
                  Previous member&apos;s payments and ledger history remain preserved. Winner status is never transferred.
                </div>
                <div className="manage-replace-controls">
                  <div className="member-search-input-wrap">
                    <input
                      type="text"
                      aria-label="Search replacement member"
                      placeholder="Search replacement member by name, phone or code..."
                      value={replaceState.search}
                      onChange={(e) =>
                        setReplaceState((prev) => ({
                          ...prev,
                          search: e.target.value,
                          selectedMember: null,
                        }))
                      }
                      disabled={busy}
                      autoFocus
                    />
                    {replaceState.search.trim().length > 0 && !replaceState.selectedMember && (
                      <div className="member-search-dropdown" role="listbox">
                        {replaceCandidates.length === 0 ? (
                          <div className="member-search-empty">No matching active members found.</div>
                        ) : (
                          replaceCandidates.slice(0, 6).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              className="member-search-option"
                              onClick={() =>
                                setReplaceState((prev) => ({
                                  ...prev,
                                  search: `${m.name} (${m.member_code})`,
                                  selectedMember: m,
                                }))
                              }
                            >
                              <div className="member-search-option-info">
                                <span className="member-search-option-name">
                                  {m.name}{' '}
                                  <span className="assign-member-code">({m.member_code})</span>
                                </span>
                                <span className="member-search-option-meta">{m.phone}</span>
                              </div>
                              <span className="member-search-option-action">Select</span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy || !replaceState.selectedMember}
                    onClick={handleConfirmReplace}
                  >
                    {busy ? 'Replacing...' : 'Confirm Replace'}
                  </button>
                </div>
              </div>
            )}

            {/* Current Tickets Filter & List */}
            <div className="manage-list-header">
              <span>Assigned Tickets ({filteredTickets.length})</span>
              <input
                type="text"
                className="manage-list-filter"
                aria-label="Filter assigned tickets"
                placeholder="Filter list by ticket # or member..."
                value={listFilter}
                onChange={(e) => setListFilter(e.target.value)}
              />
            </div>

            {loading ? (
              <div className="selected-members-empty">Loading assigned tickets...</div>
            ) : filteredTickets.length === 0 ? (
              <div className="selected-members-empty">
                {tickets.length === 0
                  ? 'No tickets assigned yet. Search a member above to assign.'
                  : 'No assigned tickets match your filter.'}
              </div>
            ) : (
              <div className="manage-ticket-list">
                {filteredTickets.map((t) => {
                  const isConfirmingRemove = confirmRemoveId === t.id;
                  const canReplace = t.can_replace ?? (t.status === 'active' && !t.won_auction_id);
                  const canDelete = Boolean(t.can_delete);
                  return (
                    <div key={t.id} className="manage-ticket-row">
                      <div className="manage-ticket-left">
                        <span className="manage-ticket-num">#{t.ticket_number}</span>
                        <div className="manage-ticket-member">
                          <div className="selected-member-name">
                            {t.member_name}{' '}
                            <span className="assign-member-code">({t.member_code})</span>
                            {t.status !== 'active' && (
                              <span className={`badge badge-${t.status} manage-status-badge`}>
                                {t.status}
                              </span>
                            )}
                          </div>
                          <div className="selected-member-phone">{t.member_phone}</div>
                        </div>
                      </div>

                      <div className="manage-ticket-actions">
                        {isConfirmingRemove ? (
                          <div className="manage-inline-confirm">
                            <span>Remove?</span>
                            <button
                              type="button"
                              className="btn btn-xs btn-danger"
                              disabled={busy}
                              onClick={() => handleRemoveTicket(t)}
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs btn-secondary"
                              disabled={busy}
                              onClick={() => setConfirmRemoveId(null)}
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-xs btn-secondary"
                              disabled={busy || !canReplace}
                              title={
                                canReplace
                                  ? 'Replace member on this ticket'
                                  : 'Won or completed tickets cannot transfer winner status'
                              }
                              onClick={() => {
                                setConfirmRemoveId(null);
                                setReplaceState({
                                  ticket: t,
                                  search: '',
                                  selectedMember: null,
                                });
                              }}
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs btn-danger"
                              disabled={busy || !canDelete}
                              title={
                                canDelete
                                  ? 'Remove unutilized ticket'
                                  : 'Cannot remove: ticket has payments, bids, dividends, or win'
                              }
                              onClick={() => {
                                setReplaceState(null);
                                setConfirmRemoveId(t.id);
                              }}
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="form-actions">
            <button
              type="button"
              className="btn"
              onClick={onClose}
              disabled={busy}
            >
              Done
            </button>
          </div>
        </div>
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
