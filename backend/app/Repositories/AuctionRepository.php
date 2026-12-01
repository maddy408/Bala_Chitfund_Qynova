<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class AuctionRepository
{
    public function paginate(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'a.auction_date',
        string $sortDir = 'DESC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];

        if (!empty($filters['group_id'])) {
            $where[] = 'a.group_id = :group_id';
            $params['group_id'] = (int) $filters['group_id'];
        }
        if (!empty($filters['status']) && $filters['status'] !== 'all') {
            $where[] = 'a.status = :status';
            $params['status'] = $filters['status'];
        }
        if (!empty($filters['auction_type']) && $filters['auction_type'] !== 'all') {
            $where[] = 'a.auction_type = :auction_type';
            $params['auction_type'] = $filters['auction_type'];
        }
        if (!empty($filters['from_date'])) {
            $where[] = 'a.auction_date >= :from_date';
            $params['from_date'] = $filters['from_date'];
        }
        if (!empty($filters['to_date'])) {
            $where[] = 'a.auction_date <= :to_date';
            $params['to_date'] = $filters['to_date'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsJoinsForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(g.name LIKE :s1 OR g.group_code LIKE :s2 OR m.name LIKE :s3)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $needsJoinsForCount = true;
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';
        $countJoins = $needsJoinsForCount
            ? 'JOIN chit_groups g ON g.id = a.group_id LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id LEFT JOIN members m ON m.id = gt.member_id'
            : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM auctions a $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT a.id, a.group_id, a.installment_number, a.auction_date, a.auction_time, a.auction_type,
                       a.min_starting_amount, a.max_starting_amount, a.expected_discount_amount,
                       a.status, a.winning_ticket_id, a.discount_amount, a.dividend_per_ticket, a.prize_amount,
                       a.finalized_at, a.created_at,
                       g.name AS group_name, g.group_code, g.status AS group_status,
                       gt.ticket_number AS winning_ticket_number, m.name AS winning_member_name
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                LEFT JOIN members m ON m.id = gt.member_id
                $whereSql
                ORDER BY $sortExpr $sortDir, a.id DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $this->attachFlags($stmt->fetchAll()), 'total' => $total];
    }

    public function list(?int $groupId): array
    {
        $res = $this->paginate(['group_id' => $groupId], 1, Paginator::MAX_LIMIT);
        return $res['data'];
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT a.*, g.name AS group_name, g.group_code, g.chit_value, g.ticket_count, g.status AS group_status,
                    m.id AS winning_member_id, m.name AS winning_member_name, m.phone AS winning_member_phone,
                    gt.ticket_number AS winning_ticket_number
             FROM auctions a
             JOIN chit_groups g ON g.id = a.group_id
             LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
             LEFT JOIN members m ON m.id = gt.member_id
             WHERE a.id = :id'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        return $this->attachFlags([$row])[0];
    }

    public function isInstallmentNumberUsed(int $groupId, int $installmentNumber): bool
    {
        $stmt = Database::connection()->prepare(
            'SELECT COUNT(*) FROM auctions WHERE group_id = :group_id AND installment_number = :n'
        );
        $stmt->execute(['group_id' => $groupId, 'n' => $installmentNumber]);
        return ((int) $stmt->fetchColumn()) > 0;
    }

    public function create(array $data, ?int $createdBy): int
    {
        $stmt = Database::connection()->prepare(
            'INSERT INTO auctions (
                group_id, installment_number, auction_date, auction_time, auction_type,
                min_starting_amount, max_starting_amount, expected_discount_amount,
                status, notes, created_by, created_at, updated_at
             ) VALUES (
                :group_id, :installment_number, :auction_date, :auction_time, :auction_type,
                :min_starting_amount, :max_starting_amount, :expected_discount_amount,
                :status, :notes, :created_by, NOW(), NOW()
             )'
        );
        $stmt->execute([
            'group_id' => $data['group_id'],
            'installment_number' => $data['installment_number'],
            'auction_date' => $data['auction_date'],
            'auction_time' => ($data['auction_time'] ?? '') === '' ? null : $data['auction_time'],
            'auction_type' => $data['auction_type'] ?? 'physical',
            'min_starting_amount' => $data['min_starting_amount'],
            'max_starting_amount' => $data['max_starting_amount'],
            'expected_discount_amount' => $data['expected_discount_amount'] ?? null,
            'status' => 'scheduled',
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
            'installment_number',
            'auction_date',
            'auction_time',
            'auction_type',
            'min_starting_amount',
            'max_starting_amount',
            'expected_discount_amount',
            'notes',
        ];
        foreach ($allowed as $field) {
            if (array_key_exists($field, $data)) {
                $fields[] = "$field = :$field";
                $params[$field] = $data[$field] === '' ? null : $data[$field];
            }
        }
        if (empty($fields)) {
            return;
        }
        $fields[] = 'updated_at = NOW()';
        $sql = 'UPDATE auctions SET ' . implode(', ', $fields) . ' WHERE id = :id';
        Database::connection()->prepare($sql)->execute($params);
    }

    public function finalize(PDO $pdo, int $auctionId, array $data, int $userId): void
    {
        $stmt = $pdo->prepare(
            "UPDATE auctions SET
                winning_ticket_id = :winning_ticket_id,
                discount_amount = :discount_amount,
                dividend_per_ticket = :dividend_per_ticket,
                prize_amount = :prize_amount,
                status = 'completed',
                finalized_at = NOW(),
                finalized_by = :finalized_by,
                updated_at = NOW()
             WHERE id = :id"
        );
        $stmt->execute([
            'winning_ticket_id' => $data['winning_ticket_id'],
            'discount_amount' => $data['discount_amount'],
            'dividend_per_ticket' => $data['dividend_per_ticket'],
            'prize_amount' => $data['prize_amount'],
            'finalized_by' => $userId,
            'id' => $auctionId,
        ]);
    }

    public function completedAuctionsNeedingPrizeWorkflowPaginated(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'a.finalized_at',
        string $sortDir = 'DESC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = ["a.status = 'completed'"];
        $params = [];

        if (!empty($filters['group_id'])) {
            $where[] = 'a.group_id = :group_id';
            $params['group_id'] = (int) $filters['group_id'];
        }

        $workflowStatus = trim((string) ($filters['workflow_status'] ?? ''));
        $needsPaymentJoinForCount = false;
        if ($workflowStatus === 'disbursed') {
            $where[] = "p.status = 'completed'";
            $needsPaymentJoinForCount = true;
        } elseif ($workflowStatus === 'approved_pending_disbursement') {
            $where[] = "(p.status IS NULL OR p.status != 'completed') AND a.prize_approved_at IS NOT NULL";
            $needsPaymentJoinForCount = true;
        } elseif ($workflowStatus === 'pending_approval') {
            $where[] = "(p.status IS NULL OR p.status != 'completed') AND a.prize_approved_at IS NULL";
            $needsPaymentJoinForCount = true;
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsFullJoinForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(g.name LIKE :s1 OR g.group_code LIKE :s2 OR m.name LIKE :s3 OR m.phone LIKE :s4 OR p.receipt_number LIKE :s5)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $needsPaymentJoinForCount = true;
            $needsFullJoinForCount = true;
        }

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $countJoins = '';
        if ($needsFullJoinForCount) {
            $countJoins = "JOIN chit_groups g ON g.id = a.group_id
                           JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                           JOIN members m ON m.id = gt.member_id
                           LEFT JOIN payments p ON p.auction_id = a.id AND p.payment_type = 'prize' AND p.status != 'cancelled'";
        } elseif ($needsPaymentJoinForCount) {
            $countJoins = "LEFT JOIN payments p ON p.auction_id = a.id AND p.payment_type = 'prize' AND p.status != 'cancelled'";
        }

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM auctions a $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT a.id, a.group_id, a.installment_number, a.auction_date, a.winning_ticket_id,
                       a.prize_amount, a.prize_approved_at, a.prize_approved_by, a.finalized_at,
                       g.name AS group_name, g.group_code, g.status AS group_status,
                       gt.ticket_number AS winning_ticket_number,
                       m.id AS winning_member_id, m.name AS winning_member_name, m.phone AS winning_member_phone,
                       p.id AS payment_id, p.status AS payment_status, p.amount AS paid_amount,
                       p.payment_mode, p.payment_date, p.receipt_number
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                JOIN members m ON m.id = gt.member_id
                LEFT JOIN payments p ON p.auction_id = a.id AND p.payment_type = 'prize' AND p.status != 'cancelled'
                $whereSql
                ORDER BY $sortExpr $sortDir, a.id DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

    public function findPrizeWorkflowRow(int $auctionId): ?array
    {
        $sql = "SELECT a.id, a.group_id, a.installment_number, a.auction_date, a.winning_ticket_id,
                       a.prize_amount, a.prize_approved_at, a.prize_approved_by, a.finalized_at,
                       g.name AS group_name, g.group_code, g.status AS group_status,
                       gt.ticket_number AS winning_ticket_number,
                       m.id AS winning_member_id, m.name AS winning_member_name, m.phone AS winning_member_phone,
                       p.id AS payment_id, p.status AS payment_status, p.amount AS paid_amount,
                       p.payment_mode, p.payment_date, p.receipt_number
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                JOIN members m ON m.id = gt.member_id
                LEFT JOIN payments p ON p.auction_id = a.id AND p.payment_type = 'prize' AND p.status != 'cancelled'
                WHERE a.id = :id AND a.status = 'completed'
                LIMIT 1";
        $stmt = Database::connection()->prepare($sql);
        $stmt->execute(['id' => $auctionId]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function completedAuctionsNeedingPrizeWorkflow(): array
    {
        $res = $this->completedAuctionsNeedingPrizeWorkflowPaginated([], 1, Paginator::MAX_LIMIT);
        return $res['data'];
    }

    public function approvePrize(int $auctionId, int $userId): void
    {
        Database::connection()
            ->prepare('UPDATE auctions SET prize_approved_at = NOW(), prize_approved_by = :user_id, updated_at = NOW() WHERE id = :id')
            ->execute(['user_id' => $userId, 'id' => $auctionId]);
    }

    public function revokePrizeApproval(int $auctionId): void
    {
        Database::connection()
            ->prepare('UPDATE auctions SET prize_approved_at = NULL, prize_approved_by = NULL, updated_at = NOW() WHERE id = :id')
            ->execute(['id' => $auctionId]);
    }

    public function delete(int $id): void
    {
        Database::connection()
            ->prepare('DELETE FROM auctions WHERE id = :id')
            ->execute(['id' => $id]);
    }

    public function cancelScheduled(int $id): void
    {
        Database::connection()
            ->prepare("UPDATE auctions SET status = 'cancelled', updated_at = NOW() WHERE id = :id")
            ->execute(['id' => $id]);
    }

    public function cancelCompleted(PDO $pdo, int $id): void
    {
        $pdo->prepare(
            "UPDATE auctions SET
                status = 'cancelled',
                prize_approved_at = NULL,
                prize_approved_by = NULL,
                updated_at = NOW()
             WHERE id = :id"
        )->execute(['id' => $id]);
    }

    private function attachFlags(array $rows): array
    {
        if (empty($rows)) {
            return $rows;
        }

        $pdo = Database::connection();
        $ids = array_values(array_unique(array_map(fn ($r) => (int) $r['id'], $rows)));
        $placeholders = implode(',', array_fill(0, count($ids), '?'));

        $fetchMap = function (string $sql) use ($pdo, $ids): array {
            $stmt = $pdo->prepare($sql);
            $stmt->execute($ids);
            $map = [];
            foreach ($stmt->fetchAll() as $row) {
                $map[(int) $row['auction_id']] = (int) $row['cnt'];
            }
            return $map;
        };

        $bids = $fetchMap("SELECT auction_id, COUNT(*) AS cnt FROM auction_bids WHERE auction_id IN ($placeholders) GROUP BY auction_id");
        $dividends = $fetchMap("SELECT auction_id, COUNT(*) AS cnt FROM dividends WHERE auction_id IN ($placeholders) GROUP BY auction_id");
        $activePrizes = $fetchMap(
            "SELECT auction_id, COUNT(*) AS cnt FROM payments WHERE auction_id IN ($placeholders) AND payment_type = 'prize' AND status != 'cancelled' GROUP BY auction_id"
        );
        $allPayments = $fetchMap(
            "SELECT auction_id, COUNT(*) AS cnt FROM payments WHERE auction_id IN ($placeholders) GROUP BY auction_id"
        );

        foreach ($rows as &$row) {
            $id = (int) $row['id'];
            $bCount = $bids[$id] ?? 0;
            $dCount = $dividends[$id] ?? 0;
            $apCount = $activePrizes[$id] ?? 0;
            $anyPayCount = $allPayments[$id] ?? 0;
            $status = $row['status'] ?? '';
            $groupStatus = $row['group_status'] ?? 'active';

            $row['bids_count'] = $bCount;
            $row['dividends_count'] = $dCount;
            $row['active_prize_payments_count'] = $apCount;
            $row['can_delete'] = ($status === 'scheduled' && $bCount === 0 && $dCount === 0 && $anyPayCount === 0);
            $row['can_cancel'] = ($groupStatus !== 'completed')
                && ($status === 'scheduled' || ($status === 'completed' && $apCount === 0));
        }

        return $rows;
    }
}
