CREATE TABLE IF NOT EXISTS licenses (
    id INT UNSIGNED PRIMARY KEY,
    customer_id VARCHAR(50) NOT NULL,
    customer_name VARCHAR(150) NOT NULL,
    license_key_identifier VARCHAR(50) NOT NULL,
    license_type ENUM('lifetime', 'expiry') NOT NULL,
    device_limit INT UNSIGNED NOT NULL DEFAULT 3,
    expiry_date DATE NULL,
    status ENUM('active', 'revoked', 'expired') NOT NULL DEFAULT 'active',
    signature_verified TINYINT(1) NOT NULL DEFAULT 0,
    raw_payload_json TEXT NOT NULL,
    activated_at DATETIME NOT NULL,
    last_validated_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
