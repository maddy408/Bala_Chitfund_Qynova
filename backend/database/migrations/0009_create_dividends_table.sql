CREATE TABLE IF NOT EXISTS dividends (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    auction_id INT UNSIGNED NOT NULL,
    group_ticket_id INT UNSIGNED NOT NULL,
    amount DECIMAL(14, 2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_dividend_auction_ticket (auction_id, group_ticket_id),
    KEY idx_dividends_ticket (group_ticket_id),
    CONSTRAINT fk_dividends_auction FOREIGN KEY (auction_id) REFERENCES auctions (id) ON DELETE RESTRICT,
    CONSTRAINT fk_dividends_ticket FOREIGN KEY (group_ticket_id) REFERENCES group_tickets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
