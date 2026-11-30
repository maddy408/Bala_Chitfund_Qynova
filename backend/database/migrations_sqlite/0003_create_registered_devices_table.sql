-- This machine's own device identity (one row, almost always) plus a record
-- of what the currently-imported license file authorized, for the License &
-- Device Management screen. Enforcement of "max 3 devices" happens at the
-- Qynova generator (which devices get signed in) — this table just reflects
-- that signed state locally; see the honest limitations note in the README.
CREATE TABLE IF NOT EXISTS registered_devices (
    id INTEGER PRIMARY KEY,
    license_id INTEGER NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
    device_registration_id TEXT NOT NULL,
    device_name TEXT,
    is_this_device INTEGER NOT NULL DEFAULT 0,
    activation_status TEXT NOT NULL DEFAULT 'authorized' CHECK (activation_status IN ('authorized', 'replaced')),
    activation_date TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (license_id, device_registration_id)
);
