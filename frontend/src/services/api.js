import { cacheGetEntry, cachePut } from '../offline/db';
import { resolveOfflineGet } from '../offline/localQuery';
import { API_URL } from '../config.js';
import { getCurrentLang, translate } from '../context/LanguageContext';

const TOKEN_KEY = 'chitfund_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request(path, { method = 'GET', body, withMeta = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Offline (or unreachable): GET requests fall back to synthesized/cached
    // responses so previously-synced data stays viewable without a connection.
    if (method === 'GET') {
      const synthesized = await resolveOfflineGet(path);
      if (synthesized !== null) {
        return withMeta
          ? { data: synthesized.data, fromCache: true, cachedAt: synthesized.cachedAt }
          : synthesized.data;
      }
      const cached = await cacheGetEntry(path);
      if (cached !== null) {
        return withMeta
          ? { data: cached.data, fromCache: true, cachedAt: cached.cachedAt }
          : cached.data;
      }
      throw new ApiError(
        translate(getCurrentLang(), 'validation.offlineReadError'),
        0,
        null
      );
    }
    throw new ApiError(
      translate(getCurrentLang(), 'validation.offlineWriteError'),
      0,
      null
    );
  }

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401) {
      setToken(null);
    }
    throw new ApiError(payload.message || 'Request failed', response.status, payload.errors || null);
  }

  if (method === 'GET') {
    cachePut(path, payload.data);
  } else {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('chitfund:data-changed', { detail: { method, path } }));
    }
  }

  return withMeta
    ? { data: payload.data, fromCache: false, cachedAt: null }
    : payload.data;
}

export class ApiError extends Error {
  constructor(message, status, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export const api = {
  get: (path) => request(path),
  getWithMeta: (path) => request(path, { withMeta: true }),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  delete: (path, body) => request(path, { method: 'DELETE', body }),
};
