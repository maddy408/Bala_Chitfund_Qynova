CREATE TABLE IF NOT EXISTS chit_groups (
    id INTEGER PRIMARY KEY,
    group_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    chit_value DECIMAL NOT NULL,
    ticket_count INTEGER NOT NULL,
    duration_months INTEGER NOT NULL,
    monthly_installment DECIMAL NOT NULL,
    start_date TEXT NOT NULL,
    auction_day_of_month INTEGER,
    commission_percent DECIMAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
    notes TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
