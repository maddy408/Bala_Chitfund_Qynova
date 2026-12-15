import { useEffect, useRef, useState } from 'react';
import { API_URL } from '../../config.js';
import { formatDate } from '../../utils/format';
import { CopyIcon, MonitorIcon, RefreshIcon } from '../ThemeIcons';
import InfoCard from './InfoCard';
import SectionCard from './SectionCard';

function formatLicenseType(type) {
  if (!type) return '-';
  if (type === 'lifetime') return 'Lifetime';
  if (type === 'expiry') return 'Expiry';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function getLicenseStatusBadge(status) {
  if (!status?.license) return null;
  const raw = String(status.license.status || '').toLowerCase();
  const reason = status.status_reason;

  if (status.activated && raw === 'active') {
    return (
      <span className="badge badge-success badge-with-dot">
        <span className="badge-dot" aria-hidden="true" />
        Active
      </span>
    );
  }

  const labelMap = {
    expired: 'Expired',
    revoked: 'Revoked',
    device_not_authorized: 'Device Not Authorized',
    invalid_signature: 'Invalid Signature',
  };
  const label = labelMap[reason] || (raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Inactive');

  return (
    <span className="badge badge-danger badge-with-dot">
      <span className="badge-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

async function copyText(value) {
  if (!value) return false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to legacy copy fallback
    }
  }
  const ta = document.createElement('textarea');
  ta.value = value;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(ta);
  return copied;
}

export default function LicenseSection() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [nameInput, setNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [copiedSource, setCopiedSource] = useState('');

  const [importFile, setImportFile] = useState(null);
  const [replaceFile, setReplaceFile] = useState(null);
  const [importingMode, setImportingMode] = useState('');
  const importInputRef = useRef(null);
  const replaceInputRef = useRef(null);

  function load() {
    setLoading(true);
    fetch(`${API_URL}/license/status`)
      .then((r) => r.json())
      .then((res) => {
        if (!res.success && res.message) throw new Error(res.message);
        setStatus(res.data);
        setNameInput(res.data?.device_name || '');
        setError('');
      })
      .catch((err) => setError(err.message || 'Failed to load license status'))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function handleCopyDeviceId(source) {
    if (!status?.device_id) return;
    const ok = await copyText(status.device_id);
    if (ok) {
      setCopiedSource(source);
      setTimeout(() => setCopiedSource(''), 2000);
    }
  }

  async function saveDeviceName() {
    const trimmed = nameInput.trim();
    if (!trimmed) {
      setError('Device name cannot be empty.');
      return;
    }
    setError('');
    setNameSaved(false);
    setSavingName(true);
    try {
      const res = await fetch(`${API_URL}/license/device-name`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Could not save device name');
      }
      setStatus(json.data);
      setNameInput(json.data?.device_name || trimmed);
      setNameSaved(true);
      setTimeout(() => setNameSaved(false), 2500);
    } catch (err) {
      setError(err.message || 'Could not save device name');
    } finally {
      setSavingName(false);
    }
  }

  async function submitLicenseFile(selectedFile, mode) {
    if (!selectedFile) return;
    setError('');
    setNotice('');
    setImportingMode(mode);
    try {
      const formData = new FormData();
      formData.append('license', selectedFile);
      const res = await fetch(`${API_URL}/license/import`, { method: 'POST', body: formData });
      const json = await res.json();
      if (!json.success) throw new Error(json.message || 'License import failed');

      setImportFile(null);
      setReplaceFile(null);
      if (importInputRef.current) importInputRef.current.value = '';
      if (replaceInputRef.current) replaceInputRef.current.value = '';

      setNotice(
        mode === 'replace'
          ? 'Reissued license file applied successfully.'
          : 'License file imported successfully.'
      );
      load();
    } catch (err) {
      setError(err.message || 'Failed to import license file');
    } finally {
      setImportingMode('');
    }
  }

  const authorizedCount = status?.devices
    ? status.devices.filter((d) => d.status === 'authorized').length
    : 0;

  return (
    <SectionCard id="section-license" title="License & Device Management">
      {error && <div className="banner-error">{error}</div>}
      {notice && <div className="banner-success">{notice}</div>}

      {!status ? (
        loading ? (
          <div className="empty-state">Loading license details...</div>
        ) : (
          <div className="empty-state">
            <div>Unable to retrieve license details.</div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: 10 }}
              onClick={() => {
                setNotice('');
                load();
              }}
              disabled={loading}
            >
              <RefreshIcon size={14} />
              <span>Refresh Status</span>
            </button>
          </div>
        )
      ) : (
        <>
          {/* Subsection 1: License Overview */}
          <div className="subsection">
            <div className="subsection-header subsection-header-row">
              <h4>License Overview</h4>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setNotice('');
                  load();
                }}
                disabled={loading}
              >
                <RefreshIcon size={14} />
                <span>{loading ? 'Refreshing...' : 'Refresh Status'}</span>
              </button>
            </div>

            {status.license ? (
              <div className="license-overview-grid">
                <InfoCard
                  label="Customer Name"
                  value={status.license.customer_name}
                />
                <InfoCard
                  label="License Key"
                  value={status.license.license_key_masked}
                  mono
                />
                <InfoCard
                  label="License Type"
                  value={formatLicenseType(status.license.license_type)}
                />
                <InfoCard
                  label="License Status"
                  badge={getLicenseStatusBadge(status)}
                />
                <InfoCard
                  label="Expiry"
                  value={
                    status.license.expiry_date
                      ? formatDate(status.license.expiry_date)
                      : 'Lifetime (No Expiry)'
                  }
                />
                <InfoCard
                  label="Device Usage"
                  value={`${authorizedCount} of ${status.license.device_limit} used`}
                  sub={`${status.remaining_slots} device slot(s) remaining`}
                />
              </div>
            ) : (
              <div className="banner-warning" style={{ marginBottom: 0 }}>
                No active license file is currently installed on this device. Use License Actions below to import one.
              </div>
            )}
          </div>

          {/* Subsection 2: Device Management */}
          <div className="subsection">
            <div className="subsection-header">
              <h4>Device Management</h4>
            </div>

            <div className="card-subtle compact-form">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 4,
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: 'var(--color-text)',
                }}
              >
                <MonitorIcon size={16} />
                <span>This Device</span>
              </div>

              <div className="form-grid form-grid-2">
                <div className="field">
                  <label htmlFor="license-device-id">Device ID</label>
                  <div className="input-action-row">
                    <input
                      id="license-device-id"
                      readOnly
                      value={status.device_id || ''}
                      style={{ fontFamily: 'monospace', fontSize: 12.5 }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleCopyDeviceId('device')}
                    >
                      <CopyIcon size={14} />
                      <span>{copiedSource === 'device' ? 'Copied!' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="field-hint">
                    Share this ID with Qynova when requesting activation or adding a computer.
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="license-device-name">Device Name</label>
                  <div className="input-action-row">
                    <input
                      id="license-device-name"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="e.g. Main Office PC"
                      maxLength={100}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={saveDeviceName}
                      disabled={savingName}
                    >
                      {savingName ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                  <div className="field-hint">
                    {nameSaved ? (
                      <span style={{ color: 'var(--color-success)', fontWeight: 600 }}>
                        Device name saved.
                      </span>
                    ) : (
                      'A friendly label to help recognize this computer.'
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div
                style={{
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: 'var(--color-text)',
                  marginBottom: 8,
                }}
              >
                Authorized Devices
              </div>
              {status.devices.length === 0 ? (
                <div className="empty-state" style={{ padding: '20px 12px' }}>
                  No devices registered yet.
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Device Name</th>
                        <th>Device ID</th>
                        <th>Status</th>
                        <th>Activation Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {status.devices.map((d) => {
                        const isAuthorized = d.status === 'authorized';
                        return (
                          <tr key={d.device_id} className={d.is_this_device ? 'row-success' : undefined}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600 }}>{d.device_name || 'Unnamed Device'}</span>
                                {d.is_this_device && <span className="badge badge-success">This Device</span>}
                              </div>
                            </td>
                            <td style={{ fontFamily: 'monospace', fontSize: 12.5 }}>{d.device_id}</td>
                            <td>
                              <span
                                className={`badge badge-with-dot ${isAuthorized ? 'badge-success' : 'badge-neutral'}`}
                              >
                                <span className="badge-dot" aria-hidden="true" />
                                {isAuthorized ? 'Authorized' : d.status}
                              </span>
                            </td>
                            <td>{formatDate(d.activation_date)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Subsection 3: License Actions */}
          <div className="subsection">
            <div className="subsection-header">
              <h4>License Actions</h4>
            </div>

            <div className="license-actions-grid">
              <form
                className="action-tile compact-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitLicenseFile(importFile, 'import');
                }}
              >
                <div>
                  <h5>Import License File</h5>
                  <p>
                    Use this when activating your license for the first time or applying a renewed license file (.qlf or .json) received from Qynova.
                  </p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".qlf,.json"
                    aria-label="Choose license file to import"
                    onChange={(e) => setImportFile(e.target.files[0] || null)}
                  />
                  <div>
                    <button
                      className="btn"
                      type="submit"
                      disabled={!importFile || Boolean(importingMode)}
                    >
                      {importingMode === 'import' ? 'Importing...' : 'Import License File'}
                    </button>
                  </div>
                </div>
              </form>

              <form
                className="action-tile compact-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitLicenseFile(replaceFile, 'replace');
                }}
              >
                <div>
                  <h5>Reissue / Replace License File</h5>
                  <p>
                    Need to move to another computer, replace a damaged installation, or increase your device limit? Share your Device ID with Qynova, then upload the reissued file here.
                  </p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept=".qlf,.json"
                    aria-label="Choose reissued or replacement license file"
                    onChange={(e) => setReplaceFile(e.target.files[0] || null)}
                  />
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="btn"
                      type="submit"
                      disabled={!replaceFile || Boolean(importingMode)}
                    >
                      {importingMode === 'replace' ? 'Replacing...' : 'Replace License File'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleCopyDeviceId('actions')}
                    >
                      <CopyIcon size={14} />
                      <span>{copiedSource === 'actions' ? 'Device ID Copied!' : 'Copy Device ID'}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </>
      )}
    </SectionCard>
  );
}
