import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import ConfirmDialog from './ConfirmDialog';
import ManageGroupMembersModal from './ManageGroupMembersModal';
import MemberFormModal from './MemberFormModal';
import { api, ApiError } from '../services/api';
import { applyOutboxToMemberOptions, getActiveOutboxEntries } from '../offline/overlay';
import { applyOutboxToGroup } from '../offline/moduleOverlays';
import { isOfflineId, queueGroup, saveGroupOfflineEdit } from '../offline/sync';
import {
  buildTicketAssignmentsPayload,
  filterMemberOptions,
  getTotalAssignedTickets,
  validateGroupMemberAssignments,
} from '../utils/groupMembers';
import {
  calculateMonthlyInstallment,
  validateGroupForm,
} from '../utils/groupForm';

const EMPTY = {
  name: '',
  chit_value: '',
  ticket_count: '',
  duration_months: '',
  monthly_installment: '',
  winner_extra_monthly_amount: '0',
  start_date: '',
  auction_day_of_month: '',
  notes: '',
};

export default function GroupFormModal({ group = null, onClose, onSaved, onMembersChanged }) {
  const isEdit = Boolean(group);
  const [liveGroup, setLiveGroup] = useState(group);
  const [form, setForm] = useState(
    group
      ? {
          name: group.name || '',
          chit_value: group.chit_value ?? '',
          ticket_count: group.ticket_count ?? '',
          duration_months: group.duration_months ?? '',
          monthly_installment: group.monthly_installment ?? '',
          winner_extra_monthly_amount: group.winner_extra_monthly_amount ?? '0',
          start_date: group.start_date || '',
          auction_day_of_month: group.auction_day_of_month ?? '',
          notes: group.notes || '',
        }
      : { ...EMPTY }
  );
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showWinnerExtra, setShowWinnerExtra] = useState(false);
  const [showManageMembers, setShowManageMembers] = useState(false);
  const [confirmFinancialSave, setConfirmFinancialSave] = useState(false);

  // Add Group Members state (New Chit Group only)
  const [members, setMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(!isEdit);
  const [memberSearch, setMemberSearch] = useState('');
  const [selected, setSelected] = useState([]); // [{ member, quantity }]
  const [showNewMember, setShowNewMember] = useState(false);
  const searchWrapRef = useRef(null);

  useEffect(() => {
    if (isEdit) return;
    let active = true;
    setLoadingMembers(true);
    Promise.all([api.get('/members/options'), getActiveOutboxEntries()])
      .then(([opts, activeOutbox]) => {
        if (active) setMembers(applyOutboxToMemberOptions(Array.isArray(opts) ? opts : [], activeOutbox));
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

  useEffect(() => {
    if (!memberSearch) return;
    function handleOutsideClick(e) {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setMemberSearch('');
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [memberSearch]);

  useEffect(() => {
    setLiveGroup(group);
  }, [group]);

  const activeGroup = liveGroup || group;
  const allocatedTickets = isEdit ? Number(activeGroup?.allocated_tickets || 0) : 0;
  const totalMembers = isEdit ? Number(activeGroup?.total_members ?? 0) : 0;
  const hasFinancialHistory =
    isEdit &&
    (Number(activeGroup?.completed_auctions_count || 0) > 0 ||
      Number(activeGroup?.active_payments_count || 0) > 0);
  const isChitValueLocked =
    isEdit &&
    (Boolean(activeGroup?.is_chit_value_locked) ||
      Number(activeGroup?.recorded_payments_count || 0) > 0 ||
      Number(activeGroup?.active_payments_count || 0) > 0);

  const totalTickets = Math.max(0, Number(form.ticket_count) || 0);
  const assignedTickets = useMemo(() => getTotalAssignedTickets(selected), [selected]);
  const unassignedTickets = Math.max(0, totalTickets - assignedTickets);
  const isOverAssigned = totalTickets > 0 && assignedTickets > totalTickets;

  const selectedQuantityById = useMemo(() => {
    const map = new Map();
    for (const item of selected) {
      map.set(String(item.member.id), item.quantity);
    }
    return map;
  }, [selected]);

  const filteredMembers = useMemo(
    () => filterMemberOptions(members, memberSearch),
    [members, memberSearch]
  );

  function clearFieldErrors(...fields) {
    setErrors((prev) => {
      const hasAny = fields.some((field) => Boolean(prev[field]));
      if (!hasAny) return prev;
      const next = { ...prev };
      for (const field of fields) {
        delete next[field];
      }
      return next;
    });
  }

  function set(field, value) {
    setBannerError('');
    clearFieldErrors(field);
    setForm((f) => ({ ...f, [field]: value }));
  }

  function handleChitValueChange(v) {
    if (isChitValueLocked) return;
    setBannerError('');
    clearFieldErrors('chit_value', 'monthly_installment');
    setForm((f) => ({
      ...f,
      chit_value: v,
      monthly_installment: calculateMonthlyInstallment(v, f.duration_months),
    }));
  }

  function handleDurationChange(v) {
    setBannerError('');
    clearFieldErrors('duration_months', 'monthly_installment');
    setForm((f) => ({
      ...f,
      duration_months: v,
      monthly_installment: calculateMonthlyInstallment(f.chit_value, v),
    }));
  }

  // Convenience auto-fill: duration_months defaults to ticket_count (the common case).
  // Ticket Count itself does not affect the Monthly Installment formula.
  function handleTicketCount(v) {
    setBannerError('');
    setForm((f) => {
      const shouldAutoFillDuration = !isEdit && !f.duration_months;
      const nextDuration = shouldAutoFillDuration ? v : f.duration_months;
      if (shouldAutoFillDuration) {
        clearFieldErrors('ticket_count', 'duration_months', 'monthly_installment');
      } else {
        clearFieldErrors('ticket_count');
      }
      return {
        ...f,
        ticket_count: v,
        duration_months: nextDuration,
        monthly_installment: shouldAutoFillDuration
          ? calculateMonthlyInstallment(f.chit_value, nextDuration)
          : f.monthly_installment,
      };
    });
  }

  function addMember(member) {
    setBannerError('');
    const rawId = member?.id;
    const memberId = rawId !== undefined && rawId !== null && rawId !== '' ? String(rawId) : '';
    if (!memberId) return;
    if (totalTickets > 0 && assignedTickets >= totalTickets) {
      setBannerError(`All ${totalTickets} ticket(s) are already assigned.`);
      return;
    }

    setSelected((prev) => {
      const existing = prev.find((item) => String(item.member.id) === memberId);
      if (existing) {
        return prev.map((item) =>
          String(item.member.id) === memberId
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [...prev, { member, quantity: 1 }];
    });
    setMemberSearch('');
  }

  function updateQuantity(memberId, delta) {
    setBannerError('');
    if (delta > 0 && totalTickets > 0 && assignedTickets >= totalTickets) {
      setBannerError(`All ${totalTickets} ticket(s) are already assigned.`);
      return;
    }
    const targetId = String(memberId);
    setSelected((prev) =>
      prev.map((item) => {
        if (String(item.member.id) !== targetId) return item;
        const nextQty = Math.max(1, item.quantity + delta);
        return { ...item, quantity: nextQty };
      })
    );
  }

  function removeSelected(memberId) {
    setBannerError('');
    const targetId = String(memberId);
    setSelected((prev) => prev.filter((item) => String(item.member.id) !== targetId));
  }

  function handleMemberCreated(newMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => String(m.id) === String(newMember.id));
      return exists ? prev : [newMember, ...prev];
    });
    addMember(newMember);
  }

  function handleSelectExistingFromDuplicate(existingMember) {
    setShowNewMember(false);
    setMembers((prev) => {
      const exists = prev.some((m) => String(m.id) === String(existingMember.id));
      return exists ? prev : [existingMember, ...prev];
    });
    if (!selectedQuantityById.has(String(existingMember.id))) {
      addMember(existingMember);
    }
  }

  async function refreshLiveGroup() {
    if (!group?.id) return;
    try {
      const [fresh, activeOutbox] = await Promise.all([api.get(`/groups/${group.id}`), getActiveOutboxEntries()]);
      if (fresh) setLiveGroup(applyOutboxToGroup(fresh, activeOutbox) || fresh);
    } catch {
      // Keep existing group state if background refresh fails
    }
    if (onMembersChanged) {
      onMembersChanged();
    }
  }

  function hasFinancialTermChanges() {
    if (!isEdit || !activeGroup) return false;
    return (
      Math.round(Number(form.chit_value) * 100) !== Math.round(Number(activeGroup.chit_value) * 100) ||
      Number(form.ticket_count) !== Number(activeGroup.ticket_count) ||
      Number(form.duration_months) !== Number(activeGroup.duration_months) ||
      Math.round(Number(form.monthly_installment) * 100) !== Math.round(Number(activeGroup.monthly_installment) * 100) ||
      String(form.start_date || '') !== String(activeGroup.start_date || '') ||
      Math.round(Number(form.winner_extra_monthly_amount || 0) * 100) !==
        Math.round(Number(activeGroup.winner_extra_monthly_amount || 0) * 100)
    );
  }

  async function performSave() {
    setSubmitting(true);
    const payload = isEdit
      ? form
      : {
          ...form,
          assignments: buildTicketAssignmentsPayload(selected),
        };
    const queueOffline = async () => {
      if (isEdit) {
        const saved = await saveGroupOfflineEdit(group, payload);
        setConfirmFinancialSave(false);
        onSaved(saved);
      } else {
        const entry = await queueGroup(payload, {
          assigned_members: selected.map((s) => ({
            id: s.member.id,
            name: s.member.name,
            phone: s.member.phone || '',
            member_code: s.member.member_code || 'PENDING',
          })),
        });
        setConfirmFinancialSave(false);
        onSaved({
          ...payload,
          id: `offline-group-${entry.uuid}`,
          group_code: 'PENDING',
          is_offline: true,
          has_pending_sync: true,
        });
      }
    };

    const offlineOnly =
      (isEdit && isOfflineId(group.id)) ||
      (!isEdit && selected.some((s) => isOfflineId(s.member.id))) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);

    try {
      if (offlineOnly) {
        await queueOffline();
        return;
      }
      const saved = isEdit
        ? await api.put(`/groups/${group.id}`, payload)
        : await api.post('/groups', payload);
      setConfirmFinancialSave(false);
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueOffline();
        return;
      }
      setConfirmFinancialSave(false);
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Failed to save chit group');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrors({});
    setBannerError('');

    const validationErrors = validateGroupForm(form);
    if (isEdit && allocatedTickets > 0 && Number(form.ticket_count) < allocatedTickets) {
      validationErrors.ticket_count = [
        `Ticket count cannot be less than allocated tickets (${allocatedTickets}).`,
      ];
    }
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    if (!isEdit && selected.length > 0) {
      const assignmentError = validateGroupMemberAssignments(selected, totalTickets);
      if (assignmentError) {
        setBannerError(assignmentError);
        return;
      }
    }

    if (isEdit && (allocatedTickets > 0 || hasFinancialHistory) && hasFinancialTermChanges()) {
      setConfirmFinancialSave(true);
      return;
    }

    await performSave();
  }

  const hasExtraAmount = Number(form.winner_extra_monthly_amount || 0) > 0;

  return (
    <>
      <Modal
        title={isEdit ? `Edit Chit Group — ${group.group_code}` : 'New Chit Group'}
        onClose={onClose}
        width={isEdit ? 660 : 980}
        className={isEdit ? 'modal-group-edit' : 'modal-group-create'}
      >
        <form
          className={`modal-form compact-form ${isEdit ? 'group-edit-form' : 'group-create-form'}`.trim()}
          onSubmit={handleSubmit}
          noValidate
        >
          <div className="form-fields">
            {bannerError && <div className="banner-error">{bannerError}</div>}

            {isEdit ? (
              <div className="group-edit-grid">
                <div className="form-grid form-grid-2">
                  <Field
                    label="Group Name *"
                    value={form.name}
                    onChange={(v) => set('name', v)}
                    error={errors.name}
                  />
                  <Field
                    label="Start Date *"
                    type="date"
                    value={form.start_date}
                    onChange={(v) => set('start_date', v)}
                    error={errors.start_date}
                  />
                </div>

                <div className="form-grid form-grid-2">
                  <Field
                    label="Chit Value (₹) *"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.chit_value}
                    onChange={handleChitValueChange}
                    error={errors.chit_value}
                    disabled={isChitValueLocked}
                    hint={isChitValueLocked ? 'Locked after first payment is recorded' : undefined}
                  />
                  <Field
                    label="Ticket Count *"
                    type="number"
                    min={Math.max(1, allocatedTickets)}
                    step="1"
                    value={form.ticket_count}
                    onChange={handleTicketCount}
                    error={errors.ticket_count}
                  />
                </div>

                <div className="form-grid form-grid-2">
                  <Field
                    label="Duration (Months) *"
                    type="number"
                    min="1"
                    step="1"
                    value={form.duration_months}
                    onChange={handleDurationChange}
                    error={errors.duration_months}
                  />
                  <Field
                    label="Monthly Installment (₹) *"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.monthly_installment}
                    onChange={(v) => set('monthly_installment', v)}
                    error={errors.monthly_installment}
                    hint="Auto-calculated (Chit Value ÷ Duration); editable"
                  />
                </div>

                <div className="form-grid form-grid-2">
                  <Field
                    label="Auction Day of Month"
                    type="number"
                    min="1"
                    max="31"
                    step="1"
                    placeholder="Optional (1-31)"
                    value={form.auction_day_of_month}
                    onChange={(v) => set('auction_day_of_month', v)}
                    error={errors.auction_day_of_month}
                  />
                  <Field
                    label="Extra Monthly Amount (₹)"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.winner_extra_monthly_amount}
                    onChange={(v) => set('winner_extra_monthly_amount', v)}
                    error={errors.winner_extra_monthly_amount}
                    hint="Applies to future auction winners"
                  />
                </div>

                <div className="form-grid form-grid-2 group-edit-bottom-row">
                  <Field
                    label="Notes"
                    placeholder="Optional group notes..."
                    value={form.notes}
                    onChange={(v) => set('notes', v)}
                    textarea
                  />

                  <div className="group-members-summary-card">
                    <div className="group-members-summary-header">
                      <span className="group-members-summary-title">Group Members</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setShowManageMembers(true)}
                      >
                        Manage Members
                      </button>
                    </div>
                    <div className="group-members-summary-stats">
                      <div className="group-members-stat">
                        <span className="group-members-stat-label">Total members</span>
                        <strong className="group-members-stat-value">{totalMembers}</strong>
                      </div>
                      <div className="group-members-stat">
                        <span className="group-members-stat-label">Allocated tickets</span>
                        <strong className="group-members-stat-value">
                          {allocatedTickets} / {totalTickets}
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="group-create-columns">
                {/* Left Column (~45%): Basic Group Details, Additional Winner Amount, Notes */}
                <div className="group-create-left">
                  <h4 className="form-section-title">Basic Group Details</h4>

                  <Field
                    label="Group Name *"
                    placeholder="e.g. Gold Chit 2026"
                    value={form.name}
                    onChange={(v) => set('name', v)}
                    error={errors.name}
                  />

                  <div className="form-grid form-grid-2">
                    <Field
                      label="Chit Value (₹) *"
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="100000"
                      value={form.chit_value}
                      onChange={handleChitValueChange}
                      error={errors.chit_value}
                    />
                    <Field
                      label="Ticket Count *"
                      type="number"
                      min="1"
                      step="1"
                      placeholder="20"
                      value={form.ticket_count}
                      onChange={handleTicketCount}
                      error={errors.ticket_count}
                    />
                  </div>

                  <div className="form-grid form-grid-2">
                    <Field
                      label="Duration (Months) *"
                      type="number"
                      min="1"
                      step="1"
                      placeholder="20"
                      value={form.duration_months}
                      onChange={handleDurationChange}
                      error={errors.duration_months}
                    />
                    <Field
                      label="Start Date *"
                      type="date"
                      value={form.start_date}
                      onChange={(v) => set('start_date', v)}
                      error={errors.start_date}
                    />
                  </div>

                  <div className="form-grid form-grid-2">
                    <Field
                      label="Monthly Installment (₹) *"
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="5000"
                      value={form.monthly_installment}
                      onChange={(v) => set('monthly_installment', v)}
                      error={errors.monthly_installment}
                      hint="Auto-calculated as Chit Value ÷ Duration (editable)"
                    />
                    <Field
                      label="Auction Day of Month"
                      type="number"
                      min="1"
                      max="31"
                      step="1"
                      placeholder="Optional (1-31)"
                      value={form.auction_day_of_month}
                      onChange={(v) => set('auction_day_of_month', v)}
                      error={errors.auction_day_of_month}
                    />
                  </div>

                  {/* Collapsible Additional Winner Amount */}
                  <div className="collapsible-section">
                    <button
                      type="button"
                      className="collapsible-toggle"
                      aria-expanded={showWinnerExtra}
                      onClick={() => setShowWinnerExtra((prev) => !prev)}
                    >
                      <span className="collapsible-title">
                        <span className={`collapsible-chevron ${showWinnerExtra ? 'open' : ''}`}>
                          ▸
                        </span>
                        Additional Winner Amount (Optional)
                      </span>
                      {hasExtraAmount && (
                        <span className="collapsible-badge">
                          ₹{form.winner_extra_monthly_amount}/mo
                        </span>
                      )}
                    </button>

                    {showWinnerExtra && (
                      <div className="collapsible-body">
                        <p className="collapsible-hint">
                          This extra monthly amount applies automatically to every auction winner
                          for their future installments after winning.
                        </p>
                        <Field
                          label="Extra Monthly Amount (₹)"
                          type="number"
                          min="0"
                          step="0.01"
                          value={form.winner_extra_monthly_amount}
                          onChange={(v) => set('winner_extra_monthly_amount', v)}
                          error={errors.winner_extra_monthly_amount}
                        />
                      </div>
                    )}
                  </div>

                  <Field
                    label="Notes"
                    placeholder="Optional group notes..."
                    value={form.notes}
                    onChange={(v) => set('notes', v)}
                    textarea
                  />
                </div>

                {/* Right Column (~55%): Ticket Summary, Member Search & Selected Members */}
                <div className="group-create-right">
                  <h4 className="form-section-title">Group Members</h4>

                  <div className="ticket-summary-bar" aria-label="Ticket Summary">
                    <div className="ticket-summary-item">
                      <span className="ticket-summary-label">Total Tickets</span>
                      <strong className="ticket-summary-value">{totalTickets}</strong>
                    </div>
                    <div className="ticket-summary-item">
                      <span className="ticket-summary-label">Assigned Tickets</span>
                      <strong
                        className={`ticket-summary-value ${
                          isOverAssigned ? 'text-danger' : 'text-primary'
                        }`}
                      >
                        {assignedTickets}
                      </strong>
                    </div>
                    <div className="ticket-summary-item">
                      <span className="ticket-summary-label">Unassigned Tickets</span>
                      <strong
                        className={`ticket-summary-value ${
                          unassignedTickets === 0 ? 'text-muted' : ''
                        }`}
                      >
                        {unassignedTickets}
                      </strong>
                    </div>
                  </div>

                  <div className="member-search-row" ref={searchWrapRef}>
                    <div className="member-search-input-wrap">
                      <input
                        type="text"
                        aria-label="Search members"
                        placeholder="Search member by name, phone or code..."
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setMemberSearch('');
                          }
                        }}
                      />

                      {memberSearch.trim().length > 0 && (
                        <div className="member-search-dropdown" role="listbox">
                          {loadingMembers ? (
                            <div className="member-search-empty">Loading members...</div>
                          ) : filteredMembers.length === 0 ? (
                            <div className="member-search-empty">
                              No matching members found. Use &ldquo;+ Create Member&rdquo;.
                            </div>
                          ) : (
                            filteredMembers.slice(0, 8).map((m) => {
                              const currentQty = selectedQuantityById.get(String(m.id)) || 0;
                              const atLimit = totalTickets > 0 && assignedTickets >= totalTickets;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  className="member-search-option"
                                  disabled={atLimit}
                                  onClick={() => addMember(m)}
                                >
                                  <div className="member-search-option-info">
                                    <span className="member-search-option-name">
                                      {m.name}{' '}
                                      <span className="assign-member-code">({m.member_code})</span>
                                    </span>
                                    <span className="member-search-option-meta">{m.phone}</span>
                                  </div>
                                  <span className="member-search-option-action">
                                    {currentQty > 0 ? `+1 (${currentQty})` : '+ Add'}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm member-create-btn"
                      onClick={() => setShowNewMember(true)}
                    >
                      + Create Member
                    </button>
                  </div>

                  <div className="selected-members-header">
                    <span>Selected Members</span>
                    <span className="selected-members-count">
                      {selected.length} {selected.length === 1 ? 'member' : 'members'} ·{' '}
                      {assignedTickets} {assignedTickets === 1 ? 'ticket' : 'tickets'}
                    </span>
                  </div>

                  {selected.length === 0 ? (
                    <div className="selected-members-empty">
                      No members selected yet. Search by name, phone, or code above, or click
                      &ldquo;+ Create Member&rdquo;. You can also leave tickets unassigned for now.
                    </div>
                  ) : (
                    <div
                      className={`selected-members-list ${
                        selected.length > 6 ? 'selected-members-list-2col' : ''
                      }`}
                    >
                      {selected.map((item) => {
                        const atLimit = totalTickets > 0 && assignedTickets >= totalTickets;
                        return (
                          <div key={item.member.id} className="selected-member-row">
                            <div className="selected-member-info">
                              <div className="selected-member-name">
                                {item.member.name}{' '}
                                <span className="assign-member-code">
                                  ({item.member.member_code})
                                </span>
                              </div>
                              <div className="selected-member-phone">{item.member.phone}</div>
                            </div>

                            <div className="selected-member-actions">
                              <div className="qty-stepper" aria-label={`Tickets for ${item.member.name}`}>
                                <button
                                  type="button"
                                  className="qty-btn"
                                  aria-label={`Decrease tickets for ${item.member.name}`}
                                  disabled={item.quantity <= 1}
                                  onClick={() => updateQuantity(item.member.id, -1)}
                                >
                                  −
                                </button>
                                <span className="qty-value">{item.quantity}</span>
                                <button
                                  type="button"
                                  className="qty-btn"
                                  aria-label={`Increase tickets for ${item.member.name}`}
                                  disabled={atLimit}
                                  onClick={() => updateQuantity(item.member.id, 1)}
                                >
                                  +
                                </button>
                              </div>
                              <button
                                type="button"
                                className="selected-member-remove"
                                aria-label={`Remove ${item.member.name}`}
                                title="Remove member"
                                onClick={() => removeSelected(item.member.id)}
                              >
                                ×
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="form-actions">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button className="btn" type="submit" disabled={submitting}>
              {submitting
                ? isEdit
                  ? 'Saving...'
                  : 'Creating...'
                : isEdit
                  ? 'Save Changes'
                  : 'Create Chit Group'}
            </button>
          </div>
        </form>
      </Modal>

      {showManageMembers && activeGroup && (
        <ManageGroupMembersModal
          group={activeGroup}
          onClose={() => setShowManageMembers(false)}
          onChanged={refreshLiveGroup}
        />
      )}

      {confirmFinancialSave && (
        <ConfirmDialog
          title="Confirm Financial Term Changes"
          message="Update this chit group's financial terms?"
          details="Completed auctions, recorded payments, member ledgers, and historical records will be preserved. Schedule changes apply only to applicable future unpaid installments."
          confirmLabel="Confirm & Save"
          confirmVariant="primary"
          showReason={false}
          onConfirm={performSave}
          onClose={() => setConfirmFinancialSave(false)}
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

function Field({
  label,
  value,
  onChange,
  error,
  hint,
  textarea,
  type = 'text',
  min,
  max,
  step,
  placeholder,
  disabled = false,
}) {
  return (
    <div className={`field ${error ? 'has-error' : ''}`.trim()}>
      <label>{label}</label>
      {textarea ? (
        <textarea
          rows={1}
          placeholder={placeholder}
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      ) : (
        <input
          type={type}
          min={min}
          max={max}
          step={step}
          placeholder={placeholder}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      )}
      {hint && !error && <div className="field-hint">{hint}</div>}
      {error && <div className="error">{error[0]}</div>}
    </div>
  );
}
