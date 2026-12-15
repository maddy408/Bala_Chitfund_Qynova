<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class AuctionBidRepository
{
    public function forAuctionPaginated(
        int $auctionId,
        string $search,
        int $page,
        int $limit,
        string $sortExpr = 'b.bid_amount',
        string $sortDir = 'DESC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = ['b.auction_id = :auction_id'];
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
            ? 'JOIN group_tickets gt ON gt.id = b.group_ticket_id JOIN members m ON m.id = gt.member_id'
            : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM auction_bids b $countJoins $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT b.id, b.auction_id, b.group_ticket_id, b.bid_amount, b.bid_time, b.is_winner,
                       gt.ticket_number, m.name AS member_name, m.member_code
                FROM auction_bids b
                JOIN group_tickets gt ON gt.id = b.group_ticket_id
                JOIN members m ON m.id = gt.member_id
                $whereSql
                ORDER BY $sortExpr $sortDir, b.id DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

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

    public function findForAuctionAndTicket(int $auctionId, int $ticketId): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT * FROM auction_bids WHERE auction_id = :auction_id AND group_ticket_id = :group_ticket_id LIMIT 1'
        );
        $stmt->execute([
            'auction_id' => $auctionId,
            'group_ticket_id' => $ticketId,
        ]);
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

    public function clearWinnerForAuction(PDO $pdo, int $auctionId): void
    {
        $pdo->prepare('UPDATE auction_bids SET is_winner = 0 WHERE auction_id = :auction_id')
            ->execute(['auction_id' => $auctionId]);
    }

    public function delete(int $bidId): void
    {
        Database::connection()
            ->prepare('DELETE FROM auction_bids WHERE id = :id')
            ->execute(['id' => $bidId]);
    }
}
