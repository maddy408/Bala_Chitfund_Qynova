<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class DividendRepository
{
    public function createForTicket(PDO $pdo, int $auctionId, int $groupTicketId, float $amount): void
    {
        $stmt = $pdo->prepare(
            'INSERT INTO dividends (auction_id, group_ticket_id, amount, created_at)
             VALUES (:auction_id, :group_ticket_id, :amount, NOW())'
        );
        $stmt->execute([
            'auction_id' => $auctionId,
            'group_ticket_id' => $groupTicketId,
            'amount' => $amount,
        ]);
    }

    public function forAuction(int $auctionId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT d.*, gt.ticket_number, m.name AS member_name, m.member_code
             FROM dividends d
             JOIN group_tickets gt ON gt.id = d.group_ticket_id
             JOIN members m ON m.id = gt.member_id
             WHERE d.auction_id = :auction_id
             ORDER BY gt.ticket_number'
        );
        $stmt->execute(['auction_id' => $auctionId]);
        return $stmt->fetchAll();
    }

    public function forTicket(int $groupTicketId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT d.* FROM dividends d WHERE d.group_ticket_id = :ticket_id'
        );
        $stmt->execute(['ticket_id' => $groupTicketId]);
        return $stmt->fetchAll();
    }
}
