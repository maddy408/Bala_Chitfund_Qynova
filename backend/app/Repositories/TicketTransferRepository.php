<?php

namespace App\Repositories;

use App\Config\Database;
use PDO;

class TicketTransferRepository
{
    public function findByClientUuid(string $uuid): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM ticket_transfers WHERE client_uuid = :u');
        $stmt->execute(['u' => $uuid]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function create(PDO $pdo, array $data): int
    {
        $stmt = $pdo->prepare(
            'INSERT INTO ticket_transfers (
                group_id, group_ticket_id, old_member_id, new_member_id, effective_date,
                transfer_outstanding_balance, outstanding_balance_amount, paid_amount_at_transfer,
                is_winner_ticket, has_prize_settlement, winner_approval_confirmed,
                balance_approved_by, reason, transferred_by, client_uuid, created_at
            ) VALUES (
                :group_id, :group_ticket_id, :old_member_id, :new_member_id, :effective_date,
                :transfer_outstanding_balance, :outstanding_balance_amount, :paid_amount_at_transfer,
                :is_winner_ticket, :has_prize_settlement, :winner_approval_confirmed,
                :balance_approved_by, :reason, :transferred_by, :client_uuid, NOW()
            )'
        );
        $stmt->execute([
            'group_id' => (int) $data['group_id'],
            'group_ticket_id' => (int) $data['group_ticket_id'],
            'old_member_id' => (int) $data['old_member_id'],
            'new_member_id' => (int) $data['new_member_id'],
            'effective_date' => $data['effective_date'],
            'transfer_outstanding_balance' => !empty($data['transfer_outstanding_balance']) ? 1 : 0,
            'outstanding_balance_amount' => round((float) ($data['outstanding_balance_amount'] ?? 0), 2),
            'paid_amount_at_transfer' => round((float) ($data['paid_amount_at_transfer'] ?? 0), 2),
            'is_winner_ticket' => !empty($data['is_winner_ticket']) ? 1 : 0,
            'has_prize_settlement' => !empty($data['has_prize_settlement']) ? 1 : 0,
            'winner_approval_confirmed' => !empty($data['winner_approval_confirmed']) ? 1 : 0,
            'balance_approved_by' => $data['balance_approved_by'] ?? null,
            'reason' => $data['reason'] ?? null,
            'transferred_by' => $data['transferred_by'] ?? null,
            'client_uuid' => $data['client_uuid'] ?? null,
        ]);

        return (int) $pdo->lastInsertId();
    }

    public function forGroup(int $groupId, ?int $ticketId = null): array
    {
        $where = 'tt.group_id = :group_id';
        $params = ['group_id' => $groupId];
        if ($ticketId !== null && $ticketId > 0) {
            $where .= ' AND tt.group_ticket_id = :ticket_id';
            $params['ticket_id'] = $ticketId;
        }

        $stmt = Database::connection()->prepare(
            "SELECT tt.*,
                    gt.ticket_number,
                    om.name AS old_member_name, om.member_code AS old_member_code, om.phone AS old_member_phone,
                    nm.name AS new_member_name, nm.member_code AS new_member_code, nm.phone AS new_member_phone,
                    u.name AS transferred_by_name, u.username AS transferred_by_username,
                    bu.name AS balance_approved_by_name
             FROM ticket_transfers tt
             JOIN group_tickets gt ON gt.id = tt.group_ticket_id
             JOIN members om ON om.id = tt.old_member_id
             JOIN members nm ON nm.id = tt.new_member_id
             LEFT JOIN users u ON u.id = tt.transferred_by
             LEFT JOIN users bu ON bu.id = tt.balance_approved_by
             WHERE $where
             ORDER BY tt.created_at DESC, tt.id DESC"
        );
        $stmt->execute($params);
        return $stmt->fetchAll();
    }
}
