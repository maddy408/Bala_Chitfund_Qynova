# Chit Fund Manager — Desktop (Electron) Shell

Wraps the existing React frontend + PHP backend as a fully offline Windows desktop app. The backend's
business logic is **unchanged** — only its database driver (MySQL → SQLite) and hosting (Apache → a PHP
process Electron spawns itself) differ from the web deployment. See `../README.md` for the backend/frontend
themselves; this file only covers the desktop-specific pieces.

## How it fits together

On launch, `main.js`:
1. Picks (or generates once, persisting it to `app_key.txt` in Electron's userData folder) a random signing
   key for auth tokens — equivalent to `APP_KEY` in the web deployment's `.env`.
2. Runs `php database/migrate.php` against a SQLite file at `<userData>/database.sqlite` (created on first run).
3. Spawns `php -S 127.0.0.1:8973 -t backend/public backend/public/router.php` as a child process, bound to
   localhost only.
4. Waits for that server to answer, then opens a `BrowserWindow` loading the built frontend
   (`frontend/dist/index.html`), which talks to `http://127.0.0.1:8973/api` — exposed to the renderer via
   `preload.js`'s `window.electronAPI.apiBaseUrl` (see `frontend/src/config.js`).
5. Kills the PHP child process when the app quits.

Nothing here ever makes an external network call. All state (database, uploaded documents, receipts, backups,
the signing key) lives under Electron's userData directory, never inside the installed program files — so
reinstalling or updating the app never touches customer data.

## Running in development

```bash
cd ../frontend && npm run build   # produces frontend/dist/ (main.js loads this directly; there's no HMR dev-server wiring yet)
cd ../electron && npm install
npm start
```

In dev mode, if no bundled PHP is found at `electron/resources/php/php.exe`, `main.js` falls back to the
`php` binary on your system `PATH` (e.g. XAMPP's). That's fine for development — **it is not fine for the
shipped installer**, since a customer's PC cannot be assumed to have PHP installed at all. You'll see a
console warning if this fallback is in effect.

**Verified working** (this exact flow was run and checked end-to-end): first launch creates the SQLite DB and
an `app_key.txt`; the API responds; a real Qynova license file imports and activates successfully; the first
owner account can be created and logged in; killing and relaunching the app preserves all of that (license,
owner account, login) with no data loss.

## Building the Windows installer

1. **Get a portable PHP build** — download the **NTS (non-thread-safe), x64, VS16** zip for PHP 8.2 from
   <https://windows.php.net/download/> (exact available versions rotate, which is why this isn't scripted to
   a fixed URL) and extract it to `electron/resources/php/`, so `electron/resources/php/php.exe` exists.
   Make sure its `php.ini` (or a `php.ini` you place next to it) enables the `sodium` and `pdo_sqlite`
   extensions — both are required and both ship with the standard Windows builds, just sometimes commented
   out by default; uncomment their `extension=` lines.
2. Build the frontend: `cd ../frontend && npm run build`.
3. From here: `npm run dist` — produces an NSIS installer under `electron/dist-installer/`.

The installer bundles the backend's PHP source, the built frontend, and the portable PHP runtime; it does
**not** bundle a database — that's created fresh (and migrated) on the customer's machine on first launch,
per the flow above.

## Fixed port

The backend listens on `127.0.0.1:8973`, hardcoded in both `main.js` and `preload.js`. If that port is ever
taken on a customer's machine, `main.js`'s `spawn()` call will fail — there's no retry/fallback port logic
yet. Low risk for a single-purpose desktop app, but worth knowing before deploying broadly.
