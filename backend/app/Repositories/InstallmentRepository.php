<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class InstallmentRepository
{
    /**
     * Adds $monthsToAdd calendar months to a YYYY-MM-DD date, clamping the day
     * to the last day of the target month (e.g. 2026-01-29 + 1 month -> 2026-02-28).
     */
    private function addMonthsClamped(string $startDate, int $monthsToAdd): \DateTimeImmutable
    {
        $start = new \DateTimeImmutable($startDate);
        if ($monthsToAdd === 0) {
            return $start;
        }
        $origDay = (int) $start->format('d');
        $firstOfTargetMonth = $start->modify('first day of this month')->modify(($monthsToAdd >= 0 ? '+' : '') . $monthsToAdd . ' months');
        $daysInTargetMonth = (int) $firstOfTargetMonth->format('t');
        $targetDay = min($origDay, $daysInTargetMonth);
        return $firstOfTargetMonth->setDate(
            (int) $firstOfTargetMonth->format('Y'),
            (int) $firstOfTargetMonth->format('m'),
            $targetDay
        );
    }

    public function generateSchedule(PDO $pdo, int $groupTicketId, int $durationMonths, float $monthlyInstallment, string $startDate): void
    {
        $stmt = $pdo->prepare(
            'INSERT INTO installments (group_ticket_id, installment_number, due_date, due_amount, paid_amount, status, created_at, updated_at)
             VALUES (:group_ticket_id, :installment_number, :due_date, :due_amount, 0, :status, NOW(), NOW())'
        );

        $today = new \DateTimeImmutable('today');

        for ($i = 1; $i <= $durationMonths; $i++) {
            $dueDate = $this->addMonthsClamped($startDate, $i - 1);
            $stmt->execute([
                'group_ticket_id' => $groupTicketId,
                'installment_number' => $i,
                'due_date' => $dueDate->format('Y-m-d'),
                'due_amount' => $monthlyInstallment,
                'status' => $dueDate < $today ? 'overdue' : 'pending',
            ]);
        }
    }

    /**
     * Synchronizes applicable future unpaid installment schedules for all tickets in a group
     * when duration, monthly installment, or start date is edited.
     * Preserves all paid/partially-paid installments, completed-auction periods, and winner_extra_amount.
     */
    public function syncScheduleForGroup(
        PDO $pdo,
        int $groupId,
        int $durationMonths,
        float $monthlyInstallment,
        string $startDate,
        int $minFutureInstallment = 0
    ): void {
        $ticketStmt = $pdo->prepare('SELECT id FROM group_tickets WHERE group_id = :group_id');
        $ticketStmt->execute(['group_id' => $groupId]);
        $ticketIds = $ticketStmt->fetchAll(PDO::FETCH_COLUMN);
        if (empty($ticketIds)) {
            return;
        }

        $today = new \DateTimeImmutable('today');

        $updateStmt = $pdo->prepare(
            'UPDATE installments
             SET due_date = :due_date,
                 due_amount = ROUND(:due_amount + COALESCE(winner_extra_amount, 0), 2),
                 status = :status,
                 updated_at = NOW()
             WHERE group_ticket_id = :group_ticket_id
               AND installment_number = :installment_number
               AND installment_number > :min_future_installment
               AND paid_amount = 0'
        );
        $insertStmt = $pdo->prepare(
            'INSERT INTO installments (group_ticket_id, installment_number, due_date, due_amount, paid_amount, status, created_at, updated_at)
             VALUES (:group_ticket_id, :installment_number, :due_date, :due_amount, 0, :status, NOW(), NOW())'
        );
        $deleteExcessStmt = $pdo->prepare(
            'DELETE FROM installments
             WHERE group_ticket_id = :group_ticket_id
               AND installment_number > :duration
               AND paid_amount = 0'
        );
        $existingStmt = $pdo->prepare(
            'SELECT installment_number FROM installments WHERE group_ticket_id = :group_ticket_id'
        );

        foreach ($ticketIds as $ticketId) {
            $tid = (int) $ticketId;
            $existingStmt->execute(['group_ticket_id' => $tid]);
            $existingNums = array_flip(array_map('intval', $existingStmt->fetchAll(PDO::FETCH_COLUMN)));

            for ($i = 1; $i <= $durationMonths; $i++) {
                $dueDate = $this->addMonthsClamped($startDate, $i - 1);
                $status = $dueDate < $today ? 'overdue' : 'pending';
                if (isset($existingNums[$i])) {
                    if ($i > $minFutureInstallment) {
                        $updateStmt->execute([
                            'group_ticket_id' => $tid,
                            'installment_number' => $i,
                            'min_future_installment' => $minFutureInstallment,
                            'due_date' => $dueDate->format('Y-m-d'),
                            'due_amount' => $monthlyInstallment,
                            'status' => $status,
                        ]);
                    }
                } else {
                    $insertStmt->execute([
                        'group_ticket_id' => $tid,
                        'installment_number' => $i,
                        'due_date' => $dueDate->format('Y-m-d'),
                        'due_amount' => $monthlyInstallment,
                        'status' => $status,
                    ]);
                }
            }

            $deleteExcessStmt->execute([
                'group_ticket_id' => $tid,
                'duration' => $durationMonths,
            ]);
        }
    }

    public function forGroupPaginated(
        int $groupId,
        ?int $ticketId,
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'i.installment_number',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();
        $pdo->exec(
            "UPDATE installments SET status = 'overdue'
             WHERE status IN ('pending', 'partial') AND paid_amount < due_amount AND due_date < CURDATE()
               AND group_ticket_id IN (SELECT id FROM group_tickets WHERE group_id = " . (int) $groupId . ")"
        );
        $offset = ($page - 1) * $limit;

        $where = ['gt.group_id = :group_id'];
        $params = ['group_id' => $groupId];

        if ($ticketId !== null && $ticketId > 0) {
            $where[] = 'i.group_ticket_id = :group_ticket_id';
            $params['group_ticket_id'] = $ticketId;
        }
        if (!empty($filters['status']) && $filters['status'] !== 'all') {
            $where[] = 'i.status = :status';
            $params['status'] = $filters['status'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsMemberJoinForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(m.name LIKE :s1 OR m.phone LIKE :s2 OR CAST(gt.ticket_number AS CHAR) LIKE :s3)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $needsMemberJoinForCount = true;
        }

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $countJoin = 'JOIN group_tickets gt ON gt.id = i.group_ticket_id' .
            ($needsMemberJoinForCount ? ' JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)' : '');

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM installments i $countJoin $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT i.id, i.group_ticket_id, i.installment_number, i.due_date, i.due_amount, i.winner_extra_amount, i.paid_amount, i.status,
                       gt.ticket_number, m.name AS member_name, m.phone AS member_phone
                FROM installments i
                JOIN group_tickets gt ON gt.id = i.group_ticket_id
                JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
                $whereSql
                ORDER BY $sortExpr $sortDir, gt.ticket_number ASC, i.id ASC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

    public function forGroup(int $groupId): array
    {
        $pdo = Database::connection();
        $pdo->exec(
            "UPDATE installments SET status = 'overdue'
             WHERE status IN ('pending', 'partial') AND paid_amount < due_amount AND due_date < CURDATE()
               AND group_ticket_id IN (SELECT id FROM group_tickets WHERE group_id = " . (int) $groupId . ")"
        );
        $stmt = $pdo->prepare(
            'SELECT i.*, gt.ticket_number, m.name AS member_name, m.phone AS member_phone
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
             WHERE gt.group_id = :group_id
             ORDER BY i.installment_number ASC, gt.ticket_number ASC'
        );
        $stmt->execute(['group_id' => $groupId]);
        return $stmt->fetchAll();
    }

    private function buildDueWhere(array $filters): array
    {
        $view = trim((string) ($filters['view'] ?? ''));
        $month = trim((string) ($filters['month'] ?? ''));
        $status = trim((string) ($filters['status'] ?? ''));

        $where = ["g.status != 'cancelled'"];
        $params = [];

        if ($view === 'overdue') {
            if ($status === 'partial') {
                $where[] = "(i.status != 'paid' AND i.paid_amount > 0 AND i.due_date < CURDATE() AND i.paid_amount < i.due_amount)";
            } else {
                $where[] = "(i.status != 'paid' AND i.due_date < CURDATE() AND i.paid_amount < i.due_amount)";
            }
        } elseif ($month !== '' && preg_match('/^\d{4}-\d{2}$/', $month)) {
            $monthStart = $month . '-01';
            $monthEnd = (new \DateTimeImmutable($monthStart))->modify('last day of this month')->format('Y-m-d');
            $where[] = 'i.due_date >= :month_start AND i.due_date <= :month_end';
            $params['month_start'] = $monthStart;
            $params['month_end'] = $monthEnd;

            if ($status === 'paid') {
                $where[] = "(i.status = 'paid' OR i.paid_amount >= i.due_amount)";
            } elseif ($status === 'collected') {
                $where[] = 'i.paid_amount > 0';
            } elseif ($status === 'unpaid') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount";
            } elseif ($status === 'pending') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount AND i.due_date >= CURDATE()";
            } elseif ($status === 'overdue') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount AND i.due_date < CURDATE()";
            } elseif ($status === 'partial') {
                $where[] = "i.status != 'paid' AND i.paid_amount > 0 AND i.paid_amount < i.due_amount";
            } else {
                $where[] = "(i.status = 'paid' OR i.paid_amount >= i.due_amount OR (i.status IN ('pending', 'partial', 'overdue') AND i.paid_amount < i.due_amount))";
            }
        } else {
            $toDate = trim((string) ($filters['to_date'] ?? ''));
            if ($toDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $toDate)) {
                $where[] = 'i.due_date <= :to_date';
                $params['to_date'] = $toDate;
            } else {
                $where[] = 'i.due_date <= CURDATE()';
            }
            if ($status === 'paid') {
                $where[] = "(i.status = 'paid' OR i.paid_amount >= i.due_amount)";
            } elseif ($status === 'collected') {
                $where[] = 'i.paid_amount > 0';
            } elseif ($status === 'pending') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount AND i.due_date >= CURDATE()";
            } elseif ($status === 'overdue') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount AND i.due_date < CURDATE()";
            } elseif ($status === 'partial') {
                $where[] = "i.status != 'paid' AND i.paid_amount > 0 AND i.paid_amount < i.due_amount";
            } else {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount";
            }
        }

        $groupId = !empty($filters['group_id']) ? (int) $filters['group_id'] : null;
        if ($groupId) {
            $where[] = 'gt.group_id = :group_id';
            $params['group_id'] = $groupId;
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsMemberJoin = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(m.name LIKE :s1 OR m.phone LIKE :s2 OR m.member_code LIKE :s3 OR g.name LIKE :s4 OR g.group_code LIKE :s5 OR CAST(gt.ticket_number AS CHAR) LIKE :s6)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $params['s6'] = $like;
            $needsMemberJoin = true;
        }

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $joins = ' JOIN group_tickets gt ON gt.id = i.group_ticket_id JOIN chit_groups g ON g.id = gt.group_id'
            . ($needsMemberJoin ? ' JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)' : '');

        return [$whereSql, $joins, $params, $needsMemberJoin];
    }

    public function dueListPaginated(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'i.due_date',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();

        // Keep status accurate for unpaid/partially paid installments whose due date has passed.
        $pdo->exec(
            "UPDATE installments SET status = 'overdue' WHERE status IN ('pending', 'partial') AND paid_amount < due_amount AND due_date < CURDATE()"
        );

        if (!empty($filters['grouped'])) {
            return $this->dueListGroupedPaginated($filters, $page, $limit, $sortExpr, $sortDir);
        }

        [$whereSql, $countJoins, $params, $needsMemberJoinForCount] = $this->buildDueWhere($filters);

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM installments i $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $offset = ($page - 1) * $limit;
        $canDeferJoin = $offset >= 500 && !$needsMemberJoinForCount && str_starts_with($sortExpr, 'i.');

        if ($canDeferJoin) {
            $sql = "SELECT i.id, i.group_ticket_id, i.installment_number, i.due_date, i.due_amount, i.winner_extra_amount, i.paid_amount, i.status,
                           gt.ticket_number, gt.group_id, g.name AS group_name, g.group_code, g.status AS group_status, g.monthly_installment AS base_monthly_installment,
                           m.id AS member_id, m.name AS member_name, m.member_code, m.phone AS member_phone
                    FROM installments i
                    JOIN (
                        SELECT i.id
                        FROM installments i
                        $countJoins
                        $whereSql
                        ORDER BY $sortExpr $sortDir, i.id $sortDir
                        LIMIT :limit OFFSET :offset
                    ) page_ids ON page_ids.id = i.id
                    JOIN group_tickets gt ON gt.id = i.group_ticket_id
                    JOIN chit_groups g ON g.id = gt.group_id
                    JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
                    ORDER BY $sortExpr $sortDir, i.id $sortDir";
        } else {
            $sql = "SELECT i.id, i.group_ticket_id, i.installment_number, i.due_date, i.due_amount, i.winner_extra_amount, i.paid_amount, i.status,
                           gt.ticket_number, gt.group_id, g.name AS group_name, g.group_code, g.status AS group_status, g.monthly_installment AS base_monthly_installment,
                           m.id AS member_id, m.name AS member_name, m.member_code, m.phone AS member_phone
                    FROM installments i
                    JOIN group_tickets gt ON gt.id = i.group_ticket_id
                    JOIN chit_groups g ON g.id = gt.group_id
                    JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
                    $whereSql
                    ORDER BY $sortExpr $sortDir, i.id $sortDir
                    LIMIT :limit OFFSET :offset";
        }

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

    private function dueListGroupedPaginated(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'i.due_date',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();
        [$whereSql, $baseJoins, $params, $hasMemberJoin] = $this->buildDueWhere($filters);
        $joins = $baseJoins . ($hasMemberJoin ? '' : ' JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)');

        $countStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM (
                SELECT COALESCE(i.member_id, gt.member_id) AS member_id, gt.group_id, i.installment_number
                FROM installments i
                $joins
                $whereSql
                GROUP BY COALESCE(i.member_id, gt.member_id), gt.group_id, i.installment_number
            ) grouped_due"
        );
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $groupSortExpr = match ($sortExpr) {
            'i.due_date' => 'MIN(i.due_date)',
            'i.installment_number' => 'i.installment_number',
            'i.due_amount' => 'SUM(i.due_amount)',
            'm.name' => 'MIN(m.name)',
            'g.name' => 'MIN(g.name)',
            'i.status' => "CASE WHEN SUM(i.paid_amount) >= SUM(i.due_amount) THEN 'paid' WHEN MIN(CASE WHEN i.due_date < CURDATE() AND i.paid_amount < i.due_amount AND i.status != 'paid' THEN 0 ELSE 1 END) = 0 THEN 'overdue' WHEN SUM(i.paid_amount) > 0 THEN 'partial' ELSE 'pending' END",
            default => 'MIN(i.due_date)',
        };

        $offset = ($page - 1) * $limit;
        $keySql = "SELECT COALESCE(i.member_id, gt.member_id) AS member_id, gt.group_id, i.installment_number
                   FROM installments i
                   $joins
                   $whereSql
                   GROUP BY COALESCE(i.member_id, gt.member_id), gt.group_id, i.installment_number
                   ORDER BY $groupSortExpr $sortDir, MIN(m.name) ASC, MIN(g.name) ASC, i.installment_number ASC
                   LIMIT :limit OFFSET :offset";

        $keyStmt = $pdo->prepare($keySql);
        Paginator::bindAndExecute($keyStmt, $params, $limit, $offset);
        $keys = $keyStmt->fetchAll();

        if (empty($keys)) {
            return ['data' => [], 'total' => $total];
        }

        $tupleClauses = [];
        $detailParams = $params;
        foreach ($keys as $idx => $k) {
            $tupleClauses[] = "(COALESCE(i.member_id, gt.member_id) = :gm_$idx AND gt.group_id = :gg_$idx AND i.installment_number = :gi_$idx)";
            $detailParams["gm_$idx"] = (int) $k['member_id'];
            $detailParams["gg_$idx"] = (int) $k['group_id'];
            $detailParams["gi_$idx"] = (int) $k['installment_number'];
        }
        $tupleSql = implode(' OR ', $tupleClauses);

        $detailSql = "SELECT i.id, i.group_ticket_id, i.installment_number, i.due_date, i.due_amount, i.winner_extra_amount, i.paid_amount, i.status,
                             gt.ticket_number, gt.group_id, g.name AS group_name, g.group_code, g.status AS group_status, g.monthly_installment AS base_monthly_installment,
                             m.id AS member_id, m.name AS member_name, m.member_code, m.phone AS member_phone
                      FROM installments i
                      JOIN group_tickets gt ON gt.id = i.group_ticket_id
                      JOIN chit_groups g ON g.id = gt.group_id
                      JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
                      $whereSql AND ($tupleSql)
                      ORDER BY gt.ticket_number ASC, i.id ASC";

        $detailStmt = $pdo->prepare($detailSql);
        foreach ($detailParams as $key => $val) {
            $detailStmt->bindValue(":$key", $val, is_int($val) ? PDO::PARAM_INT : PDO::PARAM_STR);
        }
        $detailStmt->execute();
        $rows = $detailStmt->fetchAll();

        $buckets = [];
        foreach ($rows as $r) {
            $bKey = "{$r['member_id']}:{$r['group_id']}:{$r['installment_number']}";
            $buckets[$bKey][] = $r;
        }

        $grouped = [];
        foreach ($keys as $k) {
            $bKey = "{$k['member_id']}:{$k['group_id']}:{$k['installment_number']}";
            $tickets = $buckets[$bKey] ?? [];
            if (empty($tickets)) {
                continue;
            }
            $first = $tickets[0];
            $sumDue = 0.0;
            $sumExtra = 0.0;
            $sumPaid = 0.0;
            $minDueDate = $first['due_date'];
            $hasOverdue = false;

            $todayStr = date('Y-m-d');
            foreach ($tickets as $t) {
                $tDue = (float) $t['due_amount'];
                $tPaid = (float) $t['paid_amount'];
                $sumDue += $tDue;
                $sumExtra += (float) ($t['winner_extra_amount'] ?? 0);
                $sumPaid += $tPaid;
                if ($t['due_date'] && (!$minDueDate || $t['due_date'] < $minDueDate)) {
                    $minDueDate = $t['due_date'];
                }
                if ($t['status'] !== 'paid' && ($tDue - $tPaid) > 0.009 && ($t['status'] === 'overdue' || ($t['due_date'] && $t['due_date'] < $todayStr))) {
                    $hasOverdue = true;
                }
            }

            $sumDue = round($sumDue, 2);
            $sumExtra = round($sumExtra, 2);
            $sumPaid = round($sumPaid, 2);
            $balance = max(0.0, round($sumDue - $sumPaid, 2));

            if ($balance <= 0.009) {
                $status = 'paid';
            } elseif ($hasOverdue) {
                $status = 'overdue';
            } elseif ($sumPaid > 0.009) {
                $status = 'partial';
            } else {
                $status = 'pending';
            }

            $grouped[] = [
                'id' => "grp-{$k['member_id']}-{$k['group_id']}-{$k['installment_number']}",
                'is_grouped' => true,
                'member_id' => (int) $first['member_id'],
                'member_name' => $first['member_name'],
                'member_code' => $first['member_code'],
                'member_phone' => $first['member_phone'],
                'group_id' => (int) $first['group_id'],
                'group_name' => $first['group_name'],
                'group_code' => $first['group_code'],
                'group_status' => $first['group_status'],
                'base_monthly_installment' => $first['base_monthly_installment'],
                'installment_number' => (int) $first['installment_number'],
                'due_date' => $minDueDate,
                'due_amount' => $sumDue,
                'winner_extra_amount' => $sumExtra,
                'paid_amount' => $sumPaid,
                'balance' => $balance,
                'status' => $status,
                'is_paid' => $status === 'paid',
                'ticket_count' => count($tickets),
                'ticket_numbers' => array_map(fn ($t) => $t['ticket_number'], $tickets),
                'tickets' => $tickets,
                'installment_id' => count($tickets) === 1 ? (int) $first['id'] : null,
                'group_ticket_id' => count($tickets) === 1 ? (int) $first['group_ticket_id'] : null,
                'ticket_number' => count($tickets) === 1 ? $first['ticket_number'] : null,
            ];
        }

        return ['data' => $grouped, 'total' => $total];
    }

    public function monthlySummary(array $filters): array
    {
        $pdo = Database::connection();
        [$whereSql, $joins, $params] = $this->buildDueWhere($filters);

        $stmt = $pdo->prepare(
            "SELECT COALESCE(SUM(i.due_amount), 0) AS total_due,
                    COALESCE(SUM(i.paid_amount), 0) AS collected,
                    COUNT(*) AS total_count,
                    SUM(CASE WHEN i.status = 'paid' THEN 1 ELSE 0 END) AS paid_count
             FROM installments i $joins $whereSql"
        );
        $stmt->execute($params);
        $row = $stmt->fetch();

        $totalDue = round((float) ($row['total_due'] ?? 0), 2);
        $collected = round((float) ($row['collected'] ?? 0), 2);
        $balance = max(0.0, round($totalDue - $collected, 2));

        return [
            'total_due' => $totalDue,
            'collected' => $collected,
            'balance' => $balance,
            'total_count' => (int) ($row['total_count'] ?? 0),
            'paid_count' => (int) ($row['paid_count'] ?? 0),
        ];
    }

    public function forTicket(int $groupTicketId): array
    {
        $pdo = Database::connection();
        $pdo->exec(
            "UPDATE installments SET status = 'overdue' WHERE group_ticket_id = " . (int) $groupTicketId . " AND status IN ('pending', 'partial') AND paid_amount < due_amount AND due_date < CURDATE()"
        );
        $stmt = $pdo->prepare(
            'SELECT i.*, gt.ticket_number, gt.group_id, g.name AS group_name, g.group_code,
                    m.id AS member_id, m.name AS member_name, m.member_code, m.phone AS member_phone
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             JOIN chit_groups g ON g.id = gt.group_id
             JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
             WHERE i.group_ticket_id = :ticket_id
             ORDER BY i.installment_number ASC'
        );
        $stmt->execute(['ticket_id' => $groupTicketId]);
        return $stmt->fetchAll();
    }

    public function dueList(?int $groupId, string $status): array
    {
        $res = $this->dueListPaginated(['group_id' => $groupId, 'status' => $status], 1, 50);
        return $res['data'];
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM installments WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function findWithContext(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT i.*, gt.ticket_number, gt.group_id, g.name AS group_name, g.group_code,
                    m.id AS member_id, m.name AS member_name, m.phone AS member_phone
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             JOIN chit_groups g ON g.id = gt.group_id
             JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)
             WHERE i.id = :id'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function applyPayment(PDO $pdo, int $installmentId, float $amount): void
    {
        $lock = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
        $stmt = $pdo->prepare("SELECT due_amount, paid_amount, due_date FROM installments WHERE id = :id$lock");
        $stmt->execute(['id' => $installmentId]);
        $row = $stmt->fetch();
        if (!$row) {
            throw new \InvalidArgumentException('Installment not found');
        }

        $dueAmount = (float) $row['due_amount'];
        $remaining = round($dueAmount - (float) $row['paid_amount'], 2);
        if ($remaining <= 0) {
            throw new \InvalidArgumentException('This installment is already fully paid');
        }
        if ($amount > $remaining) {
            throw new \InvalidArgumentException("Amount exceeds remaining due of ₹$remaining");
        }

        $newPaid = round((float) $row['paid_amount'] + $amount, 2);
        if ($newPaid >= $dueAmount) {
            $status = 'paid';
        } elseif (!empty($row['due_date']) && $row['due_date'] < date('Y-m-d')) {
            $status = 'overdue';
        } else {
            $status = 'partial';
        }

        $update = $pdo->prepare(
            'UPDATE installments SET paid_amount = :paid_amount, status = :status, updated_at = NOW() WHERE id = :id'
        );
        $update->execute(['paid_amount' => $newPaid, 'status' => $status, 'id' => $installmentId]);
    }

    public function reversePayment(PDO $pdo, int $installmentId, float $amount): void
    {
        $lock = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
        $stmt = $pdo->prepare("SELECT due_amount, paid_amount, due_date FROM installments WHERE id = :id$lock");
        $stmt->execute(['id' => $installmentId]);
        $row = $stmt->fetch();
        if (!$row) {
            return;
        }

        $newPaid = max(0.0, round((float) $row['paid_amount'] - $amount, 2));
        if ($newPaid >= (float) $row['due_amount']) {
            $status = 'paid';
        } elseif (!empty($row['due_date']) && $row['due_date'] < date('Y-m-d')) {
            $status = 'overdue';
        } elseif ($newPaid > 0) {
            $status = 'partial';
        } else {
            $status = 'pending';
        }

        $update = $pdo->prepare(
            'UPDATE installments SET paid_amount = :paid_amount, status = :status, updated_at = NOW() WHERE id = :id'
        );
        $update->execute(['paid_amount' => $newPaid, 'status' => $status, 'id' => $installmentId]);
    }

    /**
     * Applies the winner's extra monthly amount to all future unpaid/partially-paid
     * installments of the winning ticket after the auction completion date.
     * Never modifies installments due on or before the completion date, already-paid
     * installments, or rows that already have a winner_extra_amount applied.
     */
    public function applyWinnerExtraAmount(
        PDO $pdo,
        int $groupTicketId,
        int $afterInstallmentNumber,
        float $extraAmount,
        ?string $completionDate = null
    ): int {
        if ($extraAmount <= 0) {
            return 0;
        }
        $completedOn = ($completionDate !== null && $completionDate !== '') ? $completionDate : date('Y-m-d');
        $stmt = $pdo->prepare(
            "UPDATE installments
             SET due_amount = ROUND(due_amount + :extra, 2),
                 winner_extra_amount = :extra2,
                 updated_at = NOW()
             WHERE group_ticket_id = :ticket_id
               AND installment_number > :after_num
               AND due_date > :completed_on
               AND status != 'paid'
               AND paid_amount < due_amount
               AND winner_extra_amount = 0"
        );
        $stmt->execute([
            'extra' => $extraAmount,
            'extra2' => $extraAmount,
            'ticket_id' => $groupTicketId,
            'after_num' => $afterInstallmentNumber,
            'completed_on' => $completedOn,
        ]);
        return $stmt->rowCount();
    }

    /**
     * Reverses winner extra amount from future installments when a completed auction is cancelled.
     * Leaves installments untouched if payments have already exceeded the base due amount.
     */
    public function reverseWinnerExtraAmount(PDO $pdo, int $groupTicketId, int $afterInstallmentNumber): int
    {
        $stmt = $pdo->prepare(
            "UPDATE installments
             SET due_amount = ROUND(due_amount - winner_extra_amount, 2),
                 winner_extra_amount = 0,
                 updated_at = NOW()
             WHERE group_ticket_id = :ticket_id
               AND installment_number > :after_num
               AND winner_extra_amount > 0
               AND paid_amount <= ROUND(due_amount - winner_extra_amount, 2)"
        );
        $stmt->execute([
            'ticket_id' => $groupTicketId,
            'after_num' => $afterInstallmentNumber,
        ]);
        return $stmt->rowCount();
    }

    /**
     * Sets the base due amount for all installments in a group for a specific
     * installment number (e.g. (chit_value - discount_amount) / ticket_count on
     * auction finalization, or restoring monthly_installment on cancellation),
     * preserving any winner_extra_amount and skipping already-overpaid rows.
     */
    public function setInstallmentPeriodBaseDue(
        PDO $pdo,
        int $groupId,
        int $installmentNumber,
        float $basePerTicketAmount
    ): int {
        $stmt = $pdo->prepare(
            'SELECT i.id, i.paid_amount, i.due_date, i.winner_extra_amount
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             WHERE gt.group_id = :group_id
               AND i.installment_number = :installment_number'
        );
        $stmt->execute([
            'group_id' => $groupId,
            'installment_number' => $installmentNumber,
        ]);
        $rows = $stmt->fetchAll();
        if (empty($rows)) {
            return 0;
        }

        $today = date('Y-m-d');
        $updateStmt = $pdo->prepare(
            'UPDATE installments
             SET due_amount = :due_amount,
                 status = :status,
                 updated_at = NOW()
             WHERE id = :id'
        );

        $updated = 0;
        foreach ($rows as $row) {
            $newDue = round($basePerTicketAmount + (float) ($row['winner_extra_amount'] ?? 0), 2);
            $paid = round((float) $row['paid_amount'], 2);

            if ($paid > $newDue) {
                continue;
            }

            if ($paid >= $newDue) {
                $status = 'paid';
            } elseif (!empty($row['due_date']) && $row['due_date'] < $today) {
                $status = 'overdue';
            } elseif ($paid > 0) {
                $status = 'partial';
            } else {
                $status = 'pending';
            }

            $updateStmt->execute([
                'due_amount' => $newDue,
                'status' => $status,
                'id' => (int) $row['id'],
            ]);
            $updated++;
        }

        return $updated;
    }

    /**
     * Applies any already-completed auctions' per-ticket collection amounts
     * to a newly allocated ticket's installment schedule.
     */
    public function applyCompletedAuctionsToTicket(
        PDO $pdo,
        int $groupId,
        int $groupTicketId,
        int $ticketCount
    ): void {
        if ($ticketCount <= 0) {
            return;
        }

        $stmt = $pdo->prepare(
            "SELECT installment_number, prize_amount
             FROM auctions
             WHERE group_id = :group_id
               AND status = 'completed'
               AND prize_amount IS NOT NULL"
        );
        $stmt->execute(['group_id' => $groupId]);
        $completedAuctions = $stmt->fetchAll();
        if (empty($completedAuctions)) {
            return;
        }

        $updateStmt = $pdo->prepare(
            'UPDATE installments
             SET due_amount = ROUND(:collection_per_ticket + COALESCE(winner_extra_amount, 0), 2),
                 updated_at = NOW()
             WHERE group_ticket_id = :ticket_id
               AND installment_number = :installment_number
               AND paid_amount = 0'
        );

        foreach ($completedAuctions as $a) {
            $collectionPerTicket = round((float) $a['prize_amount'] / $ticketCount, 2);
            $updateStmt->execute([
                'collection_per_ticket' => $collectionPerTicket,
                'ticket_id' => $groupTicketId,
                'installment_number' => (int) $a['installment_number'],
            ]);
        }
    }
}
