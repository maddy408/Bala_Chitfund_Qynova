<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class AuctionRepository
{
    public function list(?int $groupId): array
    {
        $where = $groupId ? 'WHERE a.group_id = :group_id' : '';
        $sql = "SELECT a.*, g.name AS group_name, g.group_code,
                       gt.ticket_number AS winning_ticket_number, m.name AS winning_member_name
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                LEFT JOIN members m ON m.id = gt.member_id
                $where
                ORDER BY a.auction_date DESC, a.id DESC";
        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($groupId ? ['group_id' => $groupId] : []);
        return $stmt->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT a.*, g.name AS group_name, g.group_code, g.chit_value, g.ticket_count,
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
        return $row ?: null;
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

    public function completedAuctionsNeedingPrizeWorkflow(): array
    {
        $sql = "SELECT a.*, g.name AS group_name, g.group_code,
                       gt.ticket_number AS winning_ticket_number,
                       m.id AS winning_member_id, m.name AS winning_member_name, m.phone AS winning_member_phone,
                       m.id_proof_type, m.id_proof_number,
                       p.id AS payment_id, p.status AS payment_status, p.amount AS paid_amount,
                       p.payment_mode, p.payment_date, p.receipt_number
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                JOIN members m ON m.id = gt.member_id
                LEFT JOIN payments p ON p.auction_id = a.id AND p.payment_type = 'prize'
                WHERE a.status = 'completed'
                ORDER BY a.finalized_at DESC";
        return Database::connection()->query($sql)->fetchAll();
    }

    public function approvePrize(int $auctionId, int $userId): void
    {
        Database::connection()
            ->prepare('UPDATE auctions SET prize_approved_at = NOW(), prize_approved_by = :user_id, updated_at = NOW() WHERE id = :id')
            ->execute(['user_id' => $userId, 'id' => $auctionId]);
    }
}
