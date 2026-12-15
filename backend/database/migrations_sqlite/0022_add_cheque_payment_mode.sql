-- Add 'cheque' to payment_mode and store cheque metadata (number, date, issuing bank).
-- Preserves all existing columns, constraints, foreign keys, indexes, and records.
PRAGMA foreign_keys = OFF;

CREATE TABLE payments_new (
    id INTEGER PRIMARY KEY,
    payment_type TEXT NOT NULL CHECK (payment_type IN ('collection', 'prize', 'refund')),
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
    group_ticket_id INTEGER REFERENCES group_tickets(id) ON DELETE RESTRICT,
    installment_id INTEGER REFERENCES installments(id) ON DELETE RESTRICT,
    auction_id INTEGER REFERENCES auctions(id) ON DELETE RESTRICT,
    refund_of_payment_id INTEGER REFERENCES payments(id) ON DELETE RESTRICT,
    amount DECIMAL NOT NULL,
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('cash', 'upi', 'bank_transfer', 'cheque')),
    bank_account_id INTEGER REFERENCES bank_accounts(id) ON DELETE RESTRICT,
    transaction_reference TEXT,
    cheque_number TEXT,
    cheque_date TEXT,
    cheque_bank TEXT,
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

INSERT INTO payments_new (
    id, payment_type, member_id, group_ticket_id, installment_id, auction_id,
    refund_of_payment_id, amount, payment_mode, bank_account_id, transaction_reference,
    cheque_number, cheque_date, cheque_bank, payment_date,
    receipt_number, status, verified_by, verified_at, verification_notes,
    documents_json, client_uuid, created_by, created_at, updated_at
)
SELECT
    id, payment_type, member_id, group_ticket_id, installment_id, auction_id,
    refund_of_payment_id, amount, payment_mode, bank_account_id, transaction_reference,
    NULL, NULL, NULL, payment_date,
    receipt_number, status, verified_by, verified_at, verification_notes,
    documents_json, client_uuid, created_by, created_at, updated_at
FROM payments;

DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;

CREATE INDEX IF NOT EXISTS idx_payments_member ON payments (member_id);
CREATE INDEX IF NOT EXISTS idx_payments_installment ON payments (installment_id);
CREATE INDEX IF NOT EXISTS idx_payments_auction ON payments (auction_id);
CREATE INDEX IF NOT EXISTS idx_payments_refund_of ON payments (refund_of_payment_id);
CREATE INDEX IF NOT EXISTS idx_payments_bank_account ON payments (bank_account_id);
CREATE INDEX IF NOT EXISTS idx_payments_type_date ON payments (payment_type, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_created ON payments (created_at);
CREATE INDEX IF NOT EXISTS idx_payments_type_created ON payments (payment_type, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_type_mode_date ON payments (payment_type, payment_mode, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_member_date ON payments (member_id, payment_date, created_at);

PRAGMA foreign_keys = ON;
