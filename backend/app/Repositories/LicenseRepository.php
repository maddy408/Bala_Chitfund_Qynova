<?php

namespace App\Repositories;

use App\Config\Database;

class LicenseRepository
{
    /** There is exactly one license per installation — the most recently imported one. */
    public function current(): ?array
    {
        $row = Database::connection()
            ->query('SELECT * FROM licenses ORDER BY id DESC LIMIT 1')
            ->fetch();
        return $row ?: null;
    }

    public function devicesForLicense(int $licenseId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT * FROM registered_devices WHERE license_id = :id ORDER BY activation_date'
        );
        $stmt->execute(['id' => $licenseId]);
        return $stmt->fetchAll();
    }

    /**
     * Replaces the stored license + its device list wholesale with a freshly
     * imported, verified payload. There is only ever one "current" license
     * row — importing a new file supersedes whatever was there before.
     */
    public function replaceWithImportedLicense(array $payload, string $rawPayloadJson, string $thisDeviceId): array
    {
        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $pdo->exec('DELETE FROM registered_devices');
            $pdo->exec('DELETE FROM licenses');

            $stmt = $pdo->prepare(
                'INSERT INTO licenses (
                    id, customer_id, customer_name, license_key_identifier, license_type,
                    device_limit, expiry_date, status, signature_verified, raw_payload_json,
                    activated_at, last_validated_at, created_at, updated_at
                ) VALUES (
                    :id, :customer_id, :customer_name, :license_key, :license_type,
                    :device_limit, :expiry_date, :status, 1, :raw_json,
                    NOW(), NOW(), NOW(), NOW()
                )'
            );
            $stmt->execute([
                'id' => $payload['license_id'],
                'customer_id' => (string) $payload['customer_id'],
                'customer_name' => $payload['customer_name'],
                'license_key' => $payload['license_key'],
                'license_type' => $payload['license_type'],
                'device_limit' => $payload['max_devices'],
                'expiry_date' => $payload['expiry_date'],
                'status' => $payload['status'],
                'raw_json' => $rawPayloadJson,
            ]);

            $deviceStmt = $pdo->prepare(
                'INSERT INTO registered_devices (license_id, device_registration_id, device_name, is_this_device, activation_status, activation_date, created_at)
                 VALUES (:license_id, :device_id, :device_name, :is_this_device, :status, :activation_date, NOW())'
            );
            // The generator emits ISO 8601 (Node's Date#toISOString, with a "T"
            // and "Z"); neither MySQL's DATETIME nor SQLite's TEXT-as-datetime
            // columns accept that form, so normalize it to "Y-m-d H:i:s" here.
            $activationDate = date('Y-m-d H:i:s', strtotime($payload['issued_at']));
            foreach ($payload['authorized_devices'] as $device) {
                $deviceStmt->execute([
                    'license_id' => $payload['license_id'],
                    'device_id' => $device['device_id'],
                    'device_name' => $device['device_name'] ?? null,
                    'is_this_device' => $device['device_id'] === $thisDeviceId ? 1 : 0,
                    'status' => 'authorized',
                    'activation_date' => $activationDate,
                ]);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        return $this->current();
    }

    public function touchLastValidated(int $licenseId): void
    {
        Database::connection()
            ->prepare('UPDATE licenses SET last_validated_at = NOW() WHERE id = :id')
            ->execute(['id' => $licenseId]);
    }
}
