import { useEffect, useState } from 'react';
import { API_URL } from '../config.js';

export default function LicenseActivation({ onActivated }) {
  const [deviceId, setDeviceId] = useState('');
  const [copied, setCopied] = useState(false);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/license/device-id`)
      .then((r) => r.json())
      .then((res) => setDeviceId(res.data.device_id))
      .catch(() => setError('Could not reach the local application service.'));
  }, []);

  function copyDeviceId() {
    navigator.clipboard?.writeText(deviceId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleActivate(e) {
    e.preventDefault();
    if (!file) return;
    setError('');
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('license', file);
      const res = await fetch(`${API_URL}/license/import`, { method: 'POST', body: formData });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      onActivated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card compact-form" style={{ width: 480 }} onSubmit={handleActivate}>
        <h1>Activate Chit Fund Manager</h1>
        <p className="subtitle">This application works fully offline, but needs a one-time activation.</p>

        {error && <div className="banner-error">{error}</div>}

        <div className="card card-subtle" style={{ padding: '10px 12px' }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 2 }}>Step 1 — Your Device ID</div>
          <div style={{ fontSize: 12, color: 'var(--color-muted)', marginBottom: 6 }}>
            Send this ID to Qynova (phone, email, WhatsApp) to request activation for this computer.
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input readOnly value={deviceId} style={{ fontFamily: 'monospace', fontSize: 12 }} />
            <button type="button" className="btn btn-secondary" onClick={copyDeviceId}>
              {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>
        </div>

        <div className="card card-subtle" style={{ padding: '10px 12px' }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 2 }}>Step 2 — Import Your License File</div>
          <div style={{ fontSize: 12, color: 'var(--color-muted)', marginBottom: 6 }}>
            Qynova will send back a signed <code>.qlf</code> license file. Select it below.
          </div>
          <input type="file" accept=".qlf,.json" onChange={(e) => setFile(e.target.files[0])} />
        </div>

        <button className="btn btn-block" style={{ marginTop: 4 }} type="submit" disabled={!file || submitting}>
          {submitting ? 'Activating...' : 'Activate'}
        </button>
      </form>
    </div>
  );
}
