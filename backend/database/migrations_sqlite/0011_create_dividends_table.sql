CREATE TABLE IF NOT EXISTS dividends (
    id INTEGER PRIMARY KEY,
    auction_id INTEGER NOT NULL REFERENCES auctions(id) ON DELETE RESTRICT,
    group_ticket_id INTEGER NOT NULL REFERENCES group_tickets(id) ON DELETE RESTRICT,
    amount DECIMAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (auction_id, group_ticket_id)
);
CREATE INDEX IF NOT EXISTS idx_dividends_ticket ON dividends (group_ticket_id);
