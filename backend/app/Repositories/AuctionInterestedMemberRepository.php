<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class AuctionInterestedMemberRepository
{
    public function forAuction(int $auctionId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT aim.id, aim.auction_id, aim.group_ticket_id, aim.created_at,
                    gt.ticket_number, gt.status AS ticket_status,
                    m.id AS member_id, m.name AS member_name, m.member_code, m.phone AS member_phone
             FROM auction_interested_members aim
             JOIN group_tickets gt ON gt.id = aim.group_ticket_id
             JOIN members m ON m.id = gt.member_id
             WHERE aim.auction_id = :auction_id
             ORDER BY gt.ticket_number ASC, aim.id ASC'
        );
        $stmt->execute(['auction_id' => $auctionId]);
        return $stmt->fetchAll();
    }

    public function exists(int $auctionId, int $ticketId): bool
    {
        $stmt = Database::connection()->prepare(
            'SELECT 1 FROM auction_interested_members WHERE auction_id = :aid AND group_ticket_id = :tid LIMIT 1'
        );
        $stmt->execute(['aid' => $auctionId, 'tid' => $ticketId]);
        return (bool) $stmt->fetchColumn();
    }

    public function addMany(PDO $pdo, int $auctionId, array $ticketIds, ?int $createdBy): void
    {
        if (empty($ticketIds)) {
            return;
        }
        $checkStmt = $pdo->prepare(
            'SELECT 1 FROM auction_interested_members WHERE auction_id = :aid AND group_ticket_id = :tid LIMIT 1'
        );
        $insertStmt = $pdo->prepare(
            'INSERT INTO auction_interested_members (auction_id, group_ticket_id, created_by, created_at)
             VALUES (:aid, :tid, :created_by, NOW())'
        );

        foreach (array_values(array_unique(array_map('intval', $ticketIds))) as $tid) {
            if ($tid <= 0) {
                continue;
            }
            $checkStmt->execute(['aid' => $auctionId, 'tid' => $tid]);
            if ($checkStmt->fetchColumn()) {
                continue;
            }
            $insertStmt->execute([
                'aid' => $auctionId,
                'tid' => $tid,
                'created_by' => $createdBy,
            ]);
        }
    }

    public function remove(int $auctionId, int $ticketId): bool
    {
        $stmt = Database::connection()->prepare(
            'DELETE FROM auction_interested_members WHERE auction_id = :aid AND group_ticket_id = :tid'
        );
        $stmt->execute(['aid' => $auctionId, 'tid' => $ticketId]);
        return $stmt->rowCount() > 0;
    }
}
