CREATE TABLE IF NOT EXISTS auction_interested_members (
    id INTEGER PRIMARY KEY,
    auction_id INTEGER NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    group_ticket_id INTEGER NOT NULL REFERENCES group_tickets(id) ON DELETE CASCADE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (auction_id, group_ticket_id)
);
CREATE INDEX IF NOT EXISTS idx_aim_auction ON auction_interested_members (auction_id);
CREATE INDEX IF NOT EXISTS idx_aim_ticket ON auction_interested_members (group_ticket_id);
