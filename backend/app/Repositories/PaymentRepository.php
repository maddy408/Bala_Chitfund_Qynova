<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class PaymentRepository
{
    public function list(array $filters): array
    {
        $where = [];
        $params = [];

        if (!empty($filters['payment_type'])) {
            $where[] = 'p.payment_type = :payment_type';
            $params['payment_type'] = $filters['payment_type'];
        }
        if (!empty($filters['member_id'])) {
            $where[] = 'p.member_id = :member_id';
            $params['member_id'] = $filters['member_id'];
        }
        if (!empty($filters['from_date'])) {
            $where[] = 'p.payment_date >= :from_date';
            $params['from_date'] = $filters['from_date'];
        }
        if (!empty($filters['to_date'])) {
            $where[] = 'p.payment_date <= :to_date';
            $params['to_date'] = $filters['to_date'];
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';

        $sql = "SELECT p.*, m.name AS member_name, m.member_code, gt.ticket_number, g.name AS group_name, g.group_code
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                $whereSql
                ORDER BY p.created_at DESC
                LIMIT 200";

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT p.*, m.name AS member_name, m.member_code, m.phone AS member_phone,
                    gt.ticket_number, g.name AS group_name, g.group_code, i.installment_number
             FROM payments p
             JOIN members m ON m.id = p.member_id
             LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
             LEFT JOIN chit_groups g ON g.id = gt.group_id
             LEFT JOIN installments i ON i.id = p.installment_id
             WHERE p.id = :id'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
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
                client_uuid, created_by, created_at, updated_at
            ) VALUES (
                :payment_type, :member_id, :group_ticket_id, :installment_id, :auction_id,
                :amount, :payment_mode, :transaction_reference, :payment_date, :status,
                :client_uuid, :created_by, NOW(), NOW()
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
}
