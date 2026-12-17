-- Support per-installment member responsibility (preserving old member dues on ticket transfer)
-- and maintain complete ticket transfer history.

ALTER TABLE installments
    ADD COLUMN member_id INT UNSIGNED NULL AFTER group_ticket_id,
    ADD KEY idx_installments_member (member_id),
    ADD CONSTRAINT fk_installments_member FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS ticket_transfers (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    group_id INT UNSIGNED NOT NULL,
    group_ticket_id INT UNSIGNED NOT NULL,
    old_member_id INT UNSIGNED NOT NULL,
    new_member_id INT UNSIGNED NOT NULL,
    effective_date DATE NOT NULL,
    transfer_outstanding_balance TINYINT(1) NOT NULL DEFAULT 0,
    outstanding_balance_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    paid_amount_at_transfer DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    is_winner_ticket TINYINT(1) NOT NULL DEFAULT 0,
    has_prize_settlement TINYINT(1) NOT NULL DEFAULT 0,
    winner_approval_confirmed TINYINT(1) NOT NULL DEFAULT 0,
    balance_approved_by INT UNSIGNED NULL,
    reason TEXT NULL,
    transferred_by INT UNSIGNED NULL,
    client_uuid VARCHAR(64) NULL COMMENT 'Offline idempotency key',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_ticket_transfers_client_uuid (client_uuid),
    KEY idx_tt_group (group_id),
    KEY idx_tt_ticket (group_ticket_id),
    KEY idx_tt_old_member (old_member_id),
    KEY idx_tt_new_member (new_member_id),
    CONSTRAINT fk_tt_group FOREIGN KEY (group_id) REFERENCES chit_groups (id) ON DELETE RESTRICT,
    CONSTRAINT fk_tt_ticket FOREIGN KEY (group_ticket_id) REFERENCES group_tickets (id) ON DELETE RESTRICT,
    CONSTRAINT fk_tt_old_member FOREIGN KEY (old_member_id) REFERENCES members (id) ON DELETE RESTRICT,
    CONSTRAINT fk_tt_new_member FOREIGN KEY (new_member_id) REFERENCES members (id) ON DELETE RESTRICT,
    CONSTRAINT fk_tt_balance_approved_by FOREIGN KEY (balance_approved_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_tt_transferred_by FOREIGN KEY (transferred_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
