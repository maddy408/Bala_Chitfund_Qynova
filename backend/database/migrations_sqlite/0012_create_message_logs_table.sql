CREATE TABLE IF NOT EXISTS message_logs (
    id INTEGER PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    group_ticket_id INTEGER REFERENCES group_tickets(id) ON DELETE SET NULL,
    template_key TEXT NOT NULL,
    message_text TEXT NOT NULL,
    phone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'sent_manually')),
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_message_logs_member ON message_logs (member_id);
CREATE INDEX IF NOT EXISTS idx_message_logs_template ON message_logs (template_key);
