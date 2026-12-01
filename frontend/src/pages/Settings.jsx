import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api, getToken } from '../services/api';
import { API_URL } from '../config.js';

const REPORT_TYPES = [
  { key: 'collections', label: 'Group Collections' },
  { key: 'dues', label: 'Monthly Dues (Outstanding)' },
  { key: 'auctions', label: 'Auction History' },
  { key: 'dividends', label: 'Dividend Allocations' },
  { key: 'prizes', label: 'Prize Payments' },
  { key: 'payment_mode_summary', label: 'Cash / UPI / Bank Summary' },
];

export default function Settings() {
  const { user } = useAuth();
  return (
    <div>
      <div className="page-header">
        <h2>Reports & Settings</h2>
      </div>

      <ReportsSection />
      {user.role === 'owner' && <CompanySettingsSection />}
      <WhatsAppTemplatesSection canEdit={user.role === 'owner'} />
      {user.role === 'owner' && <StaffSection />}
      {user.role === 'owner' && <LicenseSection />}
      {user.role === 'owner' && <BackupSection />}
    </div>
  );
}

function LicenseSection() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [copied, setCopied] = useState(false);

  function load() {
    fetch(`${API_URL}/license/status`)
      .then((r) => r.json())
      .then((res) => {
        setStatus(res.data);
        setNameInput(res.data.device_name || '');
      })
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  function copyDeviceId() {
    navigator.clipboard?.writeText(status.device_id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function saveDeviceName() {
    await fetch(`${API_URL}/license/device-name`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nameInput }),
    });
    load();
  }

  async function handleImport(e) {
    e.preventDefault();
    if (!file) return;
    setError('');
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('license', file);
      const res = await fetch(`${API_URL}/license/import`, { method: 'POST', body: formData });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      setFile(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting(false);
    }
  }

  if (!status) return null;

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3>License & Device Management</h3>
      {error && <div className="banner-error">{error}</div>}

      {status.license && (
        <div className="stat-grid">
          <Stat label="Customer" value={status.license.customer_name} />
          <Stat label="License Key" value={status.license.license_key_masked} />
          <Stat label="Type" value={status.license.license_type} />
          <Stat label="Status" value={status.license.status} />
          <Stat label="Expiry" value={status.license.expiry_date || 'Lifetime'} />
          <Stat label="Devices" value={`${status.devices.filter((d) => d.status === 'authorized').length} / ${status.license.device_limit}`} sub={`${status.remaining_slots} slot(s) remaining`} />
        </div>
      )}

      <h4>This Device</h4>
      <div className="grid-2" style={{ marginBottom: 16 }}>
        <div className="field">
          <label>Device ID (send to Qynova for activation/replacement requests)</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input readOnly value={status.device_id} style={{ fontFamily: 'monospace', fontSize: 12 }} />
            <button type="button" className="btn btn-secondary" onClick={copyDeviceId}>{copied ? 'Copied!' : 'Copy'}</button>
          </div>
        </div>
        <div className="field">
          <label>Device Name</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} />
            <button type="button" className="btn btn-secondary" onClick={saveDeviceName}>Save</button>
          </div>
        </div>
      </div>

      <h4>Authorized Devices</h4>
      <table style={{ marginBottom: 16 }}>
        <thead><tr><th>Device ID</th><th>Name</th><th>Status</th><th>Activated</th></tr></thead>
        <tbody>
          {status.devices.map((d) => (
            <tr key={d.device_id} style={d.is_this_device ? { background: '#e8f5e9' } : undefined}>
              <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{d.device_id}</td>
              <td>{d.device_name} {d.is_this_device && <span className="badge">this device</span>}</td>
              <td><span className="badge">{d.status}</span></td>
              <td>{d.activation_date}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4>Import / Reissue License File</h4>
      <p style={{ fontSize: 13, color: 'var(--color-muted)' }}>
        Use this to activate a renewed, replaced, or device-limit-increased license file from Qynova.
      </p>
      <form onSubmit={handleImport}>
        <div className="field">
          <input type="file" accept=".qlf,.json" onChange={(e) => setFile(e.target.files[0])} />
        </div>
        <button className="btn" type="submit" disabled={!file || importing}>
          {importing ? 'Importing...' : 'Import License File'}
        </button>
      </form>
    </div>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="card stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={{ fontSize: 16 }}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

function BackupSection() {
  const [backups, setBackups] = useState([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState(null);

  function load() {
    api.get('/backups').then(setBackups).catch((err) => setError(err.message));
  }

  useEffect(load, []);

  async function handleCreateBackup() {
    setCreating(true);
    setError('');
    try {
      await api.post('/backups');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleDownload(filename) {
    setError('');
    const token = getToken();
    try {
      const res = await fetch(`${API_URL}/backups/${encodeURIComponent(filename)}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || 'Failed to download backup');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleFileChange(e) {
    const f = e.target.files[0];
    setFile(f);
    setPreview(null);
    setRestoreResult(null);
    setError('');
    if (!f) return;

    const formData = new FormData();
    formData.append('backup', f);
    const token = getToken();
    try {
      const res = await fetch(`${API_URL}/backups/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      setPreview(json.data);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRestore() {
    if (!window.confirm('This will REPLACE ALL current data with the contents of this backup. A safety backup of the current data will be taken automatically first. Continue?')) {
      return;
    }
    setRestoring(true);
    setError('');
    const formData = new FormData();
    formData.append('backup', file);
    formData.append('confirm', 'REPLACE');
    const token = getToken();
    try {
      const res = await fetch(`${API_URL}/backups/restore`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      setRestoreResult(json.data);
      setFile(null);
      setPreview(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3>Backup & Restore</h3>
      {error && <div className="banner-error">{error}</div>}

      <h4>Backup History</h4>
      {backups.length === 0 ? (
        <div className="empty-state">No backups yet.</div>
      ) : (
        <table style={{ marginBottom: 16 }}>
          <thead>
            <tr><th>File</th><th>Label</th><th>Created</th><th>Size</th><th></th></tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.filename}>
                <td>{b.filename}</td>
                <td><span className="badge">{b.label}</span></td>
                <td>{new Date(b.created_at).toLocaleString()}</td>
                <td>{(b.size / 1024).toFixed(1)} KB</td>
                <td><a href="#" onClick={(e) => { e.preventDefault(); handleDownload(b.filename); }}>Download</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button className="btn" onClick={handleCreateBackup} disabled={creating} style={{ marginBottom: 24 }}>
        {creating ? 'Creating Backup...' : '+ Create Backup Now'}
      </button>

      <h4>Restore from Backup</h4>
      <p style={{ fontSize: 13, color: 'var(--color-muted)' }}>
        Restoring REPLACES all current data with the uploaded backup's contents (full replace, not merge).
        A safety backup of your current data is taken automatically before any changes are made.
      </p>
      <input type="file" accept=".zip" onChange={handleFileChange} />

      {preview && (
        <div className="card" style={{ marginTop: 12, background: '#f4f6f7' }}>
          <div><strong>Backup Preview</strong></div>
          <div>Created: {new Date(preview.created_at).toLocaleString()}</div>
          <div>Schema Version: {preview.schema_version}</div>
          <table style={{ marginTop: 8 }}>
            <thead><tr><th>Table</th><th>Rows</th></tr></thead>
            <tbody>
              {Object.entries(preview.tables).map(([table, count]) => (
                <tr key={table}><td>{table}</td><td>{count}</td></tr>
              ))}
            </tbody>
          </table>
          <button className="btn" style={{ marginTop: 12 }} onClick={handleRestore} disabled={restoring}>
            {restoring ? 'Restoring...' : 'Confirm Restore (Replace All Data)'}
          </button>
        </div>
      )}

      {restoreResult && (
        <div className="card" style={{ marginTop: 12, background: '#e8f5e9' }}>
          Restore completed. A safety backup of the previous data was saved as{' '}
          <strong>{restoreResult.safety_backup}</strong>.
        </div>
      )}
    </div>
  );
}

function ReportsSection() {
  const [error, setError] = useState('');
  const [groups, setGroups] = useState([]);
  const [filters, setFilters] = useState({
    from_date: '',
    to_date: '',
    group_id: '',
    payment_mode: '',
  });

  useEffect(() => {
    api.get('/groups').then(setGroups).catch(() => {});
  }, []);

  async function download(type) {
    setError('');
    const token = getToken();
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const qs = params.toString() ? `?${params.toString()}` : '';
    try {
      const res = await fetch(`${API_URL}/reports/${type}${qs}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || 'Failed to generate report');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${type}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3>Reports (CSV)</h3>
      {error && <div className="banner-error">{error}</div>}
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>From Date</label>
          <input
            type="date"
            value={filters.from_date}
            onChange={(e) => setFilters((f) => ({ ...f, from_date: e.target.value }))}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>To Date</label>
          <input
            type="date"
            value={filters.to_date}
            onChange={(e) => setFilters((f) => ({ ...f, to_date: e.target.value }))}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>Chit Group</label>
          <select
            value={filters.group_id}
            onChange={(e) => setFilters((f) => ({ ...f, group_id: e.target.value }))}
          >
            <option value="">All Groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>{g.name} ({g.group_code})</option>
            ))}
          </select>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>Payment Mode</label>
          <select
            value={filters.payment_mode}
            onChange={(e) => setFilters((f) => ({ ...f, payment_mode: e.target.value }))}
          >
            <option value="">All Modes</option>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank Transfer</option>
          </select>
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        {REPORT_TYPES.map((r) => (
          <button key={r.key} className="btn btn-secondary" onClick={() => download(r.key)}>
            {r.label}
          </button>
        ))}
        {(filters.from_date || filters.to_date || filters.group_id || filters.payment_mode) && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setFilters({ from_date: '', to_date: '', group_id: '', payment_mode: '' })}
          >
            Clear Filters
          </button>
        )}
      </div>
    </div>
  );
}

function CompanySettingsSection() {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get('/settings').then(setForm);
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    await api.put('/settings', form);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  if (!form) return null;

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3>Company Settings</h3>
      <form onSubmit={handleSave}>
        <div className="grid-2">
          <div className="field">
            <label>Company Name</label>
            <input value={form.company_name || ''} onChange={(e) => setForm((f) => ({ ...f, company_name: e.target.value }))} />
          </div>
          <div className="field">
            <label>Phone</label>
            <input value={form.company_phone || ''} onChange={(e) => setForm((f) => ({ ...f, company_phone: e.target.value }))} />
          </div>
          <div className="field">
            <label>Email</label>
            <input value={form.company_email || ''} onChange={(e) => setForm((f) => ({ ...f, company_email: e.target.value }))} />
          </div>
          <div className="field">
            <label>Default Country Code</label>
            <input value={form.default_country_code || ''} onChange={(e) => setForm((f) => ({ ...f, default_country_code: e.target.value }))} placeholder="91" />
          </div>
        </div>
        <div className="field">
          <label>Address</label>
          <textarea rows={2} value={form.company_address || ''} onChange={(e) => setForm((f) => ({ ...f, company_address: e.target.value }))} />
        </div>
        <div className="field">
          <label>Receipt Footer Note</label>
          <input value={form.receipt_footer_note || ''} onChange={(e) => setForm((f) => ({ ...f, receipt_footer_note: e.target.value }))} />
        </div>
        <button className="btn" type="submit">Save Settings</button>
        {saved && <span style={{ marginLeft: 12, color: 'var(--color-success)' }}>Saved!</span>}
      </form>
    </div>
  );
}

function WhatsAppTemplatesSection({ canEdit }) {
  const [templates, setTemplates] = useState([]);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');

  function load() {
    api.get('/message-templates').then(setTemplates);
  }

  useEffect(load, []);

  async function save(key) {
    await api.put(`/message-templates/${key}`, { text: draft });
    setEditing(null);
    load();
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3>WhatsApp Message Templates</h3>
      {templates.map((t) => (
        <div key={t.key} style={{ borderBottom: '1px solid var(--color-border)', padding: '12px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{t.label}</strong>
            {canEdit && editing !== t.key && (
              <button className="btn btn-secondary" onClick={() => { setEditing(t.key); setDraft(t.text); }}>
                Edit
              </button>
            )}
          </div>
          {editing === t.key ? (
            <div style={{ marginTop: 8 }}>
              <textarea rows={5} value={draft} onChange={(e) => setDraft(e.target.value)} style={{ width: '100%' }} />
              <div style={{ marginTop: 8 }}>
                <button className="btn" onClick={() => save(t.key)} style={{ marginRight: 8 }}>Save</button>
                <button className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: 'var(--color-muted)', margin: '8px 0 0' }}>{t.text}</pre>
          )}
        </div>
      ))}
    </div>
  );
}

function StaffSection() {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ name: '', username: '', password: '', role: 'staff' });
  const [error, setError] = useState('');

  function load() {
    api.get('/users').then(setUsers);
  }

  useEffect(load, []);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/users', form);
      setForm({ name: '', username: '', password: '', role: 'staff' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card">
      <h3>Staff Accounts</h3>
      <table style={{ marginBottom: 16 }}>
        <thead>
          <tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th></tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td>
              <td>{u.username}</td>
              <td><span className="badge">{u.role}</span></td>
              <td>{u.is_active ? 'Active' : 'Inactive'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4>Add Staff Account</h4>
      <form onSubmit={handleCreate}>
        {error && <div className="banner-error">{error}</div>}
        <div className="grid-2">
          <div className="field">
            <label>Name</label>
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
          </div>
          <div className="field">
            <label>Username</label>
            <input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} required />
          </div>
          <div className="field">
            <label>Password</label>
            <input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
          </div>
          <div className="field">
            <label>Role</label>
            <select value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
              <option value="staff">Staff</option>
              <option value="owner">Owner</option>
            </select>
          </div>
        </div>
        <button className="btn" type="submit">Create Account</button>
      </form>
    </div>
  );
}
