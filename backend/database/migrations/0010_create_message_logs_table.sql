CREATE TABLE IF NOT EXISTS message_logs (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    member_id INT UNSIGNED NOT NULL,
    group_ticket_id INT UNSIGNED NULL,
    template_key VARCHAR(50) NOT NULL,
    message_text TEXT NOT NULL,
    phone VARCHAR(20) NOT NULL,
    status ENUM('prepared', 'sent_manually') NOT NULL DEFAULT 'prepared',
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_message_logs_member (member_id),
    KEY idx_message_logs_template (template_key),
    CONSTRAINT fk_message_logs_member FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT fk_message_logs_ticket FOREIGN KEY (group_ticket_id) REFERENCES group_tickets (id) ON DELETE SET NULL,
    CONSTRAINT fk_message_logs_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
