# Auction Chit Fund Management System

Offline-first chit fund management app. React + Vite frontend, PHP 8.2 (no framework) + MySQL backend.

## 1. Setup

### Database
```bash
mysql -u root -p -e "CREATE DATABASE auction_chitfund_pos CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
cd backend
cp .env.example .env   # edit DB_PASSWORD, APP_KEY (long random string)
php database/migrate.php
php database/seeds/seed_owner.php <username> <password> <name>   # first Owner account only
```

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

## 2. Database Design (12 tables + schema_migrations)

| Table | Purpose |
|---|---|
| `users` | Owner/staff logins (bcrypt password hash, role) |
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

## 8. What's Scoped vs. Not Yet Built

Built and verified: auth/RBAC, members, chit groups, ticket allocation + installment scheduling, collections with
receipts, auctions with the confirmed dividend math, prize payment approval/disbursement workflow, manual
click-to-chat WhatsApp with 7 editable templates, CSV reports, company/staff settings, full backup/restore, and
offline viewing + offline collection queueing with idempotent sync.

Not implemented (flagged honestly rather than guessed at): live/real-time bidding (the brief explicitly defers this
— current auctions are staff-recorded bids); PDF export (CSV is implemented; receipts are print-to-PDF via the
browser); merge-mode restore (only full replace, by design, to avoid inventing untested conflict-resolution logic);
offline write support for modules beyond collections.
