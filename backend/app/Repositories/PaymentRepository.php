<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class PaymentRepository
{
    public function paginate(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'p.created_at',
        string $sortDir = 'DESC',
        ?int $cursor = null
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];
        $needsTicketJoin = false;
        $needsFullJoinForCount = false;

        if (!empty($filters['payment_type'])) {
            $where[] = 'p.payment_type = :payment_type';
            $params['payment_type'] = $filters['payment_type'];
        }
        if (!empty($filters['payment_mode'])) {
            $where[] = 'p.payment_mode = :payment_mode';
            $params['payment_mode'] = $filters['payment_mode'];
        }
        if (!empty($filters['member_id'])) {
            $where[] = 'p.member_id = :member_id';
            $params['member_id'] = (int) $filters['member_id'];
        }
        if (!empty($filters['group_id'])) {
            $where[] = 'gt.group_id = :group_id';
            $params['group_id'] = (int) $filters['group_id'];
            $needsTicketJoin = true;
        }
        if (!empty($filters['from_date'])) {
            $where[] = 'p.payment_date >= :from_date';
            $params['from_date'] = $filters['from_date'];
        }
        if (!empty($filters['to_date'])) {
            $where[] = 'p.payment_date <= :to_date';
            $params['to_date'] = $filters['to_date'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(p.receipt_number LIKE :s1 OR p.transaction_reference LIKE :s2 OR m.name LIKE :s3 OR m.member_code LIKE :s4 OR g.name LIKE :s5 OR g.group_code LIKE :s6)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $params['s6'] = $like;
            $needsTicketJoin = true;
            $needsFullJoinForCount = true;
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';

        $countJoins = '';
        if ($needsFullJoinForCount) {
            $countJoins = 'JOIN members m ON m.id = p.member_id LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id';
        } elseif ($needsTicketJoin) {
            $countJoins = 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id';
        }

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM payments p $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        if ($cursor !== null && $cursor > 0) {
            $cmp = $sortDir === 'ASC' ? '>' : '<';
            $cursorWhere = $where;
            $cursorWhere[] = "p.id $cmp :cursor";
            $cursorParams = $params;
            $cursorParams['cursor'] = $cursor;
            $cursorWhereSql = 'WHERE ' . implode(' AND ', $cursorWhere);

            $sql = "SELECT p.id, p.payment_type, p.member_id, p.group_ticket_id, p.installment_id, p.auction_id,
                           p.amount, p.payment_mode, p.transaction_reference, p.payment_date, p.receipt_number,
                           p.status, p.created_at,
                           m.name AS member_name, m.member_code, gt.ticket_number, g.name AS group_name, g.group_code
                    FROM payments p
                    JOIN members m ON m.id = p.member_id
                    LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                    LEFT JOIN chit_groups g ON g.id = gt.group_id
                    $cursorWhereSql
                    ORDER BY p.id $sortDir
                    LIMIT :limit";

            $stmt = $pdo->prepare($sql);
            foreach ($cursorParams as $k => $v) {
                $stmt->bindValue($k, $v, is_int($v) ? PDO::PARAM_INT : PDO::PARAM_STR);
            }
            $stmt->bindValue('limit', $limit, PDO::PARAM_INT);
            $stmt->execute();
            return ['data' => $stmt->fetchAll(), 'total' => $total];
        }

        $sql = "SELECT p.id, p.payment_type, p.member_id, p.group_ticket_id, p.installment_id, p.auction_id,
                       p.amount, p.payment_mode, p.transaction_reference, p.payment_date, p.receipt_number,
                       p.status, p.created_at,
                       m.name AS member_name, m.member_code, gt.ticket_number, g.name AS group_name, g.group_code
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                $whereSql
                ORDER BY $sortExpr $sortDir, p.id $sortDir
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);
        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

    public function list(array $filters): array
    {
        $res = $this->paginate($filters, 1, Paginator::MAX_LIMIT);
        return $res['data'];
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT p.*, m.name AS member_name, m.member_code, m.phone AS member_phone, m.is_active AS member_is_active,
                    gt.ticket_number, g.name AS group_name, g.group_code, g.status AS group_status,
                    i.installment_number, i.due_date AS installment_due_date, a.status AS auction_status
             FROM payments p
             JOIN members m ON m.id = p.member_id
             LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
             LEFT JOIN chit_groups g ON g.id = gt.group_id
             LEFT JOIN installments i ON i.id = p.installment_id
             LEFT JOIN auctions a ON a.id = p.auction_id
             WHERE p.id = :id'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }

        if (!empty($row['documents_json'])) {
            $meta = json_decode((string) $row['documents_json'], true);
            if (is_array($meta) && !empty($meta['batch_id'])) {
                $batchStmt = Database::connection()->prepare(
                    'SELECT p.id, p.receipt_number, p.installment_id, p.amount, p.status,
                            i.installment_number, i.due_date
                     FROM payments p
                     LEFT JOIN installments i ON i.id = p.installment_id
                     WHERE p.documents_json = :dj
                     ORDER BY i.installment_number ASC, p.id ASC'
                );
                $batchStmt->execute(['dj' => $row['documents_json']]);
                $items = $batchStmt->fetchAll();
                if (count($items) > 1) {
                    $row['batch_items'] = $items;
                    $row['batch_total'] = round(array_sum(array_map(fn ($it) => (float) $it['amount'], $items)), 2);
                }
            }
        }

        return $row;
    }

    public function findByClientUuid(string $uuid): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM payments WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function create(PDO $pdo, array $data, ?int $createdBy): int
    {
        $stmt = $pdo->prepare(
            'INSERT INTO payments (
                payment_type, member_id, group_ticket_id, installment_id, auction_id,
                amount, payment_mode, transaction_reference, payment_date, status,
                documents_json, client_uuid, created_by, created_at, updated_at
            ) VALUES (
                :payment_type, :member_id, :group_ticket_id, :installment_id, :auction_id,
                :amount, :payment_mode, :transaction_reference, :payment_date, :status,
                :documents_json, :client_uuid, :created_by, NOW(), NOW()
            )'
        );
        $stmt->execute([
            'payment_type' => $data['payment_type'],
            'member_id' => $data['member_id'],
            'group_ticket_id' => $data['group_ticket_id'] ?? null,
            'installment_id' => $data['installment_id'] ?? null,
            'auction_id' => $data['auction_id'] ?? null,
            'amount' => $data['amount'],
            'payment_mode' => $data['payment_mode'],
            'transaction_reference' => $data['transaction_reference'] ?? null,
            'payment_date' => $data['payment_date'],
            'status' => $data['status'] ?? 'completed',
            'documents_json' => $data['documents_json'] ?? null,
            'client_uuid' => $data['client_uuid'] ?? null,
            'created_by' => $createdBy,
        ]);
        $id = (int) $pdo->lastInsertId();

        $receiptPrefix = $data['payment_type'] === 'prize' ? 'PZ' : 'RC';
        $pdo->prepare('UPDATE payments SET receipt_number = :rn WHERE id = :id')->execute([
            'rn' => $receiptPrefix . str_pad((string) $id, 6, '0', STR_PAD_LEFT),
            'id' => $id,
        ]);

        return $id;
    }

    public function markCancelled(PDO $pdo, int $id, string $notes): bool
    {
        $stmt = $pdo->prepare(
            "UPDATE payments SET status = 'cancelled', verification_notes = :notes, updated_at = NOW() WHERE id = :id AND status = 'completed'"
        );
        $stmt->execute([
            'notes' => $notes,
            'id' => $id,
        ]);
        return $stmt->rowCount() === 1;
    }
}
