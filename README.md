# Auction Chit Fund Management System

Offline-first chit fund management app. React + Vite frontend, PHP 8.2 (no framework) backend that runs against
**either** MySQL (the original web/XAMPP deployment) **or** SQLite (the offline Electron desktop deployment —
see `electron/README.md` and `qynova-license-generator/README.md` for that side of things). The backend's
business logic is identical either way; see §9 for how that portability actually works.

## 1. Setup (MySQL / web deployment)

### Database
```bash
mysql -u root -p -e "CREATE DATABASE auction_chitfund_pos CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
cd backend
cp .env.example .env   # edit DB_PASSWORD, APP_KEY (long random string)
php database/migrate.php
php database/seeds/seed_owner.php <username> <password> <name>   # first Owner account only
```

For the SQLite/Electron deployment instead, see `electron/README.md` — migrations, the owner account, and the
database file itself are all handled automatically by `electron/main.js` on first launch; there is no manual
step here for that path. That deployment also requires activating a Qynova license before first use (§9).

### Backend
Serve `backend/public/` via Apache/XAMPP (`.htaccess` included), or any PHP 8.2+ web server pointed at that directory.
No Composer packages are required — a small built-in autoloader handles `App\` classes.

### Frontend
```bash
cd frontend
cp .env.example .env   # set VITE_API_URL to your backend's /api URL
npm install
npm run dev
```

## 2. Database Design (14 tables + schema_migrations)

| Table | Purpose |
|---|---|
| `users` | Owner/staff logins (bcrypt password hash, role) |
| `licenses` | The currently-imported, signature-verified Qynova license (one row — see §9) |
| `registered_devices` | Devices authorized by that license, and which one is "this" installation |
| `members` | Member master data incl. nominee/guarantor/KYC fields |
| `chit_groups` | Group configuration (chit value, ticket count, duration, monthly installment) |
| `group_tickets` | One row per allocated ticket (member ↔ group), `status`: active / won / completed |
| `installments` | Per-ticket monthly schedule, auto-generated on ticket allocation |
| `auctions` | Auction schedule + finalized result (discount, dividend/ticket, prize amount) |
| `auction_bids` | Individual bids recorded against an auction |
| `payments` | Both collections and prize disbursements (`payment_type`), with receipt numbers |
| `dividends` | Frozen per-ticket dividend allocation for a finalized auction |
| `message_logs` | WhatsApp messages staff opened (never auto-sent) |
| `audit_logs` | Who did what, when, on which record |
| `app_settings` | Company info, receipt footer, WhatsApp template overrides (key/value) |

All money columns are `DECIMAL`. Offline-created rows (`members`, `group_tickets`, `payments`, `auction_bids`) carry a
unique `client_uuid` for idempotent sync. Soft-delete via `is_active`/`status` columns — financial rows are never
hard-deleted.

## 3. Business Rules Implemented

- **Dividend split**: on auction finalization, the entire winning discount is divided by the group's full
  `ticket_count` and credited to **every allocated ticket, including the winner's own ticket**
  (`AuctionService::finalize`, `backend/app/Services/AuctionService.php`). A member holding multiple tickets gets
  multiple shares automatically, because the split is applied per ticket row.
- **No commission deduction** — `chit_groups.commission_percent` exists (configurable) but is never subtracted from
  the dividend math, per the confirmed rule.
- **Permanent exclusion**: a winning ticket's `status` flips to `won`; every later auction's eligible-bidder query
  filters to `status = 'active'` only, so a won ticket can never bid again in that group.
- **Independence across groups**: exclusion is scoped by `group_ticket_id`, so winning in one group never touches a
  member's tickets in any other group.
- **Installments continue after winning** — installment schedules are generated once at ticket allocation and are
  never altered by an auction win.
- **Finalized auctions are frozen** — `finalize()` can only run once per auction (`status` guard); dividends and the
  discount/prize amounts are never recalculated afterward, even if settings change later.
- **Prize payment is a separate action from auction winning** — finalizing an auction only *computes* `prize_amount`;
  actual disbursement requires a distinct owner **approval** step and then a **disburse** step, each with its own
  timestamp/actor (`auctions.prize_approved_at/by` vs. the `payments` row's own `created_at`).
- **WhatsApp reminders never trust client-supplied amounts** — the backend always recomputes the real remaining
  balance from the installment row, and refuses to generate a reminder for an installment whose `status = 'paid'`.

## 4. API

All endpoints are under `/api`, JSON in/out, `Authorization: Bearer <token>` (stateless signed token, see
`app/Core/Token.php`). See `backend/routes/api.php` for the full route table — it's a single readable file, grouped
by module (auth, dashboard, members, groups, tickets, installments, payments, auctions, prize-payments, reports,
message-templates, settings/users, backups).

Role gate: routes with `$ownerOnly` middleware (prize approval, settings, users, backups) require `role = owner`.

## 5. Offline Sync

- **Viewing offline**: every successful GET response is cached into IndexedDB (`frontend/src/offline/db.js`). If a
  later GET fails (no network), the last cached payload for that exact path is served instead, so members, groups,
  due installments, etc. stay visible offline.
- **Writing offline**: collection payments made while offline are queued into an IndexedDB "outbox"
  (`frontend/src/offline/sync.js`) with a generated `client_uuid`, instead of failing. The topbar shows a
  **"N Pending Sync"** badge. On the browser's `online` event (and on next page load while online), the outbox is
  flushed one entry at a time via the normal `/payments` endpoint.
- **Duplicate-safe retries**: the backend's `payments`, `members`, `group_tickets` and `auction_bids` tables all have
  a unique `client_uuid` column. If the same queued entry is synced twice (e.g. a retry after a flaky connection),
  the service layer looks up the existing row by `client_uuid` and returns it instead of inserting a second time.
- **Scope**: offline write support currently covers collection payments (the explicit example in the brief). Other
  mutations (allocating tickets, recording bids, etc.) require connectivity today; the same `client_uuid` +
  outbox pattern is in place and ready to extend to those if needed.

## 6. Backup / Restore Format

- **Create** (`POST /api/backups`, owner only): dumps all 13 tables to `data/<table>.json` inside a ZIP, copies
  `storage/documents` and `storage/receipts`, and writes `metadata.json` (app version, schema version, format
  version, per-table row counts, label). Saved under `backend/storage/backups/`.
- **History**: `GET /api/backups` lists every ZIP in that folder by reading each one's `metadata.json` — no separate
  database table needed.
- **Restore** (`POST /api/backups/restore`, owner only, **full replace only — no merge mode**):
  1. Validates the uploaded ZIP's `metadata.json` and required table files (`preview()` — safe, makes no changes).
  2. Takes an automatic **safety backup of the current database first**.
  3. Inside one transaction: `DELETE`s every row of each application table (not `TRUNCATE`, which is DDL and would
     silently break transaction atomicity in MySQL) and re-inserts the backup's rows with their **original IDs**
     preserved, then resets each table's `AUTO_INCREMENT` after the transaction commits.
  4. Requires `confirm=REPLACE` in the request — without it, the endpoint explains what would happen and makes no
     changes.
- Verified end-to-end: backup → download → re-upload → restore reproduces an identical dashboard, and the owner's
  password/login survive the round trip intact.

## 7. User Instructions (quick start)

1. Log in with the Owner account created by `seed_owner.php`.
2. **Members** → add members (phone required; nominee/guarantor optional).
3. **Chit Groups** → create a group (chit value, ticket count, duration, monthly installment, start date). Open the
   group → **Allocate Ticket** to assign members to tickets — this auto-generates that ticket's full installment
   schedule.
4. **Collections** → due/overdue installments are listed; **Collect** records a payment (partial allowed) and
   generates a printable receipt; **Remind** opens a prefilled WhatsApp message for the real outstanding balance.
5. **Auctions** → schedule an auction for a group's month, record each participating ticket's bid (the discount it
   offers), then **Finalize** by picking the winning bid — dividends are computed and locked in immediately.
6. **Prize Payments** → the owner **Approves** the finalized auction's payout, then any staff member **Disburses**
   it (actual amount/mode/date/reference + verification notes).
7. **Reports & Settings** → CSV reports, company details, WhatsApp template text, staff accounts (owner only), and
   **Backup & Restore** (owner only).

## 9. Offline License Management (Qynova)

Three pieces work together, fully offline, with no cloud licensing server at any point:

- **`qynova-license-generator/`** — an admin-only Node.js CLI (zero npm dependencies: only `node:crypto` and
  `node:sqlite`). Generates an Ed25519 keypair once; the private key never leaves that tool. Issues signed
  `.qlf` license files per customer, each listing up to `max_devices` (default 3) pre-authorized device IDs.
  See its own README for the full command reference and **its "Honest limitations" section — read that before
  promising anything to a customer about this being tamper-proof.**
- **`backend/app/Config/License.php`** embeds only the Ed25519 **public** key, baked into the app at build
  time. `backend/app/Services/LicenseService.php` verifies every license file's signature using PHP's `sodium`
  extension (`sodium_crypto_sign_verify_detached`) — confirmed interoperable with Node-generated signatures by
  direct testing, including a Unicode-customer-name edge case that would have broken a naive
  decode-then-re-encode verification approach (the file instead carries the exact signed bytes as base64,
  specifically to avoid that whole bug class — see the generator's `crypto.js` for why).
- **`LicenseMiddleware`** gates every business API route (members, groups, payments, everything) behind a
  fresh local check on each request: signature still valid, status `active`, not expired, and *this specific
  device* present in the license's authorized list. No network call, ever — purely local SQLite/MySQL reads.

**Activation flow** (no login exists yet at this point): app shows a generated Device ID (a persisted random
UUID — explicitly *not* a hardware fingerprint; see the limitations note) → customer sends it to Qynova →
Qynova's generator issues a `.qlf` file listing that device → customer imports it via the activation screen →
*only then* does `POST /api/setup/create-owner` become available to create the first Owner account.

**Verified scenarios** (actually run, not just reasoned about): first activation; a device correctly rejected
when it isn't in the file's authorized list; a tampered payload (re-encoded after signing) correctly rejected;
an expired license correctly rejected at import; a file with more devices than its own stated `max_devices`
correctly rejected (defense in depth — the generator itself also refuses to create such a file, so this
checks what happens if that ever fails); device replacement reissuing a file that drops the old device;
and — run against a real launched Electron process, not simulated — first launch creating the SQLite DB and a
persisted signing key, full activation, owner creation, login, and all of that surviving a kill-and-relaunch
of the app with zero data loss.

**The Windows installer was built and verified against the real packaged binary**, not just the dev-mode
fallback: a genuine PHP 8.2.36 NTS build was downloaded, given a minimal `php.ini` enabling `pdo_sqlite` +
`sodium` + `mbstring`, and bundled via `electron-builder` into an NSIS installer. The **unpacked packaged
app** (`resources/php/php.exe`, `resources/backend`, `resources/frontend` — exactly what ships) was then
launched directly and run through the full activation → owner-setup → login flow successfully.

**Multi-device test, across four genuinely separate app instances** (no second physical PC was available, so
each instance used Electron's `--user-data-dir` switch to get its own fully independent database and signing
key — architecturally identical to a separate machine, since device identity here is a persisted per-install
ID, not a hardware fingerprint, exactly as documented in the "honest limitations" note above):

| Device | Action | Result |
|---|---|---|
| Instance 1 | Activate (1st device on a 3-device license) | ✅ activated |
| Instance 2 | Add to license, import | ✅ activated, `remaining_slots: 1` |
| Instance 3 | Add to license, import | ✅ activated, `remaining_slots: 0` |
| Generator | Try adding a 4th device to the now-full license | ❌ refused at the source: *"Device limit reached (3/3)"* |
| Instance 4 (brand new) | Import the still-3-device license file | ❌ refused by the app: *"This device is not authorized on this license"*, `status.activated` stays `false` |

**Important finding from that test, worth knowing before this gets sold as a 3-PC feature**: each of the 3
authorized devices keeps its **own completely separate local SQLite database**. The license lets a business
run the app on up to 3 machines, but it does not make those machines share live data — there is no built-in
sync of members/groups/collections/etc. *between* devices (only the single-device offline outbox described in
§5, which syncs a device with its *own* earlier offline writes, not with another device). If a customer wants
shared data across their 3 authorized PCs, that's a separate feature this system does not provide today.

## 10. What's Scoped vs. Not Yet Built

Built and verified: auth/RBAC, members, chit groups, ticket allocation + installment scheduling, collections with
receipts, auctions with the confirmed dividend math, prize payment approval/disbursement workflow, manual
click-to-chat WhatsApp with 7 editable templates, CSV reports, company/staff settings, full backup/restore,
offline viewing + offline collection queueing with idempotent sync, the full offline license/device activation
system described in §9, and a working Windows installer (unsigned — see below) verified against four independent
app instances covering the 3-device cap and its rejection paths.

Not implemented (flagged honestly rather than guessed at): live/real-time bidding (the brief explicitly defers this
— current auctions are staff-recorded bids); PDF export (CSV is implemented; receipts are print-to-PDF via the
browser); merge-mode restore (only full replace, by design, to avoid inventing untested conflict-resolution logic);
offline write support for modules beyond collections; code-signing the installer (needs a paid certificate, not a
code change); and **data sync between a license's multiple authorized devices** (§9) — each stays fully
independent, which is worth setting expectations on before describing this as "3 PCs working together."
