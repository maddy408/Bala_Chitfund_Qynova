'use strict';

const { contextBridge } = require('electron');

// Fixed to match main.js's API_PORT. Exposed so the renderer never has to
// guess/hardcode the backend's address — see frontend/src/services/api.js.
contextBridge.exposeInMainWorld('electronAPI', {
  apiBaseUrl: 'http://127.0.0.1:8973/api',
  isElectron: true,
});
