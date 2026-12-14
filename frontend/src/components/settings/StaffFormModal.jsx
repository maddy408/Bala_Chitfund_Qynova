import { useState } from 'react';
import Modal from '../Modal';
import { api, ApiError } from '../../services/api';
import { isOfflineId, queueStaffCreate, saveStaffOfflineEdit } from '../../offline/sync';
import { getFieldErrorMessage } from '../../utils/validation';

export default function StaffFormModal({ staff, isSelf = false, onClose, onSaved }) {
  const isEdit = Boolean(staff);
  const [form, setForm] = useState({
    name: staff?.name || '',
    username: staff?.username || '',
    password: '',
    role: staff?.role || 'staff',
    is_active: staff ? String(Number(staff.is_active) ? 1 : 0) : '1',
  });
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function validateClient(next) {
    const nextErrors = {};
    if (!next.name.trim()) {
      nextErrors.name = 'Full name is required.';
    } else if (next.name.trim().length > 100) {
      nextErrors.name = 'Full name must be 100 characters or fewer.';
    }

    if (!isEdit) {
      if (!next.username.trim()) {
        nextErrors.username = 'Username is required.';
      } else if (next.username.trim().length > 50) {
        nextErrors.username = 'Username must be 50 characters or fewer.';
      }
    }

    if (!isEdit && !next.password) {
      nextErrors.password = 'Password is required.';
    } else if (next.password && next.password.length < 6) {
      nextErrors.password = 'Password must be at least 6 characters.';
    }

    return nextErrors;
  }

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBannerError('');

    const clientErrors = validateClient(form);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    const editPayload = isEdit
      ? {
          name: form.name.trim(),
          role: form.role,
          is_active: isSelf ? 1 : Number(form.is_active),
          ...(staff.email ? { email: staff.email } : {}),
          ...(staff.phone ? { phone: staff.phone } : {}),
          ...(form.password ? { password: form.password } : {}),
        }
      : {
          name: form.name.trim(),
          username: form.username.trim(),
          password: form.password,
          role: form.role,
        };
    const offlineOnly = (isEdit && isOfflineId(staff.id)) || (typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      if (offlineOnly) {
        if (isEdit) await saveStaffOfflineEdit(staff, editPayload);
        else await queueStaffCreate(editPayload);
        onSaved();
        return;
      }
      if (isEdit) {
        await api.put(`/users/${staff.id}`, editPayload);
      } else {
        await api.post('/users', editPayload);
      }
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        if (isEdit) await saveStaffOfflineEdit(staff, editPayload);
        else await queueStaffCreate(editPayload);
        onSaved();
        return;
      }
      if (err.errors) setErrors(err.errors);
      setBannerError(err.message || 'Could not save staff account.');
    } finally {
      setSubmitting(false);
    }
  }

  const nameError = getFieldErrorMessage(errors.name);
  const usernameError = getFieldErrorMessage(errors.username);
  const passwordError = getFieldErrorMessage(errors.password);
  const roleError = getFieldErrorMessage(errors.role);

  return (
    <Modal title={isEdit ? 'Edit Staff Account' : 'Add Staff Account'} onClose={onClose} width={480}>
      <form className="modal-form compact-form" onSubmit={handleSubmit} noValidate>
        <div className="form-fields">
          {bannerError && <div className="banner-error">{bannerError}</div>}

          <div className={`field${nameError ? ' has-error' : ''}`}>
            <label htmlFor="staff-name">Full Name *</label>
            <input
              id="staff-name"
              value={form.name}
              onChange={(e) => updateField('name', e.target.value)}
              placeholder="e.g. Rajesh Kumar"
              maxLength={100}
              autoFocus
            />
            {nameError && <div className="error">{nameError}</div>}
          </div>

          <div className="form-grid form-grid-2">
            <div className={`field${usernameError ? ' has-error' : ''}`}>
              <label htmlFor="staff-username">Username *</label>
              <input
                id="staff-username"
                value={form.username}
                onChange={(e) => updateField('username', e.target.value)}
                placeholder="e.g. rajesh"
                maxLength={50}
                disabled={isEdit}
              />
              {isEdit && <div className="field-hint">Username cannot be changed after creation.</div>}
              {usernameError && <div className="error">{usernameError}</div>}
            </div>

            <div className={`field${roleError ? ' has-error' : ''}`}>
              <label htmlFor="staff-role">Role *</label>
              <select
                id="staff-role"
                value={form.role}
                onChange={(e) => updateField('role', e.target.value)}
              >
                <option value="staff">Staff</option>
                <option value="owner">Owner</option>
              </select>
              {roleError && <div className="error">{roleError}</div>}
            </div>
          </div>

          <div className={`field${passwordError ? ' has-error' : ''}`}>
            <label htmlFor="staff-password">
              {isEdit ? 'New Password (optional)' : 'Password *'}
            </label>
            <input
              id="staff-password"
              type="password"
              value={form.password}
              onChange={(e) => updateField('password', e.target.value)}
              placeholder={isEdit ? 'Leave blank to keep current password' : 'Minimum 6 characters'}
            />
            {passwordError && <div className="error">{passwordError}</div>}
          </div>

          {isEdit && (
            <div className="field">
              <label htmlFor="staff-status">Account Status</label>
              <select
                id="staff-status"
                value={form.is_active}
                onChange={(e) => updateField('is_active', e.target.value)}
                disabled={isSelf}
              >
                <option value="1">Active (can sign in)</option>
                <option value="0">Inactive (blocked from signing in)</option>
              </select>
              {isSelf && (
                <div className="field-hint">You cannot deactivate your own account while signed in.</div>
              )}
            </div>
          )}

          <div className="field-hint">
            Staff can manage members, collections, and auctions. Owners also manage company settings, staff accounts, licensing, and backups.
          </div>
        </div>

        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={submitting}>
            {submitting ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Account'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
