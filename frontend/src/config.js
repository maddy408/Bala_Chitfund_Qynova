// Under Electron, preload.js exposes the backend's actual local address —
// always prefer it over the Vite-time env var, which is only a fallback for
// the browser/XAMPP deployment where the backend's URL is fixed at build time.
export const API_URL =
  (typeof window !== 'undefined' && window.electronAPI?.apiBaseUrl) ||
  import.meta.env.VITE_API_URL ||
  'http://localhost/pos/chit-fund/backend/public/api';
