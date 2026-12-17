<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class MemberRepository
{
    public function paginate(
        string $search,
        int $page,
        int $limit,
        string $sortExpr = 'm.name',
        string $sortDir = 'ASC',
        ?int $isActive = 1,
        ?int $cursor = null
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $whereParts = [];
        $params = [];

        if ($isActive !== null) {
            $whereParts[] = 'm.is_active = :is_active';
            $params['is_active'] = $isActive;
        }

        if ($search !== '') {
            $like = "%$search%";
            $whereParts[] = '(m.name LIKE :s1 OR m.phone LIKE :s2 OR m.member_code LIKE :s3 OR m.email LIKE :s4)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
        }

        $whereSql = $whereParts ? ('WHERE ' . implode(' AND ', $whereParts)) : '';

        $countSql = "SELECT COUNT(*) FROM members m $whereSql";
        $countStmt = $pdo->prepare($countSql);
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        if ($cursor !== null && $cursor > 0) {
            $cmp = $sortDir === 'ASC' ? '>' : '<';
            $cursorWhere = $whereParts;
            $cursorWhere[] = "m.id $cmp :cursor";
            $cursorParams = $params;
            $cursorParams['cursor'] = $cursor;
            $cursorSqlWhere = 'WHERE ' . implode(' AND ', $cursorWhere);

            $sql = "SELECT m.id, m.member_code, m.name, m.phone, m.address, m.email, m.is_active, m.created_at
                    FROM members m
                    $cursorSqlWhere
                    ORDER BY m.id $sortDir
                    LIMIT :limit";
            $stmt = $pdo->prepare($sql);
            foreach ($cursorParams as $k => $v) {
                $stmt->bindValue($k, $v, is_int($v) ? PDO::PARAM_INT : PDO::PARAM_STR);
            }
            $stmt->bindValue('limit', $limit, PDO::PARAM_INT);
            $stmt->execute();
            return ['data' => $this->attachFlags($stmt->fetchAll()), 'total' => $total];
        }

        if ($offset >= 500) {
            // Deferred join: scan only the index for IDs, then fetch row columns for the final page.
            $sql = "SELECT m.id, m.member_code, m.name, m.phone, m.address, m.email, m.is_active, m.created_at
                    FROM members m
                    JOIN (
                        SELECT m.id
                        FROM members m
                        $whereSql
                        ORDER BY $sortExpr $sortDir, m.id $sortDir
                        LIMIT :limit OFFSET :offset
                    ) page_ids ON page_ids.id = m.id
                    ORDER BY $sortExpr $sortDir, m.id $sortDir";
        } else {
            $sql = "SELECT m.id, m.member_code, m.name, m.phone, m.address, m.email, m.is_active, m.created_at
                    FROM members m
                    $whereSql
                    ORDER BY $sortExpr $sortDir, m.id $sortDir
                    LIMIT :limit OFFSET :offset";
        }

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $this->attachFlags($stmt->fetchAll()), 'total' => $total];
    }

    public function options(string $search = ''): array
    {
        $pdo = Database::connection();
        $params = [];
        $where = 'WHERE is_active = 1';
        if ($search !== '') {
            $like = "%$search%";
            $where .= ' AND (name LIKE :s1 OR phone LIKE :s2 OR member_code LIKE :s3)';
            $params = ['s1' => $like, 's2' => $like, 's3' => $like];
        }
        $stmt = $pdo->prepare(
            "SELECT id, member_code, name, phone, email, address FROM members $where ORDER BY name ASC"
        );
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM members WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        return $this->attachFlags([$row])[0];
    }

    /**
     * Loads a member row inside an active transaction with a row lock (MySQL)
     * and computes fresh dependency flags on that same connection.
     */
    public function findForDelete(PDO $pdo, int $id): ?array
    {
        $lock = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
        $stmt = $pdo->prepare("SELECT * FROM members WHERE id = :id$lock");
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        return $this->attachFlags([$row], $pdo)[0];
    }

    public function findByPhone(string $phone): ?array
    {
        $normalized = trim($phone);
        if ($normalized === '') {
            return null;
        }
        $stmt = Database::connection()->prepare('SELECT * FROM members WHERE phone = :phone LIMIT 1');
        $stmt->execute(['phone' => $normalized]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        return $this->attachFlags([$row])[0];
    }

    public function findByIdProof(string $type, string $number): ?array
    {
        $normType = trim($type);
        $normNumber = trim($number);
        if ($normType === '' || $normNumber === '') {
            return null;
        }
        $stmt = Database::connection()->prepare(
            'SELECT * FROM members WHERE id_proof_type = :type AND id_proof_number = :num LIMIT 1'
        );
        $stmt->execute(['type' => $normType, 'num' => $normNumber]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        return $this->attachFlags([$row])[0];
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

    public function activate(int $id): void
    {
        Database::connection()
            ->prepare('UPDATE members SET is_active = 1, updated_at = NOW() WHERE id = :id')
            ->execute(['id' => $id]);
    }

    public function delete(int $id): void
    {
        $this->deleteWithPdo(Database::connection(), $id);
    }

    public function deleteWithPdo(PDO $pdo, int $id): bool
    {
        $stmt = $pdo->prepare('DELETE FROM members WHERE id = :id');
        $stmt->execute(['id' => $id]);
        return $stmt->rowCount() > 0;
    }

    /**
     * Attaches participation and dependent-record counts plus can_delete / can_deactivate flags.
     */
    private function attachFlags(array $rows, ?PDO $pdo = null): array
    {
        if (empty($rows)) {
            return $rows;
        }

        $pdo = $pdo ?? Database::connection();
        $ids = array_values(array_unique(array_map(fn ($r) => (int) $r['id'], $rows)));
        $placeholders = implode(',', array_fill(0, count($ids), '?'));

        $fetchMap = function (string $sql, ?array $bindIds = null) use ($pdo, $ids): array {
            $stmt = $pdo->prepare($sql);
            $stmt->execute($bindIds ?? $ids);
            $map = [];
            foreach ($stmt->fetchAll() as $row) {
                $map[(int) $row['member_id']] = (int) $row['cnt'];
            }
            return $map;
        };

        $tickets = $fetchMap(
            "SELECT member_id, COUNT(*) AS cnt FROM group_tickets WHERE member_id IN ($placeholders) GROUP BY member_id"
        );
        $installments = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             WHERE gt.member_id IN ($placeholders)
             GROUP BY gt.member_id"
        );
        $payments = $fetchMap(
            "SELECT member_id, COUNT(*) AS cnt
             FROM (
                 SELECT p.id, p.member_id
                 FROM payments p
                 WHERE p.member_id IN ($placeholders)
                 UNION
                 SELECT p.id, gt.member_id
                 FROM payments p
                 JOIN group_tickets gt ON gt.id = p.group_ticket_id
                 WHERE gt.member_id IN ($placeholders)
             ) member_payments
             GROUP BY member_id",
            array_merge($ids, $ids)
        );
        $prizePayments = $fetchMap(
            "SELECT member_id, COUNT(*) AS cnt
             FROM (
                 SELECT p.id, p.member_id
                 FROM payments p
                 WHERE p.payment_type = 'prize' AND p.member_id IN ($placeholders)
                 UNION
                 SELECT p.id, gt.member_id
                 FROM payments p
                 JOIN group_tickets gt ON gt.id = p.group_ticket_id
                 WHERE p.payment_type = 'prize' AND gt.member_id IN ($placeholders)
             ) member_prize_payments
             GROUP BY member_id",
            array_merge($ids, $ids)
        );
        $bids = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM auction_bids b
             JOIN group_tickets gt ON gt.id = b.group_ticket_id
             WHERE gt.member_id IN ($placeholders)
             GROUP BY gt.member_id"
        );
        $auctionWins = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM auctions a
             JOIN group_tickets gt ON gt.id = a.winning_ticket_id
             WHERE gt.member_id IN ($placeholders)
             GROUP BY gt.member_id"
        );
        $dividends = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM dividends d
             JOIN group_tickets gt ON gt.id = d.group_ticket_id
             WHERE gt.member_id IN ($placeholders)
             GROUP BY gt.member_id"
        );
        $messageLogs = $fetchMap(
            "SELECT member_id, COUNT(*) AS cnt
             FROM (
                 SELECT ml.id, ml.member_id
                 FROM message_logs ml
                 WHERE ml.member_id IN ($placeholders)
                 UNION
                 SELECT ml.id, gt.member_id
                 FROM message_logs ml
                 JOIN group_tickets gt ON gt.id = ml.group_ticket_id
                 WHERE gt.member_id IN ($placeholders)
             ) member_messages
             GROUP BY member_id",
            array_merge($ids, $ids)
        );
        $activeTickets = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM group_tickets gt
             JOIN chit_groups g ON g.id = gt.group_id
             WHERE gt.member_id IN ($placeholders) AND g.status = 'active' AND gt.status IN ('active', 'won')
             GROUP BY gt.member_id"
        );
        $unpaidInstallments = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             JOIN chit_groups g ON g.id = gt.group_id
             WHERE gt.member_id IN ($placeholders) AND g.status != 'cancelled' AND i.status IN ('pending', 'partial', 'overdue')
             GROUP BY gt.member_id"
        );
        $undisbursedWins = $fetchMap(
            "SELECT gt.member_id, COUNT(*) AS cnt
             FROM auctions a
             JOIN group_tickets gt ON gt.id = a.winning_ticket_id
             WHERE gt.member_id IN ($placeholders) AND a.status = 'completed'
               AND NOT EXISTS (
                   SELECT 1 FROM payments p
                   WHERE p.auction_id = a.id AND p.payment_type = 'prize' AND p.status = 'completed'
               )
             GROUP BY gt.member_id"
        );

        foreach ($rows as &$row) {
            $id = (int) $row['id'];
            $tCount = $tickets[$id] ?? 0;
            $iCount = $installments[$id] ?? 0;
            $pCount = $payments[$id] ?? 0;
            $ppCount = $prizePayments[$id] ?? 0;
            $bCount = $bids[$id] ?? 0;
            $winCount = $auctionWins[$id] ?? 0;
            $dCount = $dividends[$id] ?? 0;
            $msgCount = $messageLogs[$id] ?? 0;
            $aCount = $activeTickets[$id] ?? 0;
            $uCount = $unpaidInstallments[$id] ?? 0;
            $wCount = $undisbursedWins[$id] ?? 0;

            $hasFinancialHistory = ($tCount > 0 || $iCount > 0 || $pCount > 0 || $bCount > 0 || $winCount > 0 || $dCount > 0);
            $hasDependentRecords = ($hasFinancialHistory || $msgCount > 0);
            $hasActiveParticipation = ($aCount > 0 || $uCount > 0 || $wCount > 0);
            $isActive = (bool) (int) ($row['is_active'] ?? 1);
            $canDelete = !$hasDependentRecords;
            $canDeactivate = $isActive && !$hasActiveParticipation;

            $row['tickets_count'] = $tCount;
            $row['installments_count'] = $iCount;
            $row['payments_count'] = $pCount;
            $row['prize_payments_count'] = $ppCount;
            $row['auction_bids_count'] = $bCount;
            $row['auction_wins_count'] = $winCount;
            $row['dividends_count'] = $dCount;
            $row['message_logs_count'] = $msgCount;
            $row['active_tickets_count'] = $aCount;
            $row['unpaid_installments_count'] = $uCount;
            $row['has_financial_history'] = $hasFinancialHistory;
            $row['has_dependent_records'] = $hasDependentRecords;
            $row['has_active_participation'] = $hasActiveParticipation;
            $row['can_delete'] = $canDelete;
            $row['can_deactivate'] = $canDeactivate;
            $row['delete_blocked_reason'] = $canDelete
                ? null
                : $this->buildDeleteBlockedReason([
                    'tickets' => $tCount,
                    'installments' => $iCount,
                    'payments' => $pCount,
                    'prize_payments' => $ppCount,
                    'auction_bids' => $bCount,
                    'auction_wins' => $winCount,
                    'dividends' => $dCount,
                    'message_logs' => $msgCount,
                ], $canDeactivate, $isActive);
        }

        return $rows;
    }

    private function buildDeleteBlockedReason(array $counts, bool $canDeactivate, bool $isActive): string
    {
        $parts = [];
        $plural = fn (int $n, string $singular, string $pluralForm): string =>
            $n . ' ' . ($n === 1 ? $singular : $pluralForm);

        if ($counts['tickets'] > 0) {
            $parts[] = $plural($counts['tickets'], 'chit ticket', 'chit tickets');
        }
        if ($counts['installments'] > 0) {
            $parts[] = $plural($counts['installments'], 'installment', 'installments');
        }
        if ($counts['payments'] > 0) {
            $collectionCount = max(0, $counts['payments'] - $counts['prize_payments']);
            if ($counts['prize_payments'] > 0 && $collectionCount > 0) {
                $parts[] = $plural($collectionCount, 'collection payment', 'collection payments');
                $parts[] = $plural($counts['prize_payments'], 'prize payment', 'prize payments');
            } elseif ($counts['prize_payments'] > 0) {
                $parts[] = $plural($counts['prize_payments'], 'prize payment', 'prize payments');
            } else {
                $parts[] = $plural($counts['payments'], 'payment', 'payments');
            }
        }
        if ($counts['auction_bids'] > 0) {
            $parts[] = $plural($counts['auction_bids'], 'auction bid', 'auction bids');
        }
        if ($counts['auction_wins'] > 0) {
            $parts[] = $plural($counts['auction_wins'], 'auction win', 'auction wins');
        }
        if ($counts['dividends'] > 0) {
            $parts[] = $plural($counts['dividends'], 'dividend record', 'dividend records');
        }
        if ($counts['message_logs'] > 0) {
            $parts[] = $plural($counts['message_logs'], 'message log', 'message logs');
        }

        $summary = empty($parts) ? 'dependent records' : implode(', ', $parts);

        if ($canDeactivate) {
            return "Cannot permanently delete: member has {$summary}. Deactivate the member instead.";
        }
        if ($isActive) {
            return "Cannot permanently delete: member has {$summary}. Deactivate is available once active group participation and unpaid dues are settled.";
        }
        return "Cannot permanently delete: member has {$summary}. Their record is deactivated to preserve history.";
    }

    public function findByClientUuid(string $uuid): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM members WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function ledgerTickets(int $memberId): array
    {
        $tickets = Database::connection()->prepare(
            'SELECT gt.id, gt.ticket_number, gt.member_id, gt.status, gt.won_auction_id,
                    g.id AS group_id, g.name AS group_name, g.group_code, g.status AS group_status,
                    g.chit_value, g.monthly_installment,
                    COALESCE(a.winner_extra_monthly_amount, 0) AS winner_extra_monthly_amount,
                    (SELECT COUNT(*) FROM payments p WHERE p.group_ticket_id = gt.id AND p.payment_type = \'prize\' AND p.status != \'cancelled\') AS prize_count,
                    COALESCE(
                        (SELECT i.due_amount
                         FROM installments i
                         WHERE i.group_ticket_id = gt.id
                           AND i.status != \'paid\'
                         ORDER BY i.installment_number ASC
                         LIMIT 1),
                        (SELECT i.due_amount
                         FROM installments i
                         WHERE i.group_ticket_id = gt.id
                         ORDER BY i.installment_number DESC
                         LIMIT 1),
                        (g.monthly_installment + COALESCE(a.winner_extra_monthly_amount, 0))
                    ) AS current_monthly_payable,
                    (SELECT COALESCE(SUM(i.due_amount), 0) FROM installments i WHERE i.group_ticket_id = gt.id AND COALESCE(i.member_id, gt.member_id) = :m_due) AS total_due,
                    (SELECT COALESCE(SUM(i.paid_amount), 0) FROM installments i WHERE i.group_ticket_id = gt.id AND COALESCE(i.member_id, gt.member_id) = :m_paid) AS total_paid,
                    (SELECT COALESCE(SUM(i.due_amount - i.paid_amount), 0) FROM installments i WHERE i.group_ticket_id = gt.id AND COALESCE(i.member_id, gt.member_id) = :m_bal) AS balance_due
             FROM group_tickets gt
             JOIN chit_groups g ON g.id = gt.group_id
             LEFT JOIN auctions a ON a.id = gt.won_auction_id
             WHERE gt.member_id = :member_id
                OR EXISTS (
                    SELECT 1 FROM installments i
                    WHERE i.group_ticket_id = gt.id AND i.member_id = :m_inst
                )
             ORDER BY g.name, gt.ticket_number'
        );
        $tickets->execute([
            'member_id' => $memberId,
            'm_due' => $memberId,
            'm_paid' => $memberId,
            'm_bal' => $memberId,
            'm_inst' => $memberId,
        ]);
        $rows = $tickets->fetchAll();
        foreach ($rows as &$row) {
            $row['is_winner_ticket'] = (($row['status'] ?? '') === 'won') || !empty($row['won_auction_id']);
            $row['has_prize_settlement'] = (int) ($row['prize_count'] ?? 0) > 0;
            $row['can_replace'] = ((int) $row['member_id'] === $memberId)
                && (($row['group_status'] ?? 'active') === 'active')
                && in_array(($row['status'] ?? ''), ['active', 'won'], true);
        }
        return $rows;
    }

    public function ledgerPaymentsPaginate(
        int $memberId,
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'p.payment_date',
        string $sortDir = 'DESC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = ['p.member_id = :member_id'];
        $params = ['member_id' => $memberId];

        if (!empty($filters['payment_type'])) {
            $where[] = 'p.payment_type = :payment_type';
            $params['payment_type'] = $filters['payment_type'];
        }
        if (!empty($filters['payment_mode'])) {
            $where[] = 'p.payment_mode = :payment_mode';
            $params['payment_mode'] = $filters['payment_mode'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsGroupJoinForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(p.receipt_number LIKE :s1 OR p.transaction_reference LIKE :s2 OR g.name LIKE :s3 OR g.group_code LIKE :s4)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $needsGroupJoinForCount = true;
        }

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $countJoin = $needsGroupJoinForCount
            ? 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id'
            : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM payments p $countJoin $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT p.id, p.payment_type, p.amount,
                       COALESCE((
                           SELECT SUM(r.amount)
                           FROM payments r
                           WHERE r.refund_of_payment_id = p.id
                             AND r.payment_type = 'refund'
                             AND r.status = 'completed'
                       ), 0) AS refunded_amount,
                       p.payment_mode, p.transaction_reference, p.cheque_number, p.cheque_date, p.cheque_bank,
                       p.payment_date, p.receipt_number, p.status, p.created_at,
                       gt.ticket_number, g.name AS group_name, g.group_code
                FROM payments p
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                $whereSql
                ORDER BY $sortExpr $sortDir, p.id $sortDir
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        $rows = $stmt->fetchAll();
        foreach ($rows as &$row) {
            $amount = round((float) ($row['amount'] ?? 0), 2);
            $refunded = round((float) ($row['refunded_amount'] ?? 0), 2);
            $row['refunded_amount'] = $refunded;
            $row['refundable_amount'] = ($row['payment_type'] === 'collection' && $row['status'] === 'completed')
                ? max(0.0, round($amount - $refunded, 2))
                : 0.0;
            if ($row['payment_type'] === 'collection' && $row['status'] === 'completed' && $refunded > 0) {
                $row['display_status'] = $row['refundable_amount'] <= 0 ? 'Refunded' : 'Partially Refunded';
            } else {
                $row['display_status'] = match ($row['status']) {
                    'completed' => 'Completed',
                    'pending_approval', 'pending' => 'Pending',
                    'cancelled' => 'Cancelled',
                    'approved' => 'Approved',
                    default => (string) $row['status'],
                };
            }
        }
        return ['data' => $rows, 'total' => $total];
    }

    public function ledger(int $memberId): array
    {
        $pdo = Database::connection();

        $payments = $pdo->prepare(
            'SELECT p.id, p.payment_type, p.amount, p.payment_mode, p.transaction_reference,
                    p.cheque_number, p.cheque_date, p.cheque_bank,
                    p.payment_date, p.receipt_number, p.status, p.created_at,
                    gt.ticket_number, g.name AS group_name, g.group_code
             FROM payments p
             LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
             LEFT JOIN chit_groups g ON g.id = gt.group_id
             WHERE p.member_id = :member_id
             ORDER BY p.payment_date DESC, p.created_at DESC'
        );
        $payments->execute(['member_id' => $memberId]);

        return [
            'tickets' => $this->ledgerTickets($memberId),
            'payments' => $payments->fetchAll(),
        ];
    }
}
