CREATE TABLE IF NOT EXISTS auctions (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES chit_groups(id) ON DELETE RESTRICT,
    installment_number INTEGER NOT NULL,
    auction_date TEXT NOT NULL,
    auction_time TEXT,
    auction_type TEXT NOT NULL DEFAULT 'physical' CHECK (auction_type IN ('physical', 'online')),
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
    winning_ticket_id INTEGER REFERENCES group_tickets(id) ON DELETE SET NULL,
    discount_amount DECIMAL,
    dividend_per_ticket DECIMAL,
    prize_amount DECIMAL,
    prize_approved_at TEXT,
    prize_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    finalized_at TEXT,
    finalized_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (group_id, installment_number)
);
CREATE INDEX IF NOT EXISTS idx_auctions_date ON auctions (auction_date, status);
