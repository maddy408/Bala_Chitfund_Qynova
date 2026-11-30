// Placeholder service worker. Full offline caching + outbox sync lands in Phase 8.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', () => self.clients.claim());
