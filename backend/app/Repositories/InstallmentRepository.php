<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class InstallmentRepository
{
    public function generateSchedule(PDO $pdo, int $groupTicketId, int $durationMonths, float $monthlyInstallment, string $startDate): void
    {
        $stmt = $pdo->prepare(
            'INSERT INTO installments (group_ticket_id, installment_number, due_date, due_amount, paid_amount, status, created_at, updated_at)
             VALUES (:group_ticket_id, :installment_number, :due_date, :due_amount, 0, :status, NOW(), NOW())'
        );

        $start = new \DateTimeImmutable($startDate);
        $today = new \DateTimeImmutable('today');

        for ($i = 1; $i <= $durationMonths; $i++) {
            $dueDate = $start->modify('+' . ($i - 1) . ' months');
            $stmt->execute([
                'group_ticket_id' => $groupTicketId,
                'installment_number' => $i,
                'due_date' => $dueDate->format('Y-m-d'),
                'due_amount' => $monthlyInstallment,
                'status' => $dueDate < $today ? 'overdue' : 'pending',
            ]);
        }
    }

    public function forGroup(int $groupId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT i.*, gt.ticket_number, m.name AS member_name, m.phone AS member_phone
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             JOIN members m ON m.id = gt.member_id
             WHERE gt.group_id = :group_id
             ORDER BY i.installment_number ASC, gt.ticket_number ASC'
        );
        $stmt->execute(['group_id' => $groupId]);
        return $stmt->fetchAll();
    }

    public function dueList(?int $groupId, string $status): array
    {
        $pdo = Database::connection();

        // Keep status accurate for installments whose due date has passed.
        $pdo->exec(
            "UPDATE installments SET status = 'overdue' WHERE status = 'pending' AND due_date < CURDATE()"
        );

        $where = ["i.status IN ('pending', 'partial', 'overdue')"];
        $params = [];

        if ($status !== '' && $status !== 'all') {
            $where = ['i.status = :status'];
            $params['status'] = $status;
        }

        if ($groupId) {
            $where[] = 'gt.group_id = :group_id';
            $params['group_id'] = $groupId;
        }

        $sql = 'SELECT i.*, gt.ticket_number, gt.group_id, g.name AS group_name, g.group_code,
                       m.id AS member_id, m.name AS member_name, m.phone AS member_phone
                FROM installments i
                JOIN group_tickets gt ON gt.id = i.group_ticket_id
                JOIN chit_groups g ON g.id = gt.group_id
                JOIN members m ON m.id = gt.member_id
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY i.due_date ASC';

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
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
             JOIN members m ON m.id = gt.member_id
             WHERE i.id = :id'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function applyPayment(PDO $pdo, int $installmentId, float $amount): void
    {
        $stmt = $pdo->prepare('SELECT due_amount, paid_amount FROM installments WHERE id = :id FOR UPDATE');
        $stmt->execute(['id' => $installmentId]);
        $row = $stmt->fetch();

        $newPaid = (float) $row['paid_amount'] + $amount;
        $status = $newPaid >= (float) $row['due_amount'] ? 'paid' : 'partial';

        $update = $pdo->prepare(
            'UPDATE installments SET paid_amount = :paid_amount, status = :status, updated_at = NOW() WHERE id = :id'
        );
        $update->execute(['paid_amount' => $newPaid, 'status' => $status, 'id' => $installmentId]);
    }
}
