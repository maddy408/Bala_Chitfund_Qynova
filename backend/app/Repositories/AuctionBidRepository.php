<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class AuctionBidRepository
{
    public function forAuction(int $auctionId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT b.*, gt.ticket_number, m.name AS member_name, m.member_code
             FROM auction_bids b
             JOIN group_tickets gt ON gt.id = b.group_ticket_id
             JOIN members m ON m.id = gt.member_id
             WHERE b.auction_id = :auction_id
             ORDER BY b.bid_amount DESC'
        );
        $stmt->execute(['auction_id' => $auctionId]);
        return $stmt->fetchAll();
    }

    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM auction_bids WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function findByClientUuid(string $uuid): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM auction_bids WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function create(array $data, ?int $createdBy): int
    {
        $stmt = Database::connection()->prepare(
            'INSERT INTO auction_bids (auction_id, group_ticket_id, bid_amount, bid_time, client_uuid, created_by, created_at)
             VALUES (:auction_id, :group_ticket_id, :bid_amount, :bid_time, :client_uuid, :created_by, NOW())'
        );
        $stmt->execute([
            'auction_id' => $data['auction_id'],
            'group_ticket_id' => $data['group_ticket_id'],
            'bid_amount' => $data['bid_amount'],
            'bid_time' => $data['bid_time'] ?? date('Y-m-d H:i:s'),
            'client_uuid' => $data['client_uuid'] ?? null,
            'created_by' => $createdBy,
        ]);
        return (int) Database::connection()->lastInsertId();
    }

    public function markWinner(PDO $pdo, int $bidId): void
    {
        $bid = $pdo->prepare('SELECT auction_id FROM auction_bids WHERE id = :id');
        $bid->execute(['id' => $bidId]);
        $auctionId = $bid->fetchColumn();

        $pdo->prepare('UPDATE auction_bids SET is_winner = 0 WHERE auction_id = :auction_id')
            ->execute(['auction_id' => $auctionId]);
        $pdo->prepare('UPDATE auction_bids SET is_winner = 1 WHERE id = :id')
            ->execute(['id' => $bidId]);
    }
}
