import { useState } from 'react';
import { API_URL } from '../config.js';

export default function OwnerSetup({ onDone }) {
  const [form, setForm] = useState({ name: '', username: '', password: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/setup/create-owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, username: form.username, password: form.password }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card compact-form" style={{ width: 440 }} onSubmit={handleSubmit}>
        <h1>Welcome</h1>
        <p className="subtitle">Your license is active. Create the Owner account to get started.</p>

        {error && <div className="banner-error">{error}</div>}

        <div className="form-grid form-grid-2">
          <div className="field">
            <label>Full Name</label>
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
          </div>
          <div className="field">
            <label>Username</label>
            <input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} required />
          </div>
          <div className="field">
            <label>Password</label>
            <input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required minLength={6} />
          </div>
          <div className="field">
            <label>Confirm Password</label>
            <input type="password" value={form.confirmPassword} onChange={(e) => setForm((f) => ({ ...f, confirmPassword: e.target.value }))} required />
          </div>
        </div>

        <button className="btn btn-block" style={{ marginTop: 4 }} type="submit" disabled={submitting}>
          {submitting ? 'Creating...' : 'Create Owner Account'}
        </button>
      </form>
    </div>
  );
}
