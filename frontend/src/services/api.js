import { cacheGet, cachePut } from '../offline/db';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost/pos/chit-fund/backend/public/api';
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

async function request(path, { method = 'GET', body } = {}) {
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
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Offline (or unreachable): GET requests fall back to the last cached
    // response so previously-synced data stays viewable without a connection.
    if (method === 'GET') {
      const cached = await cacheGet(path);
      if (cached !== null) {
        return cached;
      }
    }
    throw new ApiError('You appear to be offline and this data is not available locally.', 0, null);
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
  }

  return payload.data;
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
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  delete: (path) => request(path, { method: 'DELETE' }),
};
