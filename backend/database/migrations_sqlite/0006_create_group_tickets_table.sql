CREATE TABLE IF NOT EXISTS group_tickets (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES chit_groups(id) ON DELETE RESTRICT,
    ticket_number INTEGER NOT NULL,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'won', 'completed')),
    won_auction_id INTEGER,
    allocated_at TEXT NOT NULL,
    client_uuid TEXT UNIQUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (group_id, ticket_number)
);
CREATE INDEX IF NOT EXISTS idx_tickets_member ON group_tickets (member_id);
CREATE INDEX IF NOT EXISTS idx_tickets_group_status ON group_tickets (group_id, status);
