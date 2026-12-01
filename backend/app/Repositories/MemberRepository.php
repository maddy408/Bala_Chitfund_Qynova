<?php

namespace App\Repositories;

use App\Config\Database;

class MemberRepository
{
    public function paginate(string $search, int $page, int $perPage): array
    {
        $pdo = Database::connection();
        $offset = ($page - 1) * $perPage;
        $like = "%$search%";

        $where = $search !== ''
            ? 'WHERE is_active = 1 AND (name LIKE :s1 OR phone LIKE :s2 OR member_code LIKE :s3)'
            : 'WHERE is_active = 1';

        $countSql = "SELECT COUNT(*) FROM members $where";
        $countStmt = $pdo->prepare($countSql);
        if ($search !== '') {
            $countStmt->execute(['s1' => $like, 's2' => $like, 's3' => $like]);
        } else {
            $countStmt->execute();
        }
        $total = (int) $countStmt->fetchColumn();

        $sql = "SELECT * FROM members $where ORDER BY name ASC LIMIT :limit OFFSET :offset";
        $stmt = $pdo->prepare($sql);
        if ($search !== '') {
            $stmt->bindValue('s1', $like);
            $stmt->bindValue('s2', $like);
            $stmt->bindValue('s3', $like);
        }
        $stmt->bindValue('limit', $perPage, \PDO::PARAM_INT);
        $stmt->bindValue('offset', $offset, \PDO::PARAM_INT);
        $stmt->execute();

        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM members WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function nextMemberCode(): string
    {
        // Computed in PHP rather than SQL (SUBSTRING/CAST AS UNSIGNED syntax
        // differs between MySQL and SQLite) so this works unmodified on both.
        $codes = Database::connection()
            ->query("SELECT member_code FROM members WHERE member_code LIKE 'M%'")
            ->fetchAll(\PDO::FETCH_COLUMN);

        $max = 0;
        foreach ($codes as $code) {
            $max = max($max, (int) substr($code, 1));
        }

        return 'M' . str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
    }

    public function create(array $data, ?int $createdBy): int
    {
        $stmt = Database::connection()->prepare(
            'INSERT INTO members (
                member_code, name, phone, alt_phone, email, address,
                id_proof_type, id_proof_number, nominee_name, nominee_relation, nominee_phone,
                guarantor_name, guarantor_phone, guarantor_address, notes, client_uuid, created_by,
                created_at, updated_at
            ) VALUES (
                :member_code, :name, :phone, :alt_phone, :email, :address,
                :id_proof_type, :id_proof_number, :nominee_name, :nominee_relation, :nominee_phone,
                :guarantor_name, :guarantor_phone, :guarantor_address, :notes, :client_uuid, :created_by,
                NOW(), NOW()
            )'
        );
        $stmt->execute([
            'member_code' => $data['member_code'],
            'name' => $data['name'],
            'phone' => $data['phone'],
            'alt_phone' => $data['alt_phone'] ?? null,
            'email' => $data['email'] ?? null,
            'address' => $data['address'] ?? null,
            'id_proof_type' => $data['id_proof_type'] ?? null,
            'id_proof_number' => $data['id_proof_number'] ?? null,
            'nominee_name' => $data['nominee_name'] ?? null,
            'nominee_relation' => $data['nominee_relation'] ?? null,
            'nominee_phone' => $data['nominee_phone'] ?? null,
            'guarantor_name' => $data['guarantor_name'] ?? null,
            'guarantor_phone' => $data['guarantor_phone'] ?? null,
            'guarantor_address' => $data['guarantor_address'] ?? null,
            'notes' => $data['notes'] ?? null,
            'client_uuid' => $data['client_uuid'] ?? null,
            'created_by' => $createdBy,
        ]);
        return (int) Database::connection()->lastInsertId();
    }

    public function update(int $id, array $data): void
    {
        $fields = [];
        $params = ['id' => $id];
        $allowed = [
            'name', 'phone', 'alt_phone', 'email', 'address', 'id_proof_type', 'id_proof_number',
            'nominee_name', 'nominee_relation', 'nominee_phone', 'guarantor_name', 'guarantor_phone',
            'guarantor_address', 'notes',
        ];
        foreach ($allowed as $field) {
            if (array_key_exists($field, $data)) {
                $fields[] = "$field = :$field";
                $params[$field] = $data[$field];
            }
        }
        if (empty($fields)) {
            return;
        }
        $fields[] = 'updated_at = NOW()';
        $sql = 'UPDATE members SET ' . implode(', ', $fields) . ' WHERE id = :id';
        Database::connection()->prepare($sql)->execute($params);
    }

    public function deactivate(int $id): void
    {
        Database::connection()
            ->prepare('UPDATE members SET is_active = 0, updated_at = NOW() WHERE id = :id')
            ->execute(['id' => $id]);
    }

    public function findByClientUuid(string $uuid): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM members WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function ledger(int $memberId): array
    {
        $pdo = Database::connection();

        $tickets = $pdo->prepare(
            'SELECT gt.id, gt.ticket_number, gt.status, g.id AS group_id, g.name AS group_name, g.group_code,
                    g.chit_value, g.monthly_installment
             FROM group_tickets gt
             JOIN chit_groups g ON g.id = gt.group_id
             WHERE gt.member_id = :member_id
             ORDER BY g.name, gt.ticket_number'
        );
        $tickets->execute(['member_id' => $memberId]);

        $payments = $pdo->prepare(
            'SELECT p.*, gt.ticket_number, g.name AS group_name
             FROM payments p
             LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
             LEFT JOIN chit_groups g ON g.id = gt.group_id
             WHERE p.member_id = :member_id
             ORDER BY p.payment_date DESC, p.created_at DESC'
        );
        $payments->execute(['member_id' => $memberId]);

        return [
            'tickets' => $tickets->fetchAll(),
            'payments' => $payments->fetchAll(),
        ];
    }
}
