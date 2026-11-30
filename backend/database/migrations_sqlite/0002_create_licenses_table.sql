-- Mirrors the signed license file imported from the Qynova license generator.
-- A new file import replaces this row's contents entirely (full reissue, no
-- incremental patching) — see backend/app/Services/LicenseService.php.
CREATE TABLE IF NOT EXISTS licenses (
    id INTEGER PRIMARY KEY,
    customer_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    license_key_identifier TEXT NOT NULL,
    license_type TEXT NOT NULL CHECK (license_type IN ('lifetime', 'expiry')),
    device_limit INTEGER NOT NULL DEFAULT 3,
    expiry_date TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
    signature_verified INTEGER NOT NULL DEFAULT 0,
    raw_payload_json TEXT NOT NULL,
    activated_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_validated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
