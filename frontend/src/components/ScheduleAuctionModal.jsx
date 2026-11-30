import { useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';

export default function ScheduleAuctionModal({ groups, onClose, onSaved }) {
  const [form, setForm] = useState({
    group_id: '', installment_number: '', auction_date: '', auction_time: '', auction_type: 'physical', notes: '',
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const auction = await api.post('/auctions', form);
      onSaved(auction);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title="Schedule Auction" onClose={onClose} width={460}>
      <form onSubmit={handleSubmit}>
        {error && <div className="banner-error">{error}</div>}

        <div className="field">
          <label>Chit Group *</label>
          <select
            value={form.group_id}
            onChange={(e) => setForm((f) => ({ ...f, group_id: e.target.value }))}
            required
          >
            <option value="">Select group...</option>
            {groups.map((g) => (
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

        <div className="grid-2">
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

        <button className="btn btn-block" type="submit" disabled={submitting}>
          {submitting ? 'Scheduling...' : 'Schedule Auction'}
        </button>
      </form>
    </Modal>
  );
}
