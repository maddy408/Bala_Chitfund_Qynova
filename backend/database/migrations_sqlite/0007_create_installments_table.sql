CREATE TABLE IF NOT EXISTS installments (
    id INTEGER PRIMARY KEY,
    group_ticket_id INTEGER NOT NULL REFERENCES group_tickets(id) ON DELETE RESTRICT,
    installment_number INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    due_amount DECIMAL NOT NULL,
    paid_amount DECIMAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partial', 'paid', 'overdue')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (group_ticket_id, installment_number)
);
CREATE INDEX IF NOT EXISTS idx_installments_due ON installments (due_date, status);
