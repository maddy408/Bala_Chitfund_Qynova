CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY,
    payment_type TEXT NOT NULL CHECK (payment_type IN ('collection', 'prize')),
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
    group_ticket_id INTEGER REFERENCES group_tickets(id) ON DELETE RESTRICT,
    installment_id INTEGER REFERENCES installments(id) ON DELETE RESTRICT,
    auction_id INTEGER REFERENCES auctions(id) ON DELETE RESTRICT,
    amount DECIMAL NOT NULL,
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('cash', 'upi', 'bank_transfer')),
    transaction_reference TEXT,
    payment_date TEXT NOT NULL,
    receipt_number TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending_approval', 'approved', 'completed', 'cancelled')),
    verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    verified_at TEXT,
    verification_notes TEXT,
    documents_json TEXT,
    client_uuid TEXT UNIQUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_member ON payments (member_id);
CREATE INDEX IF NOT EXISTS idx_payments_installment ON payments (installment_id);
CREATE INDEX IF NOT EXISTS idx_payments_auction ON payments (auction_id);
CREATE INDEX IF NOT EXISTS idx_payments_type_date ON payments (payment_type, payment_date);
