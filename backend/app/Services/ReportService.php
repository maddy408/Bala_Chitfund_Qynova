<?php

namespace App\Services;

use App\Config\Database;
use InvalidArgumentException;

class ReportService
{
    public function generate(string $type, array $filters): array
    {
        return match ($type) {
            'collections' => $this->collections($filters),
            'dues' => $this->dues($filters),
            'auctions' => $this->auctions($filters),
            'dividends' => $this->dividends($filters),
            'prizes' => $this->prizes($filters),
            'payment_mode_summary' => $this->paymentModeSummary($filters),
            'member_ledger' => $this->memberLedger($filters),
            default => throw new InvalidArgumentException("Unknown report type: $type"),
        };
    }

    private function collections(array $f): array
    {
        $where = ["p.payment_type = 'collection'"];
        $params = [];
        if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = $f['group_id']; }
        if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }

        $sql = 'SELECT p.payment_date AS "Date", p.receipt_number AS "Receipt No", m.name AS "Member",
                       g.name AS "Group", gt.ticket_number AS "Ticket", p.amount AS "Amount",
                       p.payment_mode AS "Mode", p.transaction_reference AS "Reference"
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY p.payment_date DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function dues(array $f): array
    {
        $where = ["i.status IN ('pending', 'partial', 'overdue')"];
        $params = [];
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = $f['group_id']; }

        $sql = 'SELECT m.name AS "Member", g.name AS "Group", gt.ticket_number AS "Ticket",
                       i.installment_number AS "Installment #", i.due_date AS "Due Date",
                       i.due_amount AS "Due Amount", i.paid_amount AS "Paid",
                       (i.due_amount - i.paid_amount) AS "Remaining", i.status AS "Status"
                FROM installments i
                JOIN group_tickets gt ON gt.id = i.group_ticket_id
                JOIN chit_groups g ON g.id = gt.group_id
                JOIN members m ON m.id = gt.member_id
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY i.due_date ASC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function auctions(array $f): array
    {
        $where = ['1=1'];
        $params = [];
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = (int) $f['group_id']; }
        if (!empty($f['from_date'])) { $where[] = 'a.auction_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'a.auction_date <= :to_date'; $params['to_date'] = $f['to_date']; }

        $sql = 'SELECT g.name AS "Group", a.installment_number AS "Month #", a.auction_date AS "Date",
                       a.auction_type AS "Type", a.status AS "Status",
                       m.name AS "Winner", gt.ticket_number AS "Winning Ticket",
                       a.discount_amount AS "Discount", a.prize_amount AS "Prize Amount"
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                LEFT JOIN members m ON m.id = gt.member_id
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY a.auction_date DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function dividends(array $f): array
    {
        $where = ['1=1'];
        $params = [];
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = (int) $f['group_id']; }
        if (!empty($f['from_date'])) { $where[] = 'a.auction_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'a.auction_date <= :to_date'; $params['to_date'] = $f['to_date']; }

        $sql = 'SELECT g.name AS "Group", a.installment_number AS "Auction Month #",
                       gt.ticket_number AS "Ticket", m.name AS "Member", d.amount AS "Dividend Amount"
                FROM dividends d
                JOIN auctions a ON a.id = d.auction_id
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = d.group_ticket_id
                JOIN members m ON m.id = gt.member_id
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY a.auction_date DESC, gt.ticket_number';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function prizes(array $f): array
    {
        $where = ["p.payment_type = 'prize'"];
        $params = [];
        if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = (int) $f['group_id']; }
        if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }

        $sql = 'SELECT g.name AS "Group", gt.ticket_number AS "Ticket", m.name AS "Member",
                       p.amount AS "Amount", p.payment_mode AS "Mode", p.payment_date AS "Date",
                       p.receipt_number AS "Receipt No", p.status AS "Status"
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                WHERE ' . implode(' AND ', $where) . '
                ORDER BY p.payment_date DESC, p.id DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function paymentModeSummary(array $f): array
    {
        $where = ["p.payment_type = 'collection'"];
        $params = [];
        if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
        if (!empty($f['group_id'])) { $where[] = 'gt.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; }

        $sql = 'SELECT p.payment_mode AS "Payment Mode", COUNT(*) AS "Transaction Count", SUM(p.amount) AS "Total Amount"
                FROM payments p
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                WHERE ' . implode(' AND ', $where) . '
                GROUP BY p.payment_mode';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function memberLedger(array $f): array
    {
        if (empty($f['member_id'])) {
            throw new InvalidArgumentException('member_id is required for the member ledger report');
        }

        $sql = 'SELECT p.payment_date AS "Date", p.payment_type AS "Type", g.name AS "Group",
                       gt.ticket_number AS "Ticket", p.amount AS "Amount", p.payment_mode AS "Mode",
                       p.receipt_number AS "Receipt No", p.status AS "Status"
                FROM payments p
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                WHERE p.member_id = :member_id
                ORDER BY p.payment_date DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute(['member_id' => $f['member_id']]);
        return $stmt->fetchAll();
    }
}
