import { useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { isOfflineId, queueAuction, saveAuctionOfflineEdit } from '../offline/sync';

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
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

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
    const payload = {
      ...form,
      min_starting_amount: minRes.value,
      max_starting_amount: maxRes.value,
      expected_discount_amount: expectedRes.value,
    };
    const selectedGroup = groups.find((g) => String(g.id) === String(form.group_id));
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
