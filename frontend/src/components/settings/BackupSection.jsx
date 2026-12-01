import { useEffect, useState } from 'react';
import { api, getToken } from '../../services/api';
import { API_URL } from '../../config.js';
import { DatabaseIcon, DownloadIcon, PlusIcon } from '../ThemeIcons';
import { TrashIcon } from '../ActionIcons';
import SectionCard from './SectionCard';
import ConfirmDialog from '../ConfirmDialog';

export default function BackupSection() {
  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState(null);
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);

  function load() {
    setLoading(true);
    api
      .get('/backups')
      .then((rows) => {
        setBackups(rows);
        setError('');
      })
      .catch((err) => setError(err.message || 'Failed to load backups'))
      .finally(() => setLoading(false));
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
    if (
      !window.confirm(
        'This will REPLACE ALL current data with the contents of this backup. A safety backup of the current data will be taken automatically first. Continue?'
      )
    ) {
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

  async function executeDeleteBackup(reason) {
    if (!deleteTarget) return;
    await api.delete(`/backups/${encodeURIComponent(deleteTarget.filename)}`, { reason });
    setBannerSuccess(`Backup "${deleteTarget.filename}" was deleted.`);
    setDeleteTarget(null);
    load();
  }

  return (
    <SectionCard
      id="section-backup"
      title="Backup & Restore"
      description="Create local backups of your data or restore from a saved backup file."
      icon={DatabaseIcon}
      action={
        <button
          type="button"
          className="btn btn-on-header"
          onClick={handleCreateBackup}
          disabled={creating}
        >
          <PlusIcon size={15} />
          <span>{creating ? 'Creating...' : 'Create Backup'}</span>
        </button>
      }
    >
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      <div className="subsection">
        <div className="subsection-header">
          <h4>Backup History</h4>
          <p>Download a copy of any saved backup file for safekeeping.</p>
        </div>

        {loading ? (
          <div className="empty-state">Loading backups...</div>
        ) : backups.length === 0 ? (
          <div className="empty-state">No backups yet. Click Create Backup above to save your first backup.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Type</th>
                  <th>Created</th>
                  <th>Size</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.filename}>
                    <td style={{ fontWeight: 500 }}>{b.filename}</td>
                    <td>
                      <span className="badge">{b.label}</span>
                    </td>
                    <td>{new Date(b.created_at).toLocaleString()}</td>
                    <td>{(b.size / 1024).toFixed(1)} KB</td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title="Download Backup"
                          aria-label={`Download ${b.filename}`}
                          onClick={() => handleDownload(b.filename)}
                        >
                          <DownloadIcon size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          title="Delete Backup"
                          aria-label={`Delete ${b.filename}`}
                          onClick={() => setDeleteTarget(b)}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="subsection">
        <div className="subsection-header">
          <h4>Restore from Backup</h4>
          <p>
            Restoring replaces all current data with the backup file contents. A safety backup of your current data is saved automatically first.
          </p>
        </div>

        <div className="compact-form" style={{ maxWidth: 480 }}>
          <input
            type="file"
            accept=".zip"
            aria-label="Choose backup zip file"
            onChange={handleFileChange}
          />
        </div>

        {preview && (
          <div className="card card-subtle">
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Backup Preview</div>
            <div style={{ fontSize: 13, color: 'var(--color-muted)', marginBottom: 10 }}>
              Created: {new Date(preview.created_at).toLocaleString()} · Schema Version: {preview.schema_version}
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Data Table</th>
                    <th>Records</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(preview.tables).map(([table, count]) => (
                    <tr key={table}>
                      <td>{table}</td>
                      <td>{count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 12 }}>
              <button type="button" className="btn" onClick={handleRestore} disabled={restoring}>
                {restoring ? 'Restoring...' : 'Confirm Restore (Replace All Data)'}
              </button>
            </div>
          </div>
        )}

        {restoreResult && (
          <div className="banner-success" style={{ marginBottom: 0 }}>
            Restore completed. A safety backup of the previous data was saved as{' '}
            <strong>{restoreResult.safety_backup}</strong>.
          </div>
        )}
      </div>

      {deleteTarget && (
        <ConfirmDialog
          title="Delete Backup File"
          message={`Permanently delete backup archive "${deleteTarget.filename}" (${(deleteTarget.size / 1024).toFixed(1)} KB)?`}
          confirmLabel="Delete Backup"
          onConfirm={executeDeleteBackup}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </SectionCard>
  );
}
