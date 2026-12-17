-- Support per-installment member responsibility (preserving old member dues on ticket transfer)
-- and maintain complete ticket transfer history.

ALTER TABLE installments ADD COLUMN member_id INTEGER REFERENCES members(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_installments_member ON installments(member_id);

CREATE TABLE IF NOT EXISTS ticket_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES chit_groups(id) ON DELETE RESTRICT,
    group_ticket_id INTEGER NOT NULL REFERENCES group_tickets(id) ON DELETE RESTRICT,
    old_member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
    new_member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
    effective_date TEXT NOT NULL,
    transfer_outstanding_balance INTEGER NOT NULL DEFAULT 0,
    outstanding_balance_amount DECIMAL NOT NULL DEFAULT 0,
    paid_amount_at_transfer DECIMAL NOT NULL DEFAULT 0,
    is_winner_ticket INTEGER NOT NULL DEFAULT 0,
    has_prize_settlement INTEGER NOT NULL DEFAULT 0,
    winner_approval_confirmed INTEGER NOT NULL DEFAULT 0,
    balance_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT,
    transferred_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    client_uuid TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tt_group ON ticket_transfers(group_id);
CREATE INDEX IF NOT EXISTS idx_tt_ticket ON ticket_transfers(group_ticket_id);
CREATE INDEX IF NOT EXISTS idx_tt_old_member ON ticket_transfers(old_member_id);
CREATE INDEX IF NOT EXISTS idx_tt_new_member ON ticket_transfers(new_member_id);
