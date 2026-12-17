<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class GroupTicketRepository
{
    public function forGroupPaginated(
        int $groupId,
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'gt.ticket_number',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = ['gt.group_id = :group_id'];
        $params = ['group_id' => $groupId];

        if (!empty($filters['status']) && $filters['status'] !== 'all') {
            $where[] = 'gt.status = :status';
            $params['status'] = $filters['status'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        $needsMemberJoinForCount = false;
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(m.name LIKE :s1 OR m.member_code LIKE :s2 OR m.phone LIKE :s3 OR CAST(gt.ticket_number AS CHAR) LIKE :s4)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $needsMemberJoinForCount = true;
        }

        $whereSql = 'WHERE ' . implode(' AND ', $where);
        $countJoin = $needsMemberJoinForCount ? 'JOIN members m ON m.id = gt.member_id' : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM group_tickets gt $countJoin $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT gt.id, gt.group_id, gt.ticket_number, gt.member_id, gt.status,
                       gt.won_auction_id, gt.allocated_at,
                       m.name AS member_name, m.phone AS member_phone, m.member_code,
                       g.status AS group_status,
                       (SELECT COUNT(*) FROM group_tickets gt2 WHERE gt2.group_id = gt.group_id AND gt2.member_id = gt.member_id) AS member_tickets_in_group
                FROM group_tickets gt
                JOIN chit_groups g ON g.id = gt.group_id
                JOIN members m ON m.id = gt.member_id
                $whereSql
                ORDER BY $sortExpr $sortDir, gt.id ASC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $this->attachFlags($stmt->fetchAll()), 'total' => $total];
    }

    public function forGroup(int $groupId): array
    {
        $stmt = Database::connection()->prepare(
            'SELECT gt.*, m.name AS member_name, m.phone AS member_phone, m.member_code,
                    g.status AS group_status
             FROM group_tickets gt
             JOIN chit_groups g ON g.id = gt.group_id
             JOIN members m ON m.id = gt.member_id
             WHERE gt.group_id = :group_id
             ORDER BY gt.ticket_number ASC'
        );
        $stmt->execute(['group_id' => $groupId]);
        return $this->attachFlags($stmt->fetchAll());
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
            "SELECT gt.*, m.name AS member_name, m.member_code, m.phone AS member_phone
             FROM group_tickets gt
             JOIN members m ON m.id = gt.member_id
             WHERE gt.group_id = :group_id AND gt.status = 'active'
             ORDER BY gt.ticket_number ASC"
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

    public function resetWin(PDO $pdo, int $ticketId): void
    {
        $stmt = $pdo->prepare(
            "UPDATE group_tickets SET status = 'active', won_auction_id = NULL, updated_at = NOW() WHERE id = :id AND status = 'won'"
        );
        $stmt->execute(['id' => $ticketId]);
    }

    public function dependencyCounts(int $ticketId): array
    {
        $pdo = Database::connection();
        $count = function (string $sql) use ($pdo, $ticketId): int {
            $stmt = $pdo->prepare($sql);
            $stmt->execute(['id' => $ticketId]);
            return (int) $stmt->fetchColumn();
        };

        return [
            'payments' => $count('SELECT COUNT(*) FROM payments WHERE group_ticket_id = :id'),
            'bids' => $count('SELECT COUNT(*) FROM auction_bids WHERE group_ticket_id = :id'),
            'dividends' => $count('SELECT COUNT(*) FROM dividends WHERE group_ticket_id = :id'),
            'paid_installments' => $count('SELECT COUNT(*) FROM installments WHERE group_ticket_id = :id AND paid_amount > 0'),
        ];
    }

    public function replaceMember(PDO $pdo, int $ticketId, int $newMemberId): void
    {
        $stmt = $pdo->prepare(
            'UPDATE group_tickets
             SET member_id = :member_id, updated_at = NOW()
             WHERE id = :id'
        );
        $stmt->execute([
            'member_id' => $newMemberId,
            'id' => $ticketId,
        ]);
    }

    public function deleteWithInstallments(PDO $pdo, int $ticketId): void
    {
        $pdo->prepare('DELETE FROM installments WHERE group_ticket_id = :id')->execute(['id' => $ticketId]);
        $pdo->prepare('DELETE FROM group_tickets WHERE id = :id')->execute(['id' => $ticketId]);
    }

    private function attachFlags(array $rows): array
    {
        if (empty($rows)) {
            return $rows;
        }

        $pdo = Database::connection();
        $ids = array_values(array_unique(array_map(fn ($r) => (int) $r['id'], $rows)));
        $placeholders = implode(',', array_fill(0, count($ids), '?'));

        $fetchMap = function (string $sql) use ($pdo, $ids): array {
            $stmt = $pdo->prepare($sql);
            $stmt->execute($ids);
            $map = [];
            foreach ($stmt->fetchAll() as $row) {
                $map[(int) $row['group_ticket_id']] = (int) $row['cnt'];
            }
            return $map;
        };

        $payments = $fetchMap("SELECT group_ticket_id, COUNT(*) AS cnt FROM payments WHERE group_ticket_id IN ($placeholders) GROUP BY group_ticket_id");
        $bids = $fetchMap("SELECT group_ticket_id, COUNT(*) AS cnt FROM auction_bids WHERE group_ticket_id IN ($placeholders) GROUP BY group_ticket_id");
        $dividends = $fetchMap("SELECT group_ticket_id, COUNT(*) AS cnt FROM dividends WHERE group_ticket_id IN ($placeholders) GROUP BY group_ticket_id");
        $paidInst = $fetchMap("SELECT group_ticket_id, COUNT(*) AS cnt FROM installments WHERE group_ticket_id IN ($placeholders) AND paid_amount > 0 GROUP BY group_ticket_id");
        $prizes = $fetchMap("SELECT group_ticket_id, COUNT(*) AS cnt FROM payments WHERE group_ticket_id IN ($placeholders) AND payment_type = 'prize' AND status != 'cancelled' GROUP BY group_ticket_id");
        $transfers = $fetchMap("SELECT group_ticket_id, COUNT(*) AS cnt FROM ticket_transfers WHERE group_ticket_id IN ($placeholders) GROUP BY group_ticket_id");

        foreach ($rows as &$row) {
            $id = (int) $row['id'];
            $hasDeps = ($payments[$id] ?? 0) > 0
                || ($bids[$id] ?? 0) > 0
                || ($dividends[$id] ?? 0) > 0
                || ($paidInst[$id] ?? 0) > 0;
            $row['can_delete'] = (($row['status'] ?? '') === 'active')
                && (($row['group_status'] ?? 'active') === 'active')
                && !$hasDeps;
            $row['is_winner_ticket'] = (($row['status'] ?? '') === 'won') || !empty($row['won_auction_id']);
            $row['has_prize_settlement'] = ($prizes[$id] ?? 0) > 0;
            $row['transfer_count'] = $transfers[$id] ?? 0;
            $row['can_replace'] = in_array(($row['status'] ?? ''), ['active', 'won'], true)
                && (($row['group_status'] ?? 'active') === 'active');
        }

        return $rows;
    }
}
