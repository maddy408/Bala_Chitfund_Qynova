export const PHONE_LENGTH = 10;

/**
 * Strips non-digit characters and limits phone input to at most 10 digits.
 */
export function sanitizePhoneInput(value) {
  return String(value ?? '').replace(/\D/g, '').slice(0, PHONE_LENGTH);
}

/**
 * Validates a 10-digit phone number (digits 0-9 only).
 * Returns a user-friendly error message or null when valid.
 */
export function validatePhone(value, { required = false, label = 'Phone number' } = {}) {
  if (value === null || value === undefined) {
    return required ? `${label} is required.` : null;
  }

  const trimmed = String(value).trim();
  if (trimmed === '') {
    return required ? `${label} is required.` : null;
  }

  if (/[^0-9]/.test(trimmed)) {
    return `${label} must contain only digits (0-9).`;
  }

  if (trimmed.length !== PHONE_LENGTH) {
    return `${label} must be exactly 10 digits.`;
  }

  return null;
}

/**
 * Removes unnecessary leading and trailing spaces from an email value.
 */
export function normalizeEmailInput(value) {
  return String(value ?? '').trim();
}

/**
 * Validates an email address after trimming leading/trailing spaces.
 * Returns a user-friendly error message or null when valid.
 */
export function validateEmail(value, { required = false, label = 'Email' } = {}) {
  if (value === null || value === undefined) {
    return required ? `${label} is required.` : null;
  }

  const trimmed = String(value).trim();
  if (trimmed === '') {
    return required ? `${label} is required.` : null;
  }

  if (/\s/.test(trimmed)) {
    return 'Please enter a valid email address.';
  }

  const parts = trimmed.split('@');
  if (parts.length !== 2) {
    return 'Please enter a valid email address.';
  }

  const [local, domain] = parts;
  if (!local || !domain || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return 'Please enter a valid email address.';
  }

  if (!/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) {
    return 'Please enter a valid email address.';
  }

  if (!/^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(domain)) {
    return 'Please enter a valid email address.';
  }

  return null;
}

/**
 * Handles paste into a phone input: accepts digits only and never allows > 10 digits.
 */
export function handlePhonePaste(e, currentValue, onChange) {
  e.preventDefault();
  const pasted = e.clipboardData?.getData('text') || '';
  const input = e.target;
  const current = String(currentValue ?? '');
  const start = input.selectionStart ?? current.length;
  const end = input.selectionEnd ?? start;
  const nextRaw = current.slice(0, start) + pasted + current.slice(end);
  onChange(sanitizePhoneInput(nextRaw));
}

/**
 * Handles paste into an email input: trims unnecessary leading/trailing spaces.
 */
export function handleEmailPaste(e, currentValue, onChange) {
  e.preventDefault();
  const pasted = (e.clipboardData?.getData('text') || '').trim();
  const input = e.target;
  const current = String(currentValue ?? '');
  const start = input.selectionStart ?? current.length;
  const end = input.selectionEnd ?? start;
  const nextRaw = current.slice(0, start) + pasted + current.slice(end);
  onChange(nextRaw.trim());
}

/**
 * Extracts the first displayable message from a string or backend error array.
 */
export function getFieldErrorMessage(error) {
  if (!error) return '';
  if (Array.isArray(error)) return error[0] || '';
  return String(error);
}
