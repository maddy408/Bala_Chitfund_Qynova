import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import MemberFormModal from './MemberFormModal';
import MemberSearchInput from './MemberSearchInput';
import TicketReplaceModal from './TicketReplaceModal';
import TransferHistoryModal from './TransferHistoryModal';
import { getTicketReplaceEligibility } from '../utils/ticketReplace';
import { api, ApiError } from '../services/api';
import { applyOutboxToGroupTickets, applyOutboxToMemberOptions, getActiveOutboxEntries } from '../offline/overlay';
import { applyTicketMutationsToList } from '../offline/moduleOverlays';
import { isOfflineId, queueTicketAllocation, queueTicketDelete } from '../offline/sync';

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

  // Filter current group tickets
  const [listFilter, setListFilter] = useState('');

  // Replace modal target ticket
  const [replaceTicket, setReplaceTicket] = useState(null);
  const [showTransferHistory, setShowTransferHistory] = useState(false);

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
    const ids = new Set(tickets.map((t) => String(t.member_id)));
    return ids.size;
  }, [tickets]);

  const ticketCountByMember = useMemo(() => {
    const map = new Map();
    for (const t of tickets) {
      const mid = String(t.member_id);
      map.set(mid, (map.get(mid) || 0) + 1);
    }
    return map;
  }, [tickets]);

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
      const exists = prev.some((m) => String(m.id) === String(newMember.id));
      return exists ? prev : [newMember, ...prev];
    });
    if (availableNumbers.length > 0) {
      handleAssignMember(newMember);
    }
  }

  function handleSelectExistingFromDuplicate(existingMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => String(m.id) === String(existingMember.id));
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
            <div className="manage-add-row">
              <MemberSearchInput
                members={members}
                value={addSearch}
                onChange={setAddSearch}
                onSelect={handleAssignMember}
                loading={loading}
                disabled={busy || availableNumbers.length === 0}
                ariaLabel="Search members to add"
                placeholder={
                  availableNumbers.length === 0
                    ? 'All tickets are allocated'
                    : 'Search member by name, phone or code to assign...'
                }
                emptyText='No matching members found. Use "+ Create Member".'
                emptyAllText='No active members available. Use "+ Create Member".'
                isOptionDisabled={() => busy}
                renderAction={(m) => {
                  const held = ticketCountByMember.get(String(m.id)) || 0;
                  return held > 0 ? `+ Assign (${held} held)` : `+ Ticket #${effectiveTicketNum}`;
                }}
              />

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

            {replaceTicket && (
              <TicketReplaceModal
                group={group}
                ticket={replaceTicket}
                members={members}
                onClose={() => setReplaceTicket(null)}
                onMemberCreated={(created) => {
                  setMembers((prev) => [created, ...prev.filter((m) => String(m.id) !== String(created.id))]);
                }}
                onReplaced={async (msg) => {
                  setReplaceTicket(null);
                  await notifyParentAndReload(msg);
                }}
              />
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
                  const replaceCheck = getTicketReplaceEligibility(t, group?.status);
                  const canReplace = replaceCheck.eligible;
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
                              title={replaceCheck.reason}
                              onClick={() => {
                                setConfirmRemoveId(null);
                                setReplaceTicket(t);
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
                                setReplaceTicket(null);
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

          <div className="form-actions" style={{ justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowTransferHistory(true)}
              disabled={busy}
            >
              Transfer History
            </button>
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

      {showTransferHistory && (
        <TransferHistoryModal
          group={group}
          onClose={() => setShowTransferHistory(false)}
        />
      )}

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
