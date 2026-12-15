CREATE TABLE IF NOT EXISTS bank_accounts (
    id INTEGER PRIMARY KEY,
    account_holder_name TEXT NOT NULL,
    bank_name TEXT NOT NULL,
    account_number TEXT NOT NULL,
    ifsc_code TEXT NOT NULL,
    branch TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'current',
    upi_id TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bank_accounts_active_default ON bank_accounts (is_active, is_default);

ALTER TABLE payments ADD COLUMN bank_account_id INTEGER REFERENCES bank_accounts(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_payments_bank_account ON payments (bank_account_id);
