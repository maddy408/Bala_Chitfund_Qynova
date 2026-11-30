CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY,
    setting_key TEXT NOT NULL UNIQUE,
    setting_value TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
