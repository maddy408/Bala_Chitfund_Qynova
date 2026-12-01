<?php

namespace App\Repositories;

use App\Config\Database;

class AppSettingsRepository
{
    public const DEFAULT_COMPANY_NAME = 'Chit Fund Manager';

    public function get(string $key, ?string $default = null): ?string
    {
        $stmt = Database::connection()->prepare('SELECT setting_value FROM app_settings WHERE setting_key = :k');
        $stmt->execute(['k' => $key]);
        $value = $stmt->fetchColumn();
        return $value === false ? $default : $value;
    }

    public function getCompanyName(): string
    {
        $value = trim((string) ($this->get('company_name') ?? ''));
        return $value !== '' ? $value : self::DEFAULT_COMPANY_NAME;
    }

    public function all(): array
    {
        $rows = Database::connection()->query('SELECT setting_key, setting_value FROM app_settings')->fetchAll();
        $map = [];
        foreach ($rows as $row) {
            $map[$row['setting_key']] = $row['setting_value'];
        }
        return $map;
    }

    public function set(string $key, ?string $value): void
    {
        // Check-then-write instead of an upsert, since MySQL's "ON DUPLICATE
        // KEY UPDATE" and SQLite's "ON CONFLICT" use incompatible syntax.
        $pdo = Database::connection();
        $exists = $pdo->prepare('SELECT 1 FROM app_settings WHERE setting_key = :k');
        $exists->execute(['k' => $key]);

        if ($exists->fetchColumn()) {
            $stmt = $pdo->prepare('UPDATE app_settings SET setting_value = :v, updated_at = NOW() WHERE setting_key = :k');
        } else {
            $stmt = $pdo->prepare('INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (:k, :v, NOW())');
        }
        $stmt->execute(['k' => $key, 'v' => $value]);
    }

    public function setMany(array $values): void
    {
        foreach ($values as $key => $value) {
            $this->set($key, $value);
        }
    }

    public function delete(string $key): void
    {
        $stmt = Database::connection()->prepare('DELETE FROM app_settings WHERE setting_key = :k');
        $stmt->execute(['k' => $key]);
    }
}
