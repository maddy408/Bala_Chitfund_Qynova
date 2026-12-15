import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { isOfflineId, queueAuction, saveAuctionOfflineEdit } from '../offline/sync';
import { applyOutboxToGroupTickets, applyOutboxToMemberOptions, getActiveOutboxEntries } from '../offline/overlay';
import { applyTicketMutationsToList } from '../offline/moduleOverlays';
import { useLanguage } from '../context/LanguageContext';

function parseAmountField(raw, label, required) {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') {
    if (required) {
      return { error: `${label} is required.` };
    }
    return { value: null };
  }

  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return { error: `${label} must be a valid amount.` };
  }

  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { error: `${label} must be a valid amount.` };
  }
  if (trimmed.startsWith('-') || num < 0) {
    return { error: `${label} cannot be negative.` };
  }
  if (/\.\d{3,}$/.test(trimmed)) {
    return { error: `${label} can have at most 2 decimal places.` };
  }
  if (num > 999999999999.99) {
    return { error: `${label} exceeds the maximum allowed amount.` };
  }

  return { value: Math.round(num * 100) / 100 };
}

export default function ScheduleAuctionModal({ groups, auction = null, onClose, onSaved }) {
  const { t } = useLanguage();
  const isEdit = Boolean(auction);
  const [form, setForm] = useState({
    group_id: auction?.group_id ? String(auction.group_id) : '',
    installment_number: auction?.installment_number != null ? String(auction.installment_number) : '',
    auction_date: auction?.auction_date || '',
    auction_time: auction?.auction_time || '',
    auction_type: auction?.auction_type || 'physical',
    min_starting_amount: auction?.min_starting_amount != null ? String(auction.min_starting_amount) : '',
    max_starting_amount: auction?.max_starting_amount != null ? String(auction.max_starting_amount) : '',
    expected_discount_amount: auction?.expected_discount_amount != null ? String(auction.expected_discount_amount) : '',
    notes: auction?.notes || '',
  });
  const [showInterestedPicker, setShowInterestedPicker] = useState(false);
  const [eligibleTickets, setEligibleTickets] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [interestedSearch, setInterestedSearch] = useState('');
  const [selectedTicketIds, setSelectedTicketIds] = useState([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isEdit || !form.group_id) {
      setEligibleTickets([]);
      return undefined;
    }
    let active = true;
    setLoadingTickets(true);
    (async () => {
      try {
        const activeOutbox = await getActiveOutboxEntries();
        let baseTickets = [];
        if (!isOfflineId(form.group_id)) {
          const res = await api.get(`/groups/${form.group_id}/tickets/all`).catch(() => []);
          baseTickets = Array.isArray(res) ? res : res?.items || [];
        }
        let memberOpts = [];
        try {
          const m = await api.get('/members/options');
          memberOpts = Array.isArray(m) ? m : [];
        } catch {
          memberOpts = [];
        }
        const mergedMembers = applyOutboxToMemberOptions(memberOpts, activeOutbox);
        const mutated = applyTicketMutationsToList(
          baseTickets,
          { page: 1, limit: 1000, total_records: baseTickets.length },
          form.group_id,
          activeOutbox
        );
        const overlaid = applyOutboxToGroupTickets(
          mutated.items,
          mutated.pagination,
          form.group_id,
          activeOutbox,
          mergedMembers
        );
        if (active) {
          setEligibleTickets((overlaid.items || []).filter((tk) => tk.status === 'active'));
        }
      } finally {
        if (active) setLoadingTickets(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isEdit, form.group_id]);

  const filteredEligibleTickets = useMemo(() => {
    const q = interestedSearch.trim().toLowerCase();
    if (!q) return eligibleTickets;
    return eligibleTickets.filter((tk) =>
      String(tk.ticket_number || '').toLowerCase().includes(q) ||
      String(tk.member_name || '').toLowerCase().includes(q) ||
      String(tk.member_phone || '').toLowerCase().includes(q)
    );
  }, [eligibleTickets, interestedSearch]);

  function toggleInterestedTicket(ticketId) {
    const key = String(ticketId);
    setSelectedTicketIds((prev) =>
      prev.includes(key) ? prev.filter((id) => id !== key) : [...prev, key]
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const minRes = parseAmountField(form.min_starting_amount, 'Minimum Auction Bid', true);
    if (minRes.error) {
      setError(minRes.error);
      return;
    }

    const maxRes = parseAmountField(form.max_starting_amount, 'Maximum Auction Bid', true);
    if (maxRes.error) {
      setError(maxRes.error);
      return;
    }

    if (maxRes.value < minRes.value) {
      setError('Maximum Auction Bid must be greater than or equal to Minimum Auction Bid.');
      return;
    }

    const expectedRes = parseAmountField(form.expected_discount_amount, 'Expected Bid', false);
    if (expectedRes.error) {
      setError(expectedRes.error);
      return;
    }

    if (
      expectedRes.value !== null &&
      (expectedRes.value < minRes.value || expectedRes.value > maxRes.value)
    ) {
      setError('Expected Bid must be between Minimum Auction Bid and Maximum Auction Bid.');
      return;
    }

    setSubmitting(true);
    const interestedTicketIds = isEdit
      ? undefined
      : selectedTicketIds.map((tid) => (isOfflineId(tid) ? tid : Number(tid)));
    const payload = {
      ...form,
      min_starting_amount: minRes.value,
      max_starting_amount: maxRes.value,
      expected_discount_amount: expectedRes.value,
      ...(interestedTicketIds !== undefined ? { interested_ticket_ids: interestedTicketIds } : {}),
    };
    const selectedGroup = groups.find((g) => String(g.id) === String(form.group_id));
    const interestedMeta = eligibleTickets
      .filter((tk) => selectedTicketIds.includes(String(tk.id)))
      .map((tk) => ({
        group_ticket_id: tk.id,
        ticket_number: tk.ticket_number,
        member_id: tk.member_id,
        member_name: tk.member_name || 'Member',
        member_phone: tk.member_phone || '',
      }));
    const queueOffline = async () => {
      if (isEdit) {
        const saved = await saveAuctionOfflineEdit(auction, payload);
        onSaved(saved);
      } else {
        const entry = await queueAuction(payload, {
          group_name: selectedGroup?.name || '',
          group_code: selectedGroup?.group_code || '',
          chit_value: selectedGroup?.chit_value || 0,
          ticket_count: selectedGroup?.ticket_count || 0,
          group_start_date: selectedGroup?.start_date || '',
          interested_members: interestedMeta,
        });
        onSaved({ ...payload, id: `offline-auction-${entry.uuid}`, is_offline: true, has_pending_sync: true });
      }
    };
    const offlineOnly =
      (isEdit && isOfflineId(auction.id)) ||
      isOfflineId(form.group_id) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        await queueOffline();
        return;
      }
      const saved = isEdit
        ? await api.put(`/auctions/${auction.id}`, payload)
        : await api.post('/auctions', payload);
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueOffline();
        return;
      }
      const firstFieldErr = err.errors ? Object.values(err.errors).flat()[0] : null;
      setError(firstFieldErr || err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const modalTitle = isEdit
    ? `Edit Auction #${auction.status === 'cancelled' ? auction.installment_number : (auction.auction_sequence_number || auction.installment_number)}`
    : 'Schedule Auction';

  function handleGroupChange(newGroupId) {
    if (isEdit) {
      setForm((f) => ({ ...f, group_id: newGroupId }));
      return;
    }
    const selectedGroup = groups.find((g) => String(g.id) === String(newGroupId));
    const suggestedMonth = newGroupId
      ? String(selectedGroup?.next_auction_number ?? 1)
      : '';
    setForm((f) => ({
      ...f,
      group_id: newGroupId,
      installment_number: suggestedMonth,
    }));
    setSelectedTicketIds([]);
    setInterestedSearch('');
  }

  return (
    <Modal title={modalTitle} onClose={onClose} width={600}>
      <form className="modal-form compact-form" onSubmit={handleSubmit}>
        <div className="form-fields">
          {error && <div className="banner-error">{error}</div>}

          <div className="form-grid form-grid-2-1">
            <div className="field">
              <label>Chit Group *</label>
              <select
                value={form.group_id}
                onChange={(e) => handleGroupChange(e.target.value)}
                required
                disabled={isEdit}
              >
                <option value="">Select group...</option>
                {groups
                  .filter((g) => !g.status || g.status === 'active')
                  .map((g) => (
                    <option key={g.id} value={g.id}>{g.name} ({g.group_code})</option>
                  ))}
              </select>
            </div>

            <div className="field">
              <label>Installment / Month # *</label>
              <input
                type="number"
                min={1}
                value={form.installment_number}
                onChange={(e) => setForm((f) => ({ ...f, installment_number: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="form-grid form-grid-3">
            <div className="field">
              <label>Auction Date *</label>
              <input
                type="date"
                value={form.auction_date}
                onChange={(e) => setForm((f) => ({ ...f, auction_date: e.target.value }))}
                required
              />
            </div>
            <div className="field">
              <label>Auction Time</label>
              <input
                type="time"
                value={form.auction_time}
                onChange={(e) => setForm((f) => ({ ...f, auction_time: e.target.value }))}
              />
            </div>
            <div className="field">
              <label>Type</label>
              <select
                value={form.auction_type}
                onChange={(e) => setForm((f) => ({ ...f, auction_type: e.target.value }))}
              >
                <option value="physical">Physical</option>
                <option value="online">Online (staff-recorded bids)</option>
              </select>
            </div>
          </div>

          <div className="form-grid form-grid-2">
            <div className="field">
              <label>Minimum Auction Bid (₹) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.min_starting_amount}
                onChange={(e) => setForm((f) => ({ ...f, min_starting_amount: e.target.value }))}
                required
              />
            </div>
            <div className="field">
              <label>Maximum Auction Bid (₹) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.max_starting_amount}
                onChange={(e) => setForm((f) => ({ ...f, max_starting_amount: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="field">
            <label>Expected Bid (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.expected_discount_amount}
              onChange={(e) => setForm((f) => ({ ...f, expected_discount_amount: e.target.value }))}
              placeholder="Optional — within min and max auction bid range"
            />
          </div>

          {!isEdit && (
            <div className="card card-subtle" style={{ padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {t('auctions.interestedMembers')} ({selectedTicketIds.length})
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                    {t('auctions.interestedHint')}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!form.group_id}
                  onClick={() => setShowInterestedPicker((v) => !v)}
                >
                  {showInterestedPicker ? t('common.close') : t('auctions.addInterestedMembers')}
                </button>
              </div>

              {showInterestedPicker && form.group_id && (
                <div style={{ marginTop: 10 }}>
                  <input
                    placeholder={t('auctions.searchEligibleTickets')}
                    value={interestedSearch}
                    onChange={(e) => setInterestedSearch(e.target.value)}
                    style={{ marginBottom: 8 }}
                  />
                  <div className="assign-member-list" style={{ maxHeight: 170, border: '1px solid var(--color-border)', borderRadius: 8, padding: 6 }}>
                    {loadingTickets ? (
                      <div className="empty-state" style={{ padding: 10 }}>{t('common.loading')}</div>
                    ) : filteredEligibleTickets.length === 0 ? (
                      <div className="empty-state" style={{ padding: 10 }}>{t('auctions.noEligibleTickets')}</div>
                    ) : (
                      filteredEligibleTickets.map((tk) => {
                        const checked = selectedTicketIds.includes(String(tk.id));
                        return (
                          <label key={tk.id} className="assign-member-row" style={{ cursor: 'pointer', margin: 0 }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleInterestedTicket(tk.id)}
                              />
                              <span>
                                <strong>Ticket #{tk.ticket_number}</strong> — {tk.member_name || 'Member'}
                                {tk.member_phone ? ` (${tk.member_phone})` : ''}
                              </span>
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="form-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? (isEdit ? 'Saving...' : 'Scheduling...') : (isEdit ? 'Save Auction' : 'Schedule Auction')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
