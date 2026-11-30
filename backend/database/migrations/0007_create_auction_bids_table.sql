CREATE TABLE IF NOT EXISTS auction_bids (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    auction_id INT UNSIGNED NOT NULL,
    group_ticket_id INT UNSIGNED NOT NULL,
    bid_amount DECIMAL(14, 2) NOT NULL,
    bid_time DATETIME NULL,
    is_winner TINYINT(1) NOT NULL DEFAULT 0,
    client_uuid VARCHAR(64) NULL COMMENT 'Offline idempotency key',
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_bids_client_uuid (client_uuid),
    KEY idx_bids_auction (auction_id),
    KEY idx_bids_ticket (group_ticket_id),
    CONSTRAINT fk_bids_auction FOREIGN KEY (auction_id) REFERENCES auctions (id) ON DELETE CASCADE,
    CONSTRAINT fk_bids_ticket FOREIGN KEY (group_ticket_id) REFERENCES group_tickets (id) ON DELETE RESTRICT,
    CONSTRAINT fk_bids_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
