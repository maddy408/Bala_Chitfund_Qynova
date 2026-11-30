CREATE TABLE IF NOT EXISTS chit_groups (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    group_code VARCHAR(20) NOT NULL,
    name VARCHAR(150) NOT NULL,
    chit_value DECIMAL(14, 2) NOT NULL,
    ticket_count INT UNSIGNED NOT NULL,
    duration_months INT UNSIGNED NOT NULL,
    monthly_installment DECIMAL(14, 2) NOT NULL,
    start_date DATE NOT NULL,
    auction_day_of_month TINYINT UNSIGNED NULL,
    commission_percent DECIMAL(5, 2) NOT NULL DEFAULT 0.00 COMMENT 'Configurable; not applied unless explicitly enabled per confirmed rules',
    status ENUM('active', 'completed', 'cancelled') NOT NULL DEFAULT 'active',
    notes TEXT NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_groups_code (group_code),
    CONSTRAINT fk_groups_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
