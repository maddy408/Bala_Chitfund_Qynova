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
                       g.monthly_installment, g.winner_extra_monthly_amount, g.winner_extra_effective_date,
                       g.start_date, g.auction_day_of_month, g.status, g.created_at,
                       (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets,
                       (SELECT COUNT(DISTINCT gt.member_id) FROM group_tickets gt WHERE gt.group_id = g.id) AS total_members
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
        $rows = Database::connection()->query(
            "SELECT g.id, g.group_code, g.name, g.status, g.start_date, g.duration_months,
                    (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets,
                    (SELECT COUNT(*) FROM auctions a WHERE a.group_id = g.id AND a.status != 'cancelled') AS active_auctions_count,
                    (SELECT COUNT(*) FROM auctions a WHERE a.group_id = g.id AND a.status = 'completed') AS completed_auctions_count
             FROM chit_groups g
             ORDER BY g.name ASC"
        )->fetchAll();

        $auctionRepo = new AuctionRepository();
        foreach ($rows as &$row) {
            $row['active_auctions_count'] = (int) ($row['active_auctions_count'] ?? 0);
            $row['completed_auctions_count'] = (int) ($row['completed_auctions_count'] ?? 0);
            $row['next_auction_number'] = $auctionRepo->nextInstallmentNumber((int) $row['id']);
        }

        return $rows;
    }

    public function all(): array
    {
        return Database::connection()->query(
            "SELECT g.*,
                    (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets,
                    (SELECT COUNT(DISTINCT gt.member_id) FROM group_tickets gt WHERE gt.group_id = g.id) AS total_members
             FROM chit_groups g
             ORDER BY g.created_at DESC"
        )->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT g.*,
                    (SELECT COUNT(*) FROM group_tickets gt WHERE gt.group_id = g.id) AS allocated_tickets,
                    (SELECT COUNT(DISTINCT gt.member_id) FROM group_tickets gt WHERE gt.group_id = g.id) AS total_members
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
                winner_extra_monthly_amount, winner_extra_effective_date,
                start_date, auction_day_of_month, commission_percent, status, notes, created_by,
                created_at, updated_at
            ) VALUES (
                :group_code, :name, :chit_value, :ticket_count, :duration_months, :monthly_installment,
                :winner_extra_monthly_amount, :winner_extra_effective_date,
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
            'winner_extra_monthly_amount' => ($data['winner_extra_monthly_amount'] ?? '') === '' ? 0.00 : (float) $data['winner_extra_monthly_amount'],
            'winner_extra_effective_date' => ($data['winner_extra_effective_date'] ?? '') === '' ? null : $data['winner_extra_effective_date'],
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
            'winner_extra_monthly_amount',
            'winner_extra_effective_date',
            'start_date',
            'auction_day_of_month',
            'commission_percent',
            'status',
            'notes',
        ];
        foreach ($allowed as $field) {
            if (array_key_exists($field, $data)) {
                $fields[] = "$field = :$field";
                $params[$field] = (in_array($field, ['auction_day_of_month', 'winner_extra_effective_date'], true) && $data[$field] === '')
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
        $activeAuctions = $fetchMap("SELECT group_id, COUNT(*) AS cnt FROM auctions WHERE group_id IN ($placeholders) AND status != 'cancelled' GROUP BY group_id", $ids);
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

        $recordedPayments = $fetchMap(
            "SELECT group_id, COUNT(*) AS cnt FROM (
                SELECT gt.group_id
                FROM payments p
                JOIN group_tickets gt ON gt.id = p.group_ticket_id
                WHERE gt.group_id IN ($placeholders)
                  AND p.payment_type IN ('collection', 'prize')
                  AND p.status IN ('completed', 'approved', 'cancelled')
                UNION ALL
                SELECT a.group_id
                FROM payments p
                JOIN auctions a ON a.id = p.auction_id
                WHERE a.group_id IN ($placeholders)
                  AND p.group_ticket_id IS NULL
                  AND p.payment_type IN ('collection', 'prize')
                  AND p.status IN ('completed', 'approved', 'cancelled')
             ) rec GROUP BY group_id",
            array_merge($ids, $ids)
        );

        $dueTotalsStmt = $pdo->prepare(
            "SELECT gt.group_id,
                    COALESCE(SUM(i.due_amount), 0) AS total_due,
                    COALESCE(SUM(i.paid_amount), 0) AS total_paid
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             WHERE gt.group_id IN ($placeholders)
             GROUP BY gt.group_id"
        );
        $dueTotalsStmt->execute($ids);
        $dueTotals = [];
        foreach ($dueTotalsStmt->fetchAll() as $r) {
            $dueTotals[(int) $r['group_id']] = [
                'total_due' => round((float) $r['total_due'], 2),
                'total_paid' => round((float) $r['total_paid'], 2),
            ];
        }

        $nextMonthDueStmt = $pdo->prepare(
            "SELECT gt.group_id, COALESCE(SUM(i.due_amount), 0) AS next_due
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             WHERE gt.group_id IN ($placeholders)
               AND i.installment_number = (
                   SELECT COALESCE(
                       MIN(CASE WHEN i2.status != 'paid' THEN i2.installment_number END),
                       MAX(i2.installment_number)
                   )
                   FROM installments i2
                   JOIN group_tickets gt2 ON gt2.id = i2.group_ticket_id
                   WHERE gt2.group_id = gt.group_id
               )
             GROUP BY gt.group_id"
        );
        $nextMonthDueStmt->execute($ids);
        $nextMonthDues = [];
        foreach ($nextMonthDueStmt->fetchAll() as $r) {
            $nextMonthDues[(int) $r['group_id']] = round((float) $r['next_due'], 2);
        }

        foreach ($rows as &$row) {
            $id = (int) $row['id'];
            $tCount = $tickets[$id] ?? 0;
            $aCount = $auctions[$id] ?? 0;
            $caCount = $completedAuctions[$id] ?? 0;
            $pCount = ($ticketPayments[$id] ?? 0) + ($auctionPayments[$id] ?? 0);
            $recCount = $recordedPayments[$id] ?? 0;
            $gTotalDue = $dueTotals[$id]['total_due'] ?? 0.0;
            $gTotalPaid = $dueTotals[$id]['total_paid'] ?? 0.0;

            $row['allocated_tickets'] = $tCount;
            $row['auctions_count'] = $aCount;
            $row['active_auctions_count'] = $activeAuctions[$id] ?? 0;
            $row['completed_auctions_count'] = $caCount;
            $row['active_payments_count'] = $pCount;
            $row['recorded_payments_count'] = $recCount;
            $row['is_chit_value_locked'] = $recCount > 0;
            $row['total_due_amount'] = $gTotalDue;
            $row['total_paid_amount'] = $gTotalPaid;
            $row['total_outstanding_amount'] = max(0.0, round($gTotalDue - $gTotalPaid, 2));
            $row['next_monthly_due_total'] = $nextMonthDues[$id] ?? 0.0;
            $row['can_delete'] = ($tCount === 0 && $aCount === 0);
            $row['can_cancel'] = (($row['status'] ?? '') === 'active' && $caCount === 0 && $pCount === 0);
        }

        return $rows;
    }

    public function hasRecordedPayments(int $groupId): bool
    {
        $pdo = Database::connection();
        $stmt = $pdo->prepare(
            "SELECT 1
             FROM payments p
             LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
             LEFT JOIN auctions a ON a.id = p.auction_id
             WHERE (gt.group_id = :gid1 OR a.group_id = :gid2)
               AND p.payment_type IN ('collection', 'prize')
               AND p.status IN ('completed', 'approved', 'cancelled')
             LIMIT 1"
        );
        $stmt->execute(['gid1' => $groupId, 'gid2' => $groupId]);
        return (bool) $stmt->fetchColumn();
    }

    /**
     * Automatically marks an active group as 'completed' when all auctions,
     * scheduled installments/months, and prize obligations are fully settled.
     */
    public function evaluateCompletion(\PDO $pdo, int $groupId): bool
    {
        $gStmt = $pdo->prepare('SELECT id, status, duration_months FROM chit_groups WHERE id = :id');
        $gStmt->execute(['id' => $groupId]);
        $group = $gStmt->fetch();
        if (!$group || ($group['status'] ?? '') !== 'active') {
            return false;
        }

        $duration = (int) ($group['duration_months'] ?? 0);
        if ($duration <= 0) {
            return false;
        }

        $tStmt = $pdo->prepare('SELECT COUNT(*) FROM group_tickets WHERE group_id = :gid');
        $tStmt->execute(['gid' => $groupId]);
        $ticketCount = (int) $tStmt->fetchColumn();
        if ($ticketCount <= 0) {
            return false;
        }

        $instTotalStmt = $pdo->prepare(
            'SELECT COUNT(*) FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             WHERE gt.group_id = :gid'
        );
        $instTotalStmt->execute(['gid' => $groupId]);
        $instTotal = (int) $instTotalStmt->fetchColumn();
        if ($instTotal < $ticketCount * $duration) {
            return false;
        }

        $unpaidStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             WHERE gt.group_id = :gid
               AND (i.status != 'paid' OR ROUND(i.due_amount - i.paid_amount, 2) > 0)"
        );
        $unpaidStmt->execute(['gid' => $groupId]);
        if ((int) $unpaidStmt->fetchColumn() > 0) {
            return false;
        }

        $schedAuctionsStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM auctions WHERE group_id = :gid AND status = 'scheduled'"
        );
        $schedAuctionsStmt->execute(['gid' => $groupId]);
        if ((int) $schedAuctionsStmt->fetchColumn() > 0) {
            return false;
        }

        $compAuctionsStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM auctions WHERE group_id = :gid AND status = 'completed'"
        );
        $compAuctionsStmt->execute(['gid' => $groupId]);
        if ((int) $compAuctionsStmt->fetchColumn() < $duration) {
            return false;
        }

        $unpaidPrizesStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM auctions a
             WHERE a.group_id = :gid
               AND a.status = 'completed'
               AND ROUND(COALESCE(a.prize_amount, 0) - COALESCE((
                   SELECT SUM(p.amount)
                   FROM payments p
                   WHERE p.auction_id = a.id
                     AND p.payment_type = 'prize'
                     AND p.status = 'completed'
               ), 0), 2) > 0"
        );
        $unpaidPrizesStmt->execute(['gid' => $groupId]);
        if ((int) $unpaidPrizesStmt->fetchColumn() > 0) {
            return false;
        }

        $upd = $pdo->prepare(
            "UPDATE chit_groups SET status = 'completed', updated_at = NOW() WHERE id = :id AND status = 'active'"
        );
        $upd->execute(['id' => $groupId]);
        return $upd->rowCount() > 0;
    }
}
