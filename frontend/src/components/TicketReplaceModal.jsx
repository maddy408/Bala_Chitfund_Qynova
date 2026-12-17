import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import MemberSearchInput from './MemberSearchInput';
import { api, ApiError } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate } from '../utils/format';
import { isOfflineId, queueMember, queueTicketReplace } from '../offline/sync';
import { applyOutboxToInstallments, getActiveOutboxEntries } from '../offline/overlay';

function makeClientUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tr-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export default function TicketReplaceModal({
  group,
  ticket,
  members = [],
  onClose,
  onReplaced,
  onMemberCreated,
}) {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [clientUuid] = useState(makeClientUuid);

  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [preview, setPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(true);

  const [mode, setMode] = useState('existing'); // 'existing' | 'new'
  const [search, setSearch] = useState('');
  const [selectedMember, setSelectedMember] = useState(null);
  const [newMemberForm, setNewMemberForm] = useState({ name: '', phone: '', address: '' });

  const [transferOutstanding, setTransferOutstanding] = useState(false);
  const [approveWinnerTransfer, setApproveWinnerTransfer] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const replacePool = useMemo(() => {
    const currentId = String(ticket.member_id);
    return (members || []).filter(
      (m) => String(m.id) !== currentId && (m.is_active === undefined || Number(m.is_active) === 1)
    );
  }, [members, ticket.member_id]);

  useEffect(() => {
    let active = true;
    setLoadingPreview(true);
    if (isOfflineId(group.id) || isOfflineId(ticket.id) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      Promise.all([
        api.get(`/tickets/${ticket.id}/installments`).catch(() => []),
        getActiveOutboxEntries(),
      ])
        .then(([rows, outbox]) => {
          if (!active) return;
          const overlaid = applyOutboxToInstallments(Array.isArray(rows) ? rows : [], null, outbox);
          const list = overlaid.items || [];
          let paidTotal = 0;
          let pastUnpaid = 0;
          let pastCount = 0;
          let futureUnpaid = 0;
          let futureCount = 0;
          for (const r of list) {
            const ownerId = String(r.member_id ?? ticket.member_id);
            if (ownerId !== String(ticket.member_id)) continue;
            const due = Number(r.due_amount || 0);
            const paid = Number(r.paid_amount || 0);
            const rem = Math.max(0, due - paid);
            paidTotal += paid;
            if (rem > 0.009) {
              if (r.due_date && r.due_date < effectiveDate) {
                pastUnpaid += rem;
                pastCount++;
              } else {
                futureUnpaid += rem;
                futureCount++;
              }
            }
          }
          setPreview({
            paid_amount_at_transfer: Math.round(paidTotal * 100) / 100,
            past_unpaid_balance: Math.round(pastUnpaid * 100) / 100,
            past_unpaid_count: pastCount,
            future_unpaid_balance: Math.round(futureUnpaid * 100) / 100,
            future_eligible_count: futureCount,
            is_winner_ticket: Boolean(ticket.is_winner_ticket || ticket.status === 'won' || ticket.won_auction_id),
            has_prize_settlement: Boolean(ticket.has_prize_settlement),
          });
        })
        .finally(() => {
          if (active) setLoadingPreview(false);
        });
      return () => {
        active = false;
      };
    }

    api
      .get(`/groups/${group.id}/tickets/${ticket.id}/replace-preview?effective_date=${encodeURIComponent(effectiveDate)}`)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch(() => {
        if (active) {
          setPreview({
            paid_amount_at_transfer: 0,
            past_unpaid_balance: 0,
            past_unpaid_count: 0,
            future_unpaid_balance: 0,
            future_eligible_count: 0,
            is_winner_ticket: Boolean(ticket.is_winner_ticket || ticket.status === 'won' || ticket.won_auction_id),
            has_prize_settlement: Boolean(ticket.has_prize_settlement),
          });
        }
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });

    return () => {
      active = false;
    };
  }, [group.id, ticket.id, ticket.member_id, ticket.status, ticket.won_auction_id, ticket.is_winner_ticket, ticket.has_prize_settlement, effectiveDate]);

  const isWinnerOrSettled = Boolean(
    preview?.is_winner_ticket ||
      preview?.has_prize_settlement ||
      ticket.is_winner_ticket ||
      ticket.has_prize_settlement ||
      ticket.status === 'won' ||
      ticket.won_auction_id
  );

  async function resolveReplacementMember() {
    if (mode === 'existing') {
      if (!selectedMember) {
        throw new Error('Please select a replacement member.');
      }
      return selectedMember;
    }
    const cleanName = newMemberForm.name.trim();
    const cleanPhone = newMemberForm.phone.trim();
    if (!cleanName) throw new Error('New member name is required.');
    if (!cleanPhone) throw new Error('New member phone number is required.');

    const payload = {
      name: cleanName,
      phone: cleanPhone,
      address: newMemberForm.address.trim() || '',
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const entry = await queueMember(payload);
      const created = {
        id: `offline-${entry.uuid}`,
        is_offline: true,
        name: cleanName,
        phone: cleanPhone,
        address: payload.address,
        member_code: 'PENDING',
        is_active: 1,
      };
      if (onMemberCreated) onMemberCreated(created);
      return created;
    }

    try {
      const created = await api.post('/members', payload);
      if (onMemberCreated) onMemberCreated(created);
      return created;
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        const entry = await queueMember(payload);
        const created = {
          id: `offline-${entry.uuid}`,
          is_offline: true,
          name: cleanName,
          phone: cleanPhone,
          address: payload.address,
          member_code: 'PENDING',
          is_active: 1,
        };
        if (onMemberCreated) onMemberCreated(created);
        return created;
      }
      throw err;
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (isWinnerOrSettled && (!isOwner || !approveWinnerTransfer)) {
      setError('Transferring a ticket with a previous auction win or prize settlement requires explicit Owner special approval.');
      return;
    }
    if (transferOutstanding && !isOwner) {
      setError('Only the owner can approve transferring old unpaid balances to the new member.');
      return;
    }

    setSubmitting(true);
    try {
      const targetMember = await resolveReplacementMember();
      const body = {
        member_id: isOfflineId(targetMember.id) ? targetMember.id : Number(targetMember.id),
        effective_date: effectiveDate,
        transfer_outstanding_balance: transferOutstanding,
        approve_winner_transfer: approveWinnerTransfer,
        reason: reason.trim(),
        client_uuid: clientUuid,
      };
      const queueMeta = {
        effective_date: effectiveDate,
        transfer_outstanding_balance: transferOutstanding,
        approve_winner_transfer: approveWinnerTransfer,
        reason: reason.trim(),
        outstanding_balance_amount: preview?.past_unpaid_balance || 0,
        paid_amount_at_transfer: preview?.paid_amount_at_transfer || 0,
        is_winner_ticket: Boolean(preview?.is_winner_ticket || ticket.status === 'won' || ticket.won_auction_id),
        has_prize_settlement: Boolean(preview?.has_prize_settlement),
      };

      const offlineOnly =
        isOfflineId(group.id) ||
        isOfflineId(ticket.id) ||
        isOfflineId(targetMember.id) ||
        (typeof navigator !== 'undefined' && !navigator.onLine);

      if (offlineOnly) {
        await queueTicketReplace(group.id, ticket, targetMember, queueMeta);
        onReplaced(
          `Ticket #${ticket.ticket_number} transferred to ${targetMember.name} (queued for sync).`,
          targetMember
        );
        return;
      }

      try {
        await api.post(`/groups/${group.id}/tickets/${ticket.id}/replace`, body);
        onReplaced(
          `Ticket #${ticket.ticket_number} transferred from ${ticket.member_name} to ${targetMember.name} effective ${formatDate(effectiveDate)}.`,
          targetMember
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) {
          await queueTicketReplace(group.id, ticket, targetMember, queueMeta);
          onReplaced(
            `Ticket #${ticket.ticket_number} transferred to ${targetMember.name} (queued for sync).`,
            targetMember
          );
          return;
        }
        throw err;
      }
    } catch (err) {
      setError(err.message || 'Failed to replace member on ticket');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={`Replace Member · Ticket #${ticket.ticket_number}`} onClose={onClose} width={660}>
      <div className="card card-subtle form-summary-card" style={{ marginBottom: 14 }}>
        <div>
          <div>
            <strong>{group.name}</strong> ({group.group_code}) · Ticket #{ticket.ticket_number}
          </div>
          <div style={{ fontSize: 13, color: 'var(--color-muted)', marginTop: 2 }}>
            Current Member: <strong>{ticket.member_name}</strong>
            {ticket.member_code ? ` (${ticket.member_code})` : ''}
          </div>
        </div>
        <div className="form-summary-highlight">
          Status
          <strong style={{ textTransform: 'capitalize' }}>{ticket.status || 'active'}</strong>
        </div>
      </div>

      {isWinnerOrSettled && (
        <div className="banner-warning" style={{ marginBottom: 12 }}>
          <strong>Winner / Prize Settlement Notice:</strong> This ticket has a previous auction win or prize settlement.
          Winner status, auction discounts, dividends, and prize settlement records remain preserved under{' '}
          <strong>{ticket.member_name}</strong> and will never be altered.
        </div>
      )}

      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          <div className="form-grid form-grid-2">
            <div className="field">
              <label>Effective Date *</label>
              <input
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label>Replacement Member Option</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${mode === 'existing' ? '' : 'btn-secondary'}`}
                  onClick={() => setMode('existing')}
                >
                  Existing Member
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${mode === 'new' ? '' : 'btn-secondary'}`}
                  onClick={() => setMode('new')}
                >
                  + New Member
                </button>
              </div>
            </div>
          </div>

          {mode === 'existing' ? (
            <div className="field">
              <label>Select Replacement Member *</label>
              <MemberSearchInput
                members={replacePool}
                value={search}
                onChange={(next) => {
                  setSearch(next);
                  setSelectedMember(null);
                }}
                onSelect={(m) => {
                  setSearch(`${m.name} (${m.member_code || m.phone})`);
                  setSelectedMember(m);
                }}
                disabled={submitting}
                autoFocus
                ariaLabel="Search replacement member"
                placeholder="Search by name, phone, or member code..."
                emptyText="No matching active members found."
                emptyAllText="No other active members available."
                renderAction={() => 'Select'}
              />
            </div>
          ) : (
            <div className="card card-subtle" style={{ padding: 12 }}>
              <div className="form-grid form-grid-2">
                <div className="field">
                  <label>New Member Name *</label>
                  <input
                    value={newMemberForm.name}
                    onChange={(e) => setNewMemberForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Full name"
                    required
                  />
                </div>
                <div className="field">
                  <label>Phone Number *</label>
                  <input
                    value={newMemberForm.phone}
                    onChange={(e) => setNewMemberForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="10-digit mobile"
                    required
                  />
                </div>
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label>Address (Optional)</label>
                <input
                  value={newMemberForm.address}
                  onChange={(e) => setNewMemberForm((f) => ({ ...f, address: e.target.value }))}
                  placeholder="Address"
                />
              </div>
            </div>
          )}

          <div className="card card-subtle" style={{ padding: 12, fontSize: 13 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Balance &amp; Installment Responsibility</div>
            {loadingPreview ? (
              <div style={{ color: 'var(--color-muted)' }}>Calculating ticket balances...</div>
            ) : (
              <div style={{ display: 'grid', gap: 4 }}>
                <div>
                  Paid to date (preserved under {ticket.member_name}):{' '}
                  <strong>{formatCurrency(preview?.paid_amount_at_transfer || 0)}</strong>
                </div>
                <div>
                  Past unpaid dues before {formatDate(effectiveDate)} ({preview?.past_unpaid_count || 0} inst.):{' '}
                  <strong>{formatCurrency(preview?.past_unpaid_balance || 0)}</strong>{' '}
                  <span style={{ color: 'var(--color-muted)' }}>
                    ({transferOutstanding ? 'Will transfer to new member' : `Remains under ${ticket.member_name}`})
                  </span>
                </div>
                <div>
                  Eligible future dues from {formatDate(effectiveDate)} ({preview?.future_eligible_count || 0} inst.):{' '}
                  <strong>{formatCurrency(preview?.future_unpaid_balance || 0)}</strong>{' '}
                  <span style={{ color: 'var(--color-muted)' }}>(Assigned to new member)</span>
                </div>
              </div>
            )}
          </div>

          {(preview?.past_unpaid_balance || 0) > 0 && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: isOwner ? 'pointer' : 'not-allowed', opacity: isOwner ? 1 : 0.65 }}>
              <input
                type="checkbox"
                checked={transferOutstanding}
                disabled={!isOwner || submitting}
                onChange={(e) => setTransferOutstanding(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>Transfer old unpaid balance ({formatCurrency(preview.past_unpaid_balance)}) to new member</strong>
                <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                  {isOwner
                    ? 'Owner approval: unchecked by default so old unpaid dues remain with the previous member.'
                    : 'Requires Owner approval. Staff transfers always keep old unpaid dues under the previous member.'}
                </div>
              </span>
            </label>
          )}

          {isWinnerOrSettled && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: isOwner ? 'pointer' : 'not-allowed', opacity: isOwner ? 1 : 0.65 }}>
              <input
                type="checkbox"
                checked={approveWinnerTransfer}
                disabled={!isOwner || submitting}
                onChange={(e) => setApproveWinnerTransfer(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>Owner Special Approval: Confirm transfer of winner / prize-settled ticket</strong>
                <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                  {isOwner
                    ? 'Required to transfer future installment responsibility without altering winner or prize settlement records.'
                    : 'Only the Owner can approve transferring a ticket that has won an auction or received a prize settlement.'}
                </div>
              </span>
            </label>
          )}

          <div className="field">
            <label>Transfer Reason / Notes (Optional)</label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Member unable to continue monthly payments"
            />
          </div>
        </div>

        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn"
            disabled={
              submitting ||
              (mode === 'existing' && !selectedMember) ||
              (isWinnerOrSettled && (!isOwner || !approveWinnerTransfer))
            }
          >
            {submitting ? 'Transferring...' : 'Confirm Transfer'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
