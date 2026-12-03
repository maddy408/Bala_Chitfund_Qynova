-- Allow re-scheduling an installment_number in a group when a prior auction was cancelled.
-- Replaces the unconditional UNIQUE (group_id, installment_number) with a partial unique index
-- scoped to non-cancelled auctions.
PRAGMA foreign_keys = OFF;

CREATE TABLE auctions_new (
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
    min_starting_amount DECIMAL,
    max_starting_amount DECIMAL,
    expected_discount_amount DECIMAL,
    winner_extra_monthly_amount REAL NOT NULL DEFAULT 0
);

INSERT INTO auctions_new (
    id, group_id, installment_number, auction_date, auction_time, auction_type, status,
    winning_ticket_id, discount_amount, dividend_per_ticket, prize_amount,
    prize_approved_at, prize_approved_by, notes, finalized_at, finalized_by,
    created_by, created_at, updated_at,
    min_starting_amount, max_starting_amount, expected_discount_amount,
    winner_extra_monthly_amount
)
SELECT
    id, group_id, installment_number, auction_date, auction_time, auction_type, status,
    winning_ticket_id, discount_amount, dividend_per_ticket, prize_amount,
    prize_approved_at, prize_approved_by, notes, finalized_at, finalized_by,
    created_by, created_at, updated_at,
    min_starting_amount, max_starting_amount, expected_discount_amount,
    winner_extra_monthly_amount
FROM auctions;

DROP TABLE auctions;
ALTER TABLE auctions_new RENAME TO auctions;

CREATE UNIQUE INDEX IF NOT EXISTS uq_auction_group_installment_active
    ON auctions (group_id, installment_number)
    WHERE status != 'cancelled';
CREATE INDEX IF NOT EXISTS idx_auctions_date ON auctions (auction_date, status);
CREATE INDEX IF NOT EXISTS idx_auctions_status_date ON auctions (status, auction_date);
CREATE INDEX IF NOT EXISTS idx_auctions_status_finalized ON auctions (status, finalized_at);

PRAGMA foreign_keys = ON;
