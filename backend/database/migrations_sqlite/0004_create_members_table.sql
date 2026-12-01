CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY,
    member_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    alt_phone TEXT,
    email TEXT,
    address TEXT,
    id_proof_type TEXT,
    id_proof_number TEXT,
    nominee_name TEXT,
    nominee_relation TEXT,
    nominee_phone TEXT,
    guarantor_name TEXT,
    guarantor_phone TEXT,
    guarantor_address TEXT,
    photo_path TEXT,
    documents_json TEXT,
    notes TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    client_uuid TEXT UNIQUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_members_phone ON members (phone);
CREATE INDEX IF NOT EXISTS idx_members_name ON members (name);
