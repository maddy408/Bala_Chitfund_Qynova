<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class GroupTicketRepository
{
    public function forGroup(int $groupId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT gt.*, m.name AS member_name, m.phone AS member_phone, m.member_code
             FROM group_tickets gt
             JOIN members m ON m.id = gt.member_id
             WHERE gt.group_id = :group_id
             ORDER BY gt.ticket_number ASC'
        );
        $stmt->execute(['group_id' => $groupId]);
        return $stmt->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM group_tickets WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function findByClientUuid(string $uuid): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM group_tickets WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function countForGroup(int $groupId): int
    {
        $stmt = Database::connection()->prepare('SELECT COUNT(*) FROM group_tickets WHERE group_id = :group_id');
        $stmt->execute(['group_id' => $groupId]);
        return (int) $stmt->fetchColumn();
    }

    public function nextAvailableTicketNumber(int $groupId, int $maxTickets): ?int
    {
        $stmt = Database::connection()->prepare(
            'SELECT ticket_number FROM group_tickets WHERE group_id = :group_id ORDER BY ticket_number ASC'
        );
        $stmt->execute(['group_id' => $groupId]);
        $taken = array_flip(array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN)));

        for ($n = 1; $n <= $maxTickets; $n++) {
            if (!isset($taken[$n])) {
                return $n;
            }
        }
        return null;
    }

    public function ticketNumberTaken(int $groupId, int $ticketNumber): bool
    {
        $stmt = Database::connection()->prepare(
            'SELECT COUNT(*) FROM group_tickets WHERE group_id = :group_id AND ticket_number = :ticket_number'
        );
        $stmt->execute(['group_id' => $groupId, 'ticket_number' => $ticketNumber]);
        return ((int) $stmt->fetchColumn()) > 0;
    }

    public function create(PDO $pdo, array $data, ?int $createdBy): int
    {
        $stmt = $pdo->prepare(
            'INSERT INTO group_tickets (group_id, ticket_number, member_id, status, allocated_at, client_uuid, created_by, created_at, updated_at)
             VALUES (:group_id, :ticket_number, :member_id, :status, :allocated_at, :client_uuid, :created_by, NOW(), NOW())'
        );
        $stmt->execute([
            'group_id' => $data['group_id'],
            'ticket_number' => $data['ticket_number'],
            'member_id' => $data['member_id'],
            'status' => 'active',
            'allocated_at' => $data['allocated_at'] ?? date('Y-m-d'),
            'client_uuid' => $data['client_uuid'] ?? null,
            'created_by' => $createdBy,
        ]);
        return (int) $pdo->lastInsertId();
    }

    public function activeTicketsForGroup(int $groupId): array
    {
        $stmt = Database::connection()->prepare(
            "SELECT * FROM group_tickets WHERE group_id = :group_id AND status = 'active' ORDER BY ticket_number"
        );
        $stmt->execute(['group_id' => $groupId]);
        return $stmt->fetchAll();
    }

    public function markWon(PDO $pdo, int $ticketId, int $auctionId): void
    {
        $stmt = $pdo->prepare(
            "UPDATE group_tickets SET status = 'won', won_auction_id = :auction_id, updated_at = NOW() WHERE id = :id"
        );
        $stmt->execute(['auction_id' => $auctionId, 'id' => $ticketId]);
    }
}
