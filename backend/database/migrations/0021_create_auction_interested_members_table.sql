CREATE TABLE IF NOT EXISTS auction_interested_members (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    auction_id INT UNSIGNED NOT NULL,
    group_ticket_id INT UNSIGNED NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_aim_auction_ticket (auction_id, group_ticket_id),
    KEY idx_aim_auction (auction_id),
    KEY idx_aim_ticket (group_ticket_id),
    CONSTRAINT fk_aim_auction FOREIGN KEY (auction_id) REFERENCES auctions (id) ON DELETE CASCADE,
    CONSTRAINT fk_aim_ticket FOREIGN KEY (group_ticket_id) REFERENCES group_tickets (id) ON DELETE CASCADE,
    CONSTRAINT fk_aim_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
