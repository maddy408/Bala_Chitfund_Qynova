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

        $sequenceExpr = "CASE
            WHEN a.status = 'cancelled' THEN NULL
            ELSE (
                SELECT COUNT(*)
                FROM auctions a2
                WHERE a2.group_id = a.group_id
                  AND a2.status != 'cancelled'
                  AND (
                      a2.installment_number < a.installment_number
                      OR (a2.installment_number = a.installment_number AND a2.id <= a.id)
                  )
            )
        END";

        $sql = "SELECT a.id, a.group_id, a.installment_number, $sequenceExpr AS auction_sequence_number,
                       a.auction_date, a.auction_time, a.auction_type,
                       a.min_starting_amount, a.max_starting_amount, a.expected_discount_amount,
                       a.status, a.winning_ticket_id, a.discount_amount, a.dividend_per_ticket, a.prize_amount,
                       a.finalized_at, a.created_at,
                       g.name AS group_name, g.group_code, g.status AS group_status,
                       g.duration_months AS group_duration_months,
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

        $rows = array_map(function (array $row): array {
            $row['auction_sequence_number'] = $row['auction_sequence_number'] !== null
                ? (int) $row['auction_sequence_number']
                : null;
            return $row;
        }, $stmt->fetchAll());

        return ['data' => $this->attachFlags($rows), 'total' => $total];
    }

    public function list(?int $groupId): array
    {
        $res = $this->paginate(['group_id' => $groupId], 1, Paginator::MAX_LIMIT);
        return $res['data'];
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            "SELECT a.*,
                    CASE
                        WHEN a.status = 'cancelled' THEN NULL
                        ELSE (
                            SELECT COUNT(*)
                            FROM auctions a2
                            WHERE a2.group_id = a.group_id
                              AND a2.status != 'cancelled'
                              AND (
                                  a2.installment_number < a.installment_number
                                  OR (a2.installment_number = a.installment_number AND a2.id <= a.id)
                              )
                        )
                    END AS auction_sequence_number,
                    g.name AS group_name, g.group_code, g.chit_value, g.ticket_count, g.status AS group_status,
                    g.monthly_installment, g.start_date AS group_start_date, g.duration_months AS group_duration_months,
                    g.winner_extra_monthly_amount AS group_winner_extra_monthly_amount,
                    g.winner_extra_effective_date AS group_winner_extra_effective_date,
                    m.id AS winning_member_id, m.name AS winning_member_name, m.phone AS winning_member_phone,
                    gt.ticket_number AS winning_ticket_number
             FROM auctions a
             JOIN chit_groups g ON g.id = a.group_id
             LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
             LEFT JOIN members m ON m.id = gt.member_id
             WHERE a.id = :id"
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        $row['auction_sequence_number'] = $row['auction_sequence_number'] !== null
            ? (int) $row['auction_sequence_number']
            : null;
        $groupExtra = round((float) ($row['group_winner_extra_monthly_amount'] ?? 0), 2);
        $row['applicable_winner_extra_amount'] = $groupExtra > 0 ? $groupExtra : 0.0;

        $monthNumber = (int) ($row['auction_sequence_number'] ?? $row['installment_number'] ?? 0);
        if (!empty($row['group_start_date']) && $monthNumber >= 1) {
            $baseMonth = new \DateTimeImmutable(substr((string) $row['group_start_date'], 0, 7) . '-01');
            $row['auction_month_label'] = $baseMonth->modify('+' . ($monthNumber - 1) . ' months')->format('F Y');
        } elseif (!empty($row['auction_date'])) {
            $row['auction_month_label'] = (new \DateTimeImmutable((string) $row['auction_date']))->format('F Y');
        } else {
            $row['auction_month_label'] = null;
        }

        return $this->attachFlags([$row])[0];
    }

    public function isInstallmentNumberUsed(int $groupId, int $installmentNumber, ?int $excludeAuctionId = null): bool
    {
        $sql = "SELECT COUNT(*) FROM auctions WHERE group_id = :group_id AND installment_number = :n AND status != 'cancelled'";
        $params = ['group_id' => $groupId, 'n' => $installmentNumber];
        if ($excludeAuctionId !== null) {
            $sql .= ' AND id != :exclude_id';
            $params['exclude_id'] = $excludeAuctionId;
        }
        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return ((int) $stmt->fetchColumn()) > 0;
    }

    /**
     * Returns the next sequential month/installment number for a specific chit group,
     * ignoring other groups and cancelled/deleted auctions.
     */
    public function nextInstallmentNumber(int $groupId): int
    {
        $stmt = Database::connection()->prepare(
            "SELECT installment_number FROM auctions WHERE group_id = :group_id AND status != 'cancelled' ORDER BY installment_number ASC"
        );
        $stmt->execute(['group_id' => $groupId]);
        $used = array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN));
        $candidate = 1;
        foreach ($used as $num) {
            if ($num === $candidate) {
                $candidate++;
            } elseif ($num > $candidate) {
                break;
            }
        }
        return $candidate;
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

    public function finalize(PDO $pdo, int $auctionId, array $data, ?int $userId): void
    {
        $actorId = ($userId !== null && $userId > 0) ? $userId : null;
        $stmt = $pdo->prepare(
            "UPDATE auctions SET
                winning_ticket_id = :winning_ticket_id,
                discount_amount = :discount_amount,
                dividend_per_ticket = :dividend_per_ticket,
                prize_amount = :prize_amount,
                winner_extra_monthly_amount = :winner_extra_monthly_amount,
                prize_approved_at = NOW(),
                prize_approved_by = :prize_approved_by,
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
            'winner_extra_monthly_amount' => $data['winner_extra_monthly_amount'] ?? 0.0,
            'prize_approved_by' => $actorId,
            'finalized_by' => $actorId,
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
            $where[] = 'COALESCE(ps.total_paid, 0) > 0 AND ROUND(a.prize_amount - COALESCE(ps.total_paid, 0), 2) <= 0';
            $needsPaymentJoinForCount = true;
        } elseif ($workflowStatus === 'partially_paid') {
            $where[] = 'COALESCE(ps.total_paid, 0) > 0 AND ROUND(a.prize_amount - COALESCE(ps.total_paid, 0), 2) > 0';
            $needsPaymentJoinForCount = true;
        } elseif ($workflowStatus === 'approved_pending_disbursement' || $workflowStatus === 'unpaid' || $workflowStatus === 'pending_settlement') {
            $where[] = 'COALESCE(ps.total_paid, 0) <= 0';
            $needsPaymentJoinForCount = true;
        } elseif ($workflowStatus === 'pending_approval') {
            $where[] = 'COALESCE(ps.total_paid, 0) <= 0 AND a.prize_approved_at IS NULL';
            $needsPaymentJoinForCount = true;
        }

        $fromDate = trim((string) ($filters['from_date'] ?? ''));
        $toDate = trim((string) ($filters['to_date'] ?? ''));
        if ($fromDate !== '' || $toDate !== '') {
            $dateConds = ["dp.auction_id = a.id", "dp.payment_type = 'prize'", "dp.status = 'completed'"];
            if ($fromDate !== '') {
                $dateConds[] = 'dp.payment_date >= :from_date';
                $params['from_date'] = $fromDate;
            }
            if ($toDate !== '') {
                $dateConds[] = 'dp.payment_date <= :to_date';
                $params['to_date'] = $toDate;
            }
            $where[] = 'EXISTS (SELECT 1 FROM payments dp WHERE ' . implode(' AND ', $dateConds) . ')';
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsFullJoinForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = "(g.name LIKE :s1 OR g.group_code LIKE :s2 OR m.name LIKE :s3 OR m.phone LIKE :s4 OR EXISTS (SELECT 1 FROM payments sp WHERE sp.auction_id = a.id AND sp.payment_type = 'prize' AND sp.status != 'cancelled' AND sp.receipt_number LIKE :s5))";
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $needsFullJoinForCount = true;
        }

        $prizeSummarySql = "LEFT JOIN (
                                SELECT auction_id,
                                       SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END) AS total_paid,
                                       COUNT(CASE WHEN status = 'completed' THEN 1 END) AS payment_count,
                                       MAX(CASE WHEN status = 'completed' THEN id END) AS latest_payment_id
                                FROM payments
                                WHERE payment_type = 'prize' AND status != 'cancelled'
                                GROUP BY auction_id
                            ) ps ON ps.auction_id = a.id";

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $countJoins = '';
        if ($needsFullJoinForCount) {
            $countJoins = "JOIN chit_groups g ON g.id = a.group_id
                           JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                           JOIN members m ON m.id = gt.member_id";
            if ($needsPaymentJoinForCount) {
                $countJoins .= "\n                           $prizeSummarySql";
            }
        } elseif ($needsPaymentJoinForCount) {
            $countJoins = $prizeSummarySql;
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
                       COALESCE(ps.total_paid, 0) AS paid_amount,
                       COALESCE(ps.payment_count, 0) AS payment_count,
                       lp.id AS payment_id, lp.status AS payment_status, lp.amount AS last_paid_amount,
                       lp.payment_mode, lp.payment_date, lp.receipt_number,
                       lp.cheque_number, lp.cheque_date, lp.cheque_bank
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                JOIN members m ON m.id = gt.member_id
                $prizeSummarySql
                LEFT JOIN payments lp ON lp.id = ps.latest_payment_id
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
                       COALESCE(ps.total_paid, 0) AS paid_amount,
                       COALESCE(ps.payment_count, 0) AS payment_count,
                       lp.id AS payment_id, lp.status AS payment_status, lp.amount AS last_paid_amount,
                       lp.payment_mode, lp.payment_date, lp.receipt_number,
                       lp.cheque_number, lp.cheque_date, lp.cheque_bank
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                JOIN members m ON m.id = gt.member_id
                LEFT JOIN (
                    SELECT auction_id,
                           SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END) AS total_paid,
                           COUNT(CASE WHEN status = 'completed' THEN 1 END) AS payment_count,
                           MAX(CASE WHEN status = 'completed' THEN id END) AS latest_payment_id
                    FROM payments
                    WHERE payment_type = 'prize' AND status != 'cancelled'
                    GROUP BY auction_id
                ) ps ON ps.auction_id = a.id
                LEFT JOIN payments lp ON lp.id = ps.latest_payment_id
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
