CREATE TABLE IF NOT EXISTS registered_devices (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    license_id INT UNSIGNED NOT NULL,
    device_registration_id VARCHAR(100) NOT NULL,
    device_name VARCHAR(100) NULL,
    is_this_device TINYINT(1) NOT NULL DEFAULT 0,
    activation_status ENUM('authorized', 'replaced') NOT NULL DEFAULT 'authorized',
    activation_date DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_license_device (license_id, device_registration_id),
    CONSTRAINT fk_devices_license FOREIGN KEY (license_id) REFERENCES licenses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
