CREATE TABLE IF NOT EXISTS auction_bids (
    id INTEGER PRIMARY KEY,
    auction_id INTEGER NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    group_ticket_id INTEGER NOT NULL REFERENCES group_tickets(id) ON DELETE RESTRICT,
    bid_amount DECIMAL NOT NULL,
    bid_time TEXT,
    is_winner INTEGER NOT NULL DEFAULT 0,
    client_uuid TEXT UNIQUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON auction_bids (auction_id);
CREATE INDEX IF NOT EXISTS idx_bids_ticket ON auction_bids (group_ticket_id);
