<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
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

    public function forAuctionPaginated(
        int $auctionId,
        string $search,
        int $page,
        int $limit,
        string $sortExpr = 'gt.ticket_number',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = ['d.auction_id = :auction_id'];
        $params = ['auction_id' => $auctionId];
        $needsJoinsForCount = false;

        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(m.name LIKE :s1 OR m.member_code LIKE :s2 OR CAST(gt.ticket_number AS CHAR) LIKE :s3)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $needsJoinsForCount = true;
        }

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $countJoins = $needsJoinsForCount
            ? 'JOIN group_tickets gt ON gt.id = d.group_ticket_id JOIN members m ON m.id = gt.member_id'
            : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM dividends d $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT d.id, d.auction_id, d.group_ticket_id, d.amount,
                       gt.ticket_number, gt.member_id, m.name AS member_name, m.member_code,
                       ms.member_ticket_count, ms.member_total_dividend
                FROM dividends d
                JOIN group_tickets gt ON gt.id = d.group_ticket_id
                JOIN members m ON m.id = gt.member_id
                JOIN (
                    SELECT gt2.member_id, COUNT(*) AS member_ticket_count, SUM(d2.amount) AS member_total_dividend
                    FROM dividends d2
                    JOIN group_tickets gt2 ON gt2.id = d2.group_ticket_id
                    WHERE d2.auction_id = :auction_id_sub
                    GROUP BY gt2.member_id
                ) ms ON ms.member_id = gt.member_id
                $whereSql
                ORDER BY $sortExpr $sortDir, d.id ASC
                LIMIT :limit OFFSET :offset";

        $params['auction_id_sub'] = $auctionId;
        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total];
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

    public function deleteForAuction(PDO $pdo, int $auctionId): void
    {
        $pdo->prepare('DELETE FROM dividends WHERE auction_id = :auction_id')
            ->execute(['auction_id' => $auctionId]);
    }
}
