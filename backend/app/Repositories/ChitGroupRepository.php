<?php

namespace App\Repositories;

use App\Config\Database;

class ChitGroupRepository
{
    public function all(): array
    {
        return Database::connection()->query(
            "SELECT g.*,
                    (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets
             FROM chit_groups g
             ORDER BY g.created_at DESC"
        )->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM chit_groups WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function nextGroupCode(): string
    {
        // Computed in PHP rather than SQL (SUBSTRING/CAST AS UNSIGNED syntax
        // differs between MySQL and SQLite) so this works unmodified on both.
        $codes = Database::connection()
            ->query("SELECT group_code FROM chit_groups WHERE group_code LIKE 'G%'")
            ->fetchAll(\PDO::FETCH_COLUMN);

        $max = 0;
        foreach ($codes as $code) {
            $max = max($max, (int) substr($code, 1));
        }

        return 'G' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    public function create(array $data, ?int $createdBy): int
    {
        $stmt = Database::connection()->prepare(
            'INSERT INTO chit_groups (
                group_code, name, chit_value, ticket_count, duration_months, monthly_installment,
                start_date, auction_day_of_month, commission_percent, status, notes, created_by,
                created_at, updated_at
            ) VALUES (
                :group_code, :name, :chit_value, :ticket_count, :duration_months, :monthly_installment,
                :start_date, :auction_day_of_month, :commission_percent, :status, :notes, :created_by,
                NOW(), NOW()
            )'
        );
        $stmt->execute([
            'group_code' => $data['group_code'],
            'name' => $data['name'],
            'chit_value' => $data['chit_value'],
            'ticket_count' => $data['ticket_count'],
            'duration_months' => $data['duration_months'],
            'monthly_installment' => $data['monthly_installment'],
            'start_date' => $data['start_date'],
            'auction_day_of_month' => ($data['auction_day_of_month'] ?? '') === '' ? null : (int) $data['auction_day_of_month'],
            'commission_percent' => ($data['commission_percent'] ?? '') === '' ? 0 : (float) $data['commission_percent'],
            'status' => 'active',
            'notes' => $data['notes'] ?? null,
            'created_by' => $createdBy,
        ]);
        return (int) Database::connection()->lastInsertId();
    }

    public function update(int $id, array $data): void
    {
        $fields = [];
        $params = ['id' => $id];
        $allowed = ['name', 'auction_day_of_month', 'status', 'notes'];
        foreach ($allowed as $field) {
            if (array_key_exists($field, $data)) {
                $fields[] = "$field = :$field";
                $params[$field] = ($field === 'auction_day_of_month' && $data[$field] === '')
                    ? null
                    : $data[$field];
            }
        }
        if (empty($fields)) {
            return;
        }
        $fields[] = 'updated_at = NOW()';
        $sql = 'UPDATE chit_groups SET ' . implode(', ', $fields) . ' WHERE id = :id';
        Database::connection()->prepare($sql)->execute($params);
    }
}
