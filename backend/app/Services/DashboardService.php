<?php

namespace App\Services;

use App\Config\Database;

class DashboardService
{
    public function summary(): array
    {
        $pdo = Database::connection();

        $groups = $pdo->query(
            "SELECT COUNT(*) AS total,
                    SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
                    SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
                    SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
                    COALESCE(SUM(CASE WHEN status != 'cancelled' THEN chit_value ELSE 0 END), 0) AS total_chit_amount
             FROM chit_groups"
        )->fetch();

        $members = $pdo->query(
            "SELECT COUNT(*) AS total FROM members WHERE is_active = 1"
        )->fetch();

        $tickets = $pdo->query(
            "SELECT COUNT(*) AS total,
                    SUM(CASE WHEN gt.status = 'active' THEN 1 ELSE 0 END) AS active,
                    SUM(CASE WHEN gt.status = 'won' THEN 1 ELSE 0 END) AS won
             FROM group_tickets gt
             JOIN chit_groups g ON g.id = gt.group_id
             WHERE g.status != 'cancelled'"
        )->fetch();

        $netAmountExpr = "COALESCE(ROUND(SUM(
            CASE
                WHEN payment_type = 'collection' THEN amount
                WHEN payment_type = 'refund' THEN -amount
                ELSE 0
            END
        ), 2), 0)";

        $today = $pdo->query(
            "SELECT {$netAmountExpr} AS total FROM payments
             WHERE payment_type IN ('collection', 'refund') AND status = 'completed' AND payment_date = CURDATE()"
        )->fetch();

        $month = $pdo->query(
            "SELECT {$netAmountExpr} AS total FROM payments
             WHERE payment_type IN ('collection', 'refund') AND status = 'completed'
             AND payment_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')"
        )->fetch();

        $totalCollected = $pdo->query(
            "SELECT {$netAmountExpr} AS total FROM payments
             WHERE payment_type IN ('collection', 'refund') AND status = 'completed'"
        )->fetch();

        $distributed = $pdo->query(
            "SELECT COALESCE(SUM(amount), 0) AS total FROM payments
             WHERE payment_type = 'prize' AND status = 'completed'"
        )->fetch();

        $outstanding = $pdo->query(
            "SELECT COALESCE(SUM(i.due_amount - i.paid_amount), 0) AS total
             FROM installments i
             JOIN group_tickets gt ON gt.id = i.group_ticket_id
             JOIN chit_groups g ON g.id = gt.group_id
             WHERE g.status != 'cancelled'
               AND i.status IN ('pending', 'partial', 'overdue')
               AND i.due_date <= CURDATE()
               AND i.paid_amount < i.due_amount"
        )->fetch();

        $upcomingAuctions = $pdo->query(
            "SELECT a.id, a.auction_date, a.auction_time, a.auction_type, g.name AS group_name, g.group_code
             FROM auctions a
             JOIN chit_groups g ON g.id = a.group_id
             WHERE a.status = 'scheduled' AND g.status = 'active' AND a.auction_date >= CURDATE()
             ORDER BY a.auction_date ASC, a.auction_time ASC
             LIMIT 5"
        )->fetchAll();

        $recentTransactions = $pdo->query(
            "SELECT p.id, p.payment_type, p.amount, p.payment_mode, p.payment_date, p.created_at, m.name AS member_name
             FROM payments p
             JOIN members m ON m.id = p.member_id
             WHERE p.status = 'completed'
             ORDER BY p.created_at DESC
             LIMIT 10"
        )->fetchAll();

        $pendingAmount = round((float) $outstanding['total'], 2);

        return [
            'total_chit_amount' => round((float) $groups['total_chit_amount'], 2),
            'distributed_amount' => round((float) $distributed['total'], 2),
            'collected_amount' => round((float) $totalCollected['total'], 2),
            'pending_amount' => $pendingAmount,
            'groups' => [
                'total' => (int) $groups['total'],
                'active' => (int) $groups['active'],
                'completed' => (int) ($groups['completed'] ?? 0),
                'cancelled' => (int) ($groups['cancelled'] ?? 0),
            ],
            'members' => ['total' => (int) $members['total']],
            'tickets' => [
                'total' => (int) $tickets['total'],
                'active' => (int) $tickets['active'],
                'won' => (int) $tickets['won'],
            ],
            'collections' => [
                'today' => round((float) $today['total'], 2),
                'this_month' => round((float) $month['total'], 2),
            ],
            'outstanding_dues' => $pendingAmount,
            'upcoming_auctions' => $upcomingAuctions,
            'recent_transactions' => $recentTransactions,
        ];
    }
}
