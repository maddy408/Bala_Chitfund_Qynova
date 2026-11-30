'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const API_PORT = 8973;
let phpProcess = null;
let mainWindow = null;

function backendDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'backend')
    : path.join(__dirname, '..', 'backend');
}

function frontendDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'frontend')
    : path.join(__dirname, '..', 'frontend', 'dist');
}

function phpBinary() {
  const bundled = app.isPackaged
    ? path.join(process.resourcesPath, 'php', 'php.exe')
    : path.join(__dirname, 'resources', 'php', 'php.exe');

  if (fs.existsSync(bundled)) {
    return bundled;
  }

  // Dev-mode convenience only — production packaging MUST ship a bundled
  // portable PHP (see electron/README.md) since a customer's PC cannot be
  // assumed to have PHP installed at all, let alone on PATH.
  console.warn(
    `[chit-fund] No bundled PHP found at ${bundled} — falling back to system "php" on PATH. ` +
    'This is fine for local development, but the packaged installer requires a bundled binary.'
  );
  return 'php';
}

function getOrCreateAppKey(userDataDir) {
  const keyPath = path.join(userDataDir, 'app_key.txt');
  if (fs.existsSync(keyPath)) {
    return fs.readFileSync(keyPath, 'utf8').trim();
  }
  const key = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  return key;
}

function buildPhpEnv(userDataDir) {
  return {
    ...process.env,
    DB_CONNECTION: 'sqlite',
    DB_SQLITE_PATH: path.join(userDataDir, 'database.sqlite'),
    APP_KEY: getOrCreateAppKey(userDataDir),
    APP_DEBUG: 'false',
    TOKEN_TTL_HOURS: '12',
    // Renderer and API both live on this one machine under our control —
    // there's no untrusted third-party origin to defend against here.
    CORS_ALLOWED_ORIGIN: '*',
  };
}

function runMigrationsIfNeeded(php, env, userDataDir) {
  const dbPath = path.join(userDataDir, 'database.sqlite');
  const alreadyExists = fs.existsSync(dbPath);

  execFileSync(php, [path.join(backendDir(), 'database', 'migrate.php')], {
    cwd: backendDir(),
    env,
    stdio: 'pipe',
  });

  console.log(alreadyExists ? '[chit-fund] Checked for pending migrations.' : '[chit-fund] First run: database created and migrated.');
}

function startPhpServer(env) {
  const php = phpBinary();
  const publicDir = path.join(backendDir(), 'public');
  const router = path.join(publicDir, 'router.php');

  phpProcess = spawn(php, ['-S', `127.0.0.1:${API_PORT}`, '-t', publicDir, router], {
    cwd: backendDir(),
    env,
  });

  phpProcess.stdout.on('data', (d) => console.log(`[php] ${d}`));
  phpProcess.stderr.on('data', (d) => console.log(`[php] ${d}`));
  phpProcess.on('exit', (code) => console.log(`[chit-fund] PHP server exited with code ${code}`));
}

async function waitForServer(url, attempts = 40) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const startUrl = process.env.ELECTRON_START_URL;
  if (startUrl) {
    mainWindow.loadURL(startUrl); // dev: Vite dev server
  } else {
    mainWindow.loadFile(path.join(frontendDir(), 'index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  if (!fs.existsSync(userDataDir)) fs.mkdirSync(userDataDir, { recursive: true });

  const env = buildPhpEnv(userDataDir);
  const php = phpBinary();

  try {
    runMigrationsIfNeeded(php, env, userDataDir);
  } catch (err) {
    console.error('[chit-fund] Migration failed:', err.message);
  }

  startPhpServer(env);

  const ready = await waitForServer(`http://127.0.0.1:${API_PORT}/api/license/device-id`);
  if (!ready) {
    console.error('[chit-fund] Backend did not become ready in time.');
  }

  await createWindow();
});

app.on('window-all-closed', () => {
  if (phpProcess) phpProcess.kill();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (phpProcess) phpProcess.kill();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
