<?php

namespace App\Helpers;

use App\Config\Database;

class Audit
{
    public static function log(?int $userId, string $action, string $entityType, ?int $entityId = null, array $details = []): void
    {
        $pdo = Database::connection();
        $stmt = $pdo->prepare(
            'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details_json, ip_address, created_at)
             VALUES (:user_id, :action, :entity_type, :entity_id, :details_json, :ip_address, NOW())'
        );
        $stmt->execute([
            'user_id' => $userId,
            'action' => $action,
            'entity_type' => $entityType,
            'entity_id' => $entityId,
            'details_json' => json_encode($details, JSON_UNESCAPED_UNICODE),
            'ip_address' => $_SERVER['REMOTE_ADDR'] ?? null,
        ]);
    }
}
