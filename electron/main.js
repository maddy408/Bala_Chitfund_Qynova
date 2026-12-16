'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const API_PORT = 8973;
let phpProcess = null;
let mainWindow = null;

// Without this, launching the app a second time (e.g. double-clicking the
// icon again while it's already open) starts a SECOND, fully independent
// instance that fights the first over the same SQLite file and the same
// fixed API_PORT - whichever PHP server loses the port bind leaves that
// window's API calls hanging/failing with no visible error, which is
// indistinguishable from a blank/broken screen.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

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

  const phpLogPath = path.join(app.getPath('userData'), 'php-stderr.log');
  let phpOutput = '';

  phpProcess = spawn(php, ['-S', `127.0.0.1:${API_PORT}`, '-t', publicDir, router], {
    cwd: backendDir(),
    env,
  });

  // spawn() itself throwing (e.g. the exe is missing/blocked) only surfaces
  // as an 'error' event, not a thrown exception - without this listener an
  // unhandled 'error' event crashes the whole main process silently.
  phpProcess.on('error', (err) => {
    phpOutput += `\n[spawn error] ${err.message}`;
    fs.appendFileSync(phpLogPath, `${new Date().toISOString()} SPAWN_ERROR ${err.message}\n`);
  });
  phpProcess.stdout.on('data', (d) => { phpOutput += d; console.log(`[php] ${d}`); });
  phpProcess.stderr.on('data', (d) => {
    phpOutput += d;
    console.log(`[php] ${d}`);
    fs.appendFileSync(phpLogPath, `${new Date().toISOString()} ${d}`);
  });
  phpProcess.on('exit', (code) => console.log(`[chit-fund] PHP server exited with code ${code}`));

  return () => phpOutput; // lets the caller inspect whatever was captured so far
}

/**
 * The single most common reason this starts fine on a dev machine but not on
 * a fresh customer PC: the bundled PHP binary is a native Windows build that
 * needs the Microsoft Visual C++ Redistributable (x64) - which a dev machine
 * usually already has from XAMPP/Node/etc., but a bare Windows install may not.
 * When that's missing, php.exe exits near-instantly with no useful stdout, so
 * this is a best-effort heuristic, not a certain diagnosis.
 */
function looksLikeMissingVcRedist(phpOutput) {
  const text = phpOutput.toLowerCase();
  return (
    text.includes('0xc0000135') || // STATUS_DLL_NOT_FOUND
    text.includes('vcruntime') ||
    text.includes('msvcp') ||
    text === '' // exited with zero output at all = classic missing-DLL silent crash
  );
}

function showStartupError(detail) {
  const errorWindow = new BrowserWindow({ width: 760, height: 560 });
  const vcHint = looksLikeMissingVcRedist(detail)
    ? `<p><strong>Most likely cause:</strong> this PC is missing the Microsoft Visual C++ Redistributable (x64),
       which the bundled PHP runtime needs. Install it from
       <code>https://aka.ms/vs/17/release/vc_redist.x64.exe</code> and restart Chit Fund Manager.</p>`
    : '';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Chit Fund Manager - Startup Error</title>
    <style>body{font-family:Segoe UI,sans-serif;padding:32px;background:#fff8f8;color:#333}
    h1{color:#c0392b;font-size:20px}code{background:#eee;padding:2px 6px;border-radius:4px}
    pre{background:#f4f4f4;padding:12px;border-radius:6px;white-space:pre-wrap;max-height:200px;overflow:auto;font-size:12px}</style>
    </head><body>
    <h1>Chit Fund Manager could not start its local backend</h1>
    <p>The app's internal server did not respond in time. This means the application cannot work at all on
    this PC yet - it is not a login or license problem.</p>
    ${vcHint}
    <p>If that doesn't fix it, please send this log to support:</p>
    <pre>${(detail || '(no output captured)').replace(/</g, '&lt;')}</pre>
    </body></html>`;
  errorWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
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

  // Windows GUI-subsystem console output isn't reliably captured when this
  // process is launched from a script, so diagnostics write straight to a
  // file instead of relying on console.log reaching anyone's terminal.
  const debugLogPath = path.join(app.getPath('userData'), 'renderer-debug.log');
  const logLine = (line) => fs.appendFileSync(debugLogPath, `${new Date().toISOString()} ${line}\n`);

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    logLine(`FAIL_LOAD url=${url} desc="${desc}" code=${code}`);
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    logLine(`RENDER_PROCESS_GONE reason=${details.reason} exitCode=${details.exitCode}`);
  });
  mainWindow.webContents.on('unresponsive', () => {
    logLine('RENDERER_UNRESPONSIVE');
  });
  mainWindow.webContents.on('console-message', (_e, level, message) => {
    logLine(`CONSOLE[${level}] ${message}`);
  });
  mainWindow.webContents.on('did-finish-load', async () => {
    try {
      const rootLength = await mainWindow.webContents.executeJavaScript(
        'document.getElementById("root")?.innerHTML.length ?? -1'
      );
      logLine(`FINISH_LOAD root_innerHTML_length=${rootLength}`);
    } catch (err) {
      logLine(`FINISH_LOAD_INSPECT_ERROR ${err.message}`);
    }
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

  let migrationError = null;
  try {
    runMigrationsIfNeeded(php, env, userDataDir);
  } catch (err) {
    migrationError = err.message;
    console.error('[chit-fund] Migration failed:', err.message);
  }

  const getPhpOutput = startPhpServer(env);

  const ready = await waitForServer(`http://127.0.0.1:${API_PORT}/api/license/device-id`);
  if (!ready) {
    console.error('[chit-fund] Backend did not become ready in time.');
    const detail = [migrationError, getPhpOutput()].filter(Boolean).join('\n');
    showStartupError(detail);
    return;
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
