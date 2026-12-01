<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;

class ChitGroupRepository
{
    public function paginate(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'g.created_at',
        string $sortDir = 'DESC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];

        if (!empty($filters['status']) && $filters['status'] !== 'all') {
            $where[] = 'g.status = :status';
            $params['status'] = $filters['status'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(g.name LIKE :s1 OR g.group_code LIKE :s2)';
            $params['s1'] = $like;
            $params['s2'] = $like;
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM chit_groups g $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT g.id, g.group_code, g.name, g.chit_value, g.ticket_count, g.duration_months,
                       g.monthly_installment, g.start_date, g.auction_day_of_month, g.status, g.created_at,
                       (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets
                FROM chit_groups g
                $whereSql
                ORDER BY $sortExpr $sortDir, g.id $sortDir
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $this->attachFlags($stmt->fetchAll()), 'total' => $total];
    }

    public function options(): array
    {
        return Database::connection()->query(
            'SELECT id, group_code, name, status FROM chit_groups ORDER BY name ASC'
        )->fetchAll();
    }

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
        $stmt = Database::connection()->prepare(
            'SELECT g.*,
                    (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets
             FROM chit_groups g
             WHERE g.id = :id'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        return $this->attachFlags([$row])[0];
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
        $allowed = [
            'name',
            'chit_value',
            'ticket_count',
            'duration_months',
            'monthly_installment',
            'start_date',
            'auction_day_of_month',
            'commission_percent',
            'status',
            'notes',
        ];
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

    public function delete(int $id): void
    {
        Database::connection()
            ->prepare('DELETE FROM chit_groups WHERE id = :id')
            ->execute(['id' => $id]);
    }

    public function cancel(\PDO $pdo, int $id): void
    {
        $pdo->prepare("UPDATE chit_groups SET status = 'cancelled', updated_at = NOW() WHERE id = :id")
            ->execute(['id' => $id]);
        $pdo->prepare("UPDATE auctions SET status = 'cancelled', updated_at = NOW() WHERE group_id = :id AND status = 'scheduled'")
            ->execute(['id' => $id]);
    }

    public function restore(\PDO $pdo, int $id): void
    {
        $pdo->prepare("UPDATE chit_groups SET status = 'active', updated_at = NOW() WHERE id = :id")
            ->execute(['id' => $id]);
    }

    private function attachFlags(array $rows): array
    {
        if (empty($rows)) {
            return $rows;
        }

        $pdo = Database::connection();
        $ids = array_values(array_unique(array_map(fn ($r) => (int) $r['id'], $rows)));
        $placeholders = implode(',', array_fill(0, count($ids), '?'));

        $fetchMap = function (string $sql, array $bindIds) use ($pdo): array {
            $stmt = $pdo->prepare($sql);
            $stmt->execute($bindIds);
            $map = [];
            foreach ($stmt->fetchAll() as $row) {
                $map[(int) $row['group_id']] = (int) $row['cnt'];
            }
            return $map;
        };

        $tickets = $fetchMap("SELECT group_id, COUNT(*) AS cnt FROM group_tickets WHERE group_id IN ($placeholders) GROUP BY group_id", $ids);
        $auctions = $fetchMap("SELECT group_id, COUNT(*) AS cnt FROM auctions WHERE group_id IN ($placeholders) GROUP BY group_id", $ids);
        $completedAuctions = $fetchMap("SELECT group_id, COUNT(*) AS cnt FROM auctions WHERE group_id IN ($placeholders) AND status = 'completed' GROUP BY group_id", $ids);
        $ticketPayments = $fetchMap(
            "SELECT gt.group_id, COUNT(*) AS cnt
             FROM payments p
             JOIN group_tickets gt ON gt.id = p.group_ticket_id
             WHERE gt.group_id IN ($placeholders) AND p.status != 'cancelled'
             GROUP BY gt.group_id",
            $ids
        );
        $auctionPayments = $fetchMap(
            "SELECT a.group_id, COUNT(*) AS cnt
             FROM payments p
             JOIN auctions a ON a.id = p.auction_id
             WHERE a.group_id IN ($placeholders) AND p.status != 'cancelled'
             GROUP BY a.group_id",
            $ids
        );

        foreach ($rows as &$row) {
            $id = (int) $row['id'];
            $tCount = $tickets[$id] ?? 0;
            $aCount = $auctions[$id] ?? 0;
            $caCount = $completedAuctions[$id] ?? 0;
            $pCount = ($ticketPayments[$id] ?? 0) + ($auctionPayments[$id] ?? 0);

            $row['allocated_tickets'] = $tCount;
            $row['auctions_count'] = $aCount;
            $row['completed_auctions_count'] = $caCount;
            $row['active_payments_count'] = $pCount;
            $row['can_delete'] = ($tCount === 0 && $aCount === 0);
            $row['can_cancel'] = (($row['status'] ?? '') === 'active' && $caCount === 0 && $pCount === 0);
        }

        return $rows;
    }
}
