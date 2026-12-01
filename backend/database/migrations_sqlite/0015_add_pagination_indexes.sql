-- Performance indexes for server-side pagination, filtering, and sorting
CREATE INDEX IF NOT EXISTS idx_users_name ON users (name);
CREATE INDEX IF NOT EXISTS idx_users_role_active_name ON users (role, is_active, name);

CREATE INDEX IF NOT EXISTS idx_members_active_name ON members (is_active, name);
CREATE INDEX IF NOT EXISTS idx_members_active_created ON members (is_active, created_at);
CREATE INDEX IF NOT EXISTS idx_members_email ON members (email);

CREATE INDEX IF NOT EXISTS idx_groups_status_created ON chit_groups (status, created_at);
CREATE INDEX IF NOT EXISTS idx_groups_created ON chit_groups (created_at);
CREATE INDEX IF NOT EXISTS idx_groups_name ON chit_groups (name);

CREATE INDEX IF NOT EXISTS idx_installments_status_due ON installments (status, due_date);
CREATE INDEX IF NOT EXISTS idx_installments_due_date ON installments (due_date);

CREATE INDEX IF NOT EXISTS idx_auctions_status_date ON auctions (status, auction_date);
CREATE INDEX IF NOT EXISTS idx_auctions_status_finalized ON auctions (status, finalized_at);

CREATE INDEX IF NOT EXISTS idx_bids_auction_amount ON auction_bids (auction_id, bid_amount);

CREATE INDEX IF NOT EXISTS idx_payments_created ON payments (created_at);
CREATE INDEX IF NOT EXISTS idx_payments_type_created ON payments (payment_type, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_type_mode_date ON payments (payment_type, payment_mode, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_member_date ON payments (member_id, payment_date, created_at);

CREATE INDEX IF NOT EXISTS idx_message_logs_created ON message_logs (created_at);
CREATE INDEX IF NOT EXISTS idx_message_logs_template_created ON message_logs (template_key, created_at);
