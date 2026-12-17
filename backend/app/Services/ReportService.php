<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Paginator;
use InvalidArgumentException;

class ReportService
{
    public function generate(string $type, array $filters): array
    {
        return match ($type) {
            'collections' => $this->collections($filters),
            'refunds' => $this->refunds($filters),
            'dues' => $this->dues($filters),
            'auctions' => $this->auctions($filters),
            'dividends' => $this->dividends($filters),
            'prizes' => $this->prizes($filters),
            'payment_mode_summary' => $this->paymentModeSummary($filters),
            'member_ledger' => $this->memberLedger($filters),
            default => throw new InvalidArgumentException("Unknown report type: $type"),
        };
    }

    public function paginate(
        string $type,
        array $filters,
        int $page,
        int $limit,
        string $search = '',
        string $sortKey = '',
        string $sortDir = 'DESC'
    ): array {
        $spec = $this->buildReportSpec($type, $filters, $search);
        $pdo = Database::connection();

        $countStmt = $pdo->prepare($spec['count_sql']);
        $countStmt->execute($spec['params']);
        $total = (int) $countStmt->fetchColumn();

        $columns = $spec['columns'];
        if ($total === 0) {
            return ['data' => [], 'total' => 0, 'columns' => $columns];
        }

        $sortMap = $spec['sort_map'];
        $orderExpr = ($sortKey !== '' && isset($sortMap[$sortKey]))
            ? $sortMap[$sortKey] . ' ' . ($sortDir === 'ASC' ? 'ASC' : 'DESC')
            : $spec['default_order'];

        $offset = ($page - 1) * $limit;
        $sql = $spec['select_sql'] . " ORDER BY $orderExpr LIMIT :limit OFFSET :offset";
        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $spec['params'], $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total, 'columns' => $columns];
    }

    private function buildReportSpec(string $type, array $f, string $search): array
    {
        $like = "%$search%";
        switch ($type) {
            case 'collections':
                $where = ["p.payment_type = 'collection'", "p.status = 'completed'"];
                $params = [];
                $needsJoinCount = false;
                if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
                if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
                if (!empty($f['group_id'])) { $where[] = 'gt.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; $needsJoinCount = true; }
                if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }
                if (!empty($f['bank_account_id'])) { $where[] = 'p.bank_account_id = :bank_account_id'; $params['bank_account_id'] = (int) $f['bank_account_id']; }
                $fullJoinCount = false;
                if ($search !== '') {
                    $where[] = '(m.name LIKE :s1 OR g.name LIKE :s2 OR p.receipt_number LIKE :s3 OR p.transaction_reference LIKE :s4 OR p.cheque_number LIKE :s7 OR p.cheque_bank LIKE :s8 OR ba.bank_name LIKE :s5 OR ba.account_number LIKE :s6)';
                    $params['s1'] = $like; $params['s2'] = $like; $params['s3'] = $like; $params['s4'] = $like; $params['s5'] = $like; $params['s6'] = $like; $params['s7'] = $like; $params['s8'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'JOIN members m ON m.id = p.member_id LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id LEFT JOIN bank_accounts ba ON ba.id = p.bank_account_id';
                $countJoins = $fullJoinCount ? $joins : ($needsJoinCount ? 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id' : '');
                $netAmountExpr = $this->netCollectionAmountExpr('p');
                $bankAccountExpr = $this->bankAccountExpr('ba');
                return [
                    'columns' => ['Date', 'Receipt No', 'Member', 'Group', 'Ticket', 'Amount', 'Mode', 'Bank Account', 'Reference', 'Cheque No', 'Cheque Date', 'Issuing Bank'],
                    'count_sql' => "SELECT COUNT(*) FROM payments p $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT p.payment_date AS \"Date\", p.receipt_number AS \"Receipt No\", m.name AS \"Member\", g.name AS \"Group\", gt.ticket_number AS \"Ticket\", {$netAmountExpr} AS \"Amount\", p.payment_mode AS \"Mode\", {$bankAccountExpr} AS \"Bank Account\", p.transaction_reference AS \"Reference\", p.cheque_number AS \"Cheque No\", p.cheque_date AS \"Cheque Date\", p.cheque_bank AS \"Issuing Bank\" FROM payments p $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'p.payment_date DESC, p.id DESC',
                    'sort_map' => ['Date' => 'p.payment_date', 'Receipt No' => 'p.receipt_number', 'Member' => 'm.name', 'Group' => 'g.name', 'Amount' => $netAmountExpr, 'Mode' => 'p.payment_mode'],
                ];

            case 'refunds':
                $where = ["p.payment_type = 'refund'", "p.status = 'completed'"];
                $params = [];
                $needsJoinCount = false;
                if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
                if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
                if (!empty($f['group_id'])) { $where[] = 'gt.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; $needsJoinCount = true; }
                if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }
                if (!empty($f['bank_account_id'])) { $where[] = 'p.bank_account_id = :bank_account_id'; $params['bank_account_id'] = (int) $f['bank_account_id']; }
                $fullJoinCount = false;
                if ($search !== '') {
                    $where[] = '(m.name LIKE :s1 OR g.name LIKE :s2 OR p.receipt_number LIKE :s3 OR orig.receipt_number LIKE :s4 OR p.verification_notes LIKE :s5 OR p.cheque_number LIKE :s8 OR p.cheque_bank LIKE :s9 OR ba.bank_name LIKE :s6 OR ba.account_number LIKE :s7)';
                    $params['s1'] = $like; $params['s2'] = $like; $params['s3'] = $like; $params['s4'] = $like; $params['s5'] = $like; $params['s6'] = $like; $params['s7'] = $like; $params['s8'] = $like; $params['s9'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'JOIN members m ON m.id = p.member_id LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id LEFT JOIN installments i ON i.id = p.installment_id LEFT JOIN payments orig ON orig.id = p.refund_of_payment_id LEFT JOIN bank_accounts ba ON ba.id = p.bank_account_id';
                $countJoins = $fullJoinCount ? $joins : ($needsJoinCount ? 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id' : '');
                $bankAccountExpr = $this->bankAccountExpr('ba');
                return [
                    'columns' => ['Date', 'Refund Receipt', 'Original Receipt', 'Member', 'Group', 'Ticket', 'Installment #', 'Refund Amount', 'Mode', 'Bank Account', 'Reference', 'Cheque No', 'Cheque Date', 'Issuing Bank', 'Reason'],
                    'count_sql' => "SELECT COUNT(*) FROM payments p $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT p.payment_date AS \"Date\", p.receipt_number AS \"Refund Receipt\", orig.receipt_number AS \"Original Receipt\", m.name AS \"Member\", g.name AS \"Group\", gt.ticket_number AS \"Ticket\", i.installment_number AS \"Installment #\", p.amount AS \"Refund Amount\", p.payment_mode AS \"Mode\", {$bankAccountExpr} AS \"Bank Account\", p.transaction_reference AS \"Reference\", p.cheque_number AS \"Cheque No\", p.cheque_date AS \"Cheque Date\", p.cheque_bank AS \"Issuing Bank\", p.verification_notes AS \"Reason\" FROM payments p $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'p.payment_date DESC, p.id DESC',
                    'sort_map' => ['Date' => 'p.payment_date', 'Refund Receipt' => 'p.receipt_number', 'Original Receipt' => 'orig.receipt_number', 'Member' => 'm.name', 'Group' => 'g.name', 'Refund Amount' => 'p.amount', 'Mode' => 'p.payment_mode'],
                ];

            case 'dues':
                Database::connection()->exec(
                    "UPDATE installments SET status = 'overdue' WHERE status IN ('pending', 'partial') AND paid_amount < due_amount AND due_date < CURDATE()"
                );
                [$where, $params] = $this->duesFilterConditions($f);
                $fullJoinCount = false;
                if ($search !== '') {
                    $where[] = '(m.name LIKE :s1 OR g.name LIKE :s2 OR i.status LIKE :s3)';
                    $params['s1'] = $like; $params['s2'] = $like; $params['s3'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'JOIN group_tickets gt ON gt.id = i.group_ticket_id JOIN chit_groups g ON g.id = gt.group_id JOIN members m ON m.id = COALESCE(i.member_id, gt.member_id)';
                $countJoins = $fullJoinCount ? $joins : 'JOIN group_tickets gt ON gt.id = i.group_ticket_id JOIN chit_groups g ON g.id = gt.group_id';
                return [
                    'columns' => ['Member', 'Group', 'Ticket', 'Installment #', 'Due Date', 'Due Amount', 'Paid', 'Remaining', 'Status'],
                    'count_sql' => "SELECT COUNT(*) FROM installments i $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT m.name AS \"Member\", g.name AS \"Group\", gt.ticket_number AS \"Ticket\", i.installment_number AS \"Installment #\", i.due_date AS \"Due Date\", i.due_amount AS \"Due Amount\", i.paid_amount AS \"Paid\", (i.due_amount - i.paid_amount) AS \"Remaining\", i.status AS \"Status\" FROM installments i $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'i.due_date ASC, i.id ASC',
                    'sort_map' => ['Member' => 'm.name', 'Group' => 'g.name', 'Due Date' => 'i.due_date', 'Due Amount' => 'i.due_amount', 'Status' => 'i.status'],
                ];

            case 'auctions':
                $where = ['1=1'];
                $params = [];
                $fullJoinCount = false;
                if (!empty($f['group_id'])) { $where[] = 'a.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; }
                if (!empty($f['from_date'])) { $where[] = 'a.auction_date >= :from_date'; $params['from_date'] = $f['from_date']; }
                if (!empty($f['to_date'])) { $where[] = 'a.auction_date <= :to_date'; $params['to_date'] = $f['to_date']; }
                if ($search !== '') {
                    $where[] = '(g.name LIKE :s1 OR m.name LIKE :s2 OR a.status LIKE :s3)';
                    $params['s1'] = $like; $params['s2'] = $like; $params['s3'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'JOIN chit_groups g ON g.id = a.group_id LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id LEFT JOIN members m ON m.id = gt.member_id';
                $countJoins = $fullJoinCount ? $joins : '';
                $seqSql = "CASE WHEN a.status = 'cancelled' THEN a.installment_number ELSE (SELECT COUNT(*) FROM auctions a2 WHERE a2.group_id = a.group_id AND a2.status != 'cancelled' AND (a2.installment_number < a.installment_number OR (a2.installment_number = a.installment_number AND a2.id <= a.id))) END";
                return [
                    'columns' => ['Group', 'Month #', 'Date', 'Type', 'Status', 'Winner', 'Winning Ticket', 'Discount', 'Prize Amount'],
                    'count_sql' => "SELECT COUNT(*) FROM auctions a $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT g.name AS \"Group\", $seqSql AS \"Month #\", a.auction_date AS \"Date\", a.auction_type AS \"Type\", a.status AS \"Status\", m.name AS \"Winner\", gt.ticket_number AS \"Winning Ticket\", a.discount_amount AS \"Discount\", a.prize_amount AS \"Prize Amount\" FROM auctions a $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'a.auction_date DESC, a.id DESC',
                    'sort_map' => ['Group' => 'g.name', 'Month #' => 'a.installment_number', 'Date' => 'a.auction_date', 'Status' => 'a.status', 'Discount' => 'a.discount_amount', 'Prize Amount' => 'a.prize_amount'],
                ];

            case 'dividends':
                $where = ['1=1'];
                $params = [];
                $needsAuctionCount = false;
                $fullJoinCount = false;
                if (!empty($f['group_id'])) { $where[] = 'a.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; $needsAuctionCount = true; }
                if (!empty($f['from_date'])) { $where[] = 'a.auction_date >= :from_date'; $params['from_date'] = $f['from_date']; $needsAuctionCount = true; }
                if (!empty($f['to_date'])) { $where[] = 'a.auction_date <= :to_date'; $params['to_date'] = $f['to_date']; $needsAuctionCount = true; }
                if ($search !== '') {
                    $where[] = '(g.name LIKE :s1 OR m.name LIKE :s2)';
                    $params['s1'] = $like; $params['s2'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'JOIN auctions a ON a.id = d.auction_id JOIN chit_groups g ON g.id = a.group_id JOIN group_tickets gt ON gt.id = d.group_ticket_id JOIN members m ON m.id = gt.member_id';
                $countJoins = $fullJoinCount ? $joins : ($needsAuctionCount ? 'JOIN auctions a ON a.id = d.auction_id' : '');
                $seqSql = "CASE WHEN a.status = 'cancelled' THEN a.installment_number ELSE (SELECT COUNT(*) FROM auctions a2 WHERE a2.group_id = a.group_id AND a2.status != 'cancelled' AND (a2.installment_number < a.installment_number OR (a2.installment_number = a.installment_number AND a2.id <= a.id))) END";
                return [
                    'columns' => ['Group', 'Auction Month #', 'Ticket', 'Member', 'Dividend Amount'],
                    'count_sql' => "SELECT COUNT(*) FROM dividends d $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT g.name AS \"Group\", $seqSql AS \"Auction Month #\", gt.ticket_number AS \"Ticket\", m.name AS \"Member\", d.amount AS \"Dividend Amount\" FROM dividends d $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'a.auction_date DESC, gt.ticket_number ASC',
                    'sort_map' => ['Group' => 'g.name', 'Auction Month #' => 'a.installment_number', 'Ticket' => 'gt.ticket_number', 'Member' => 'm.name', 'Dividend Amount' => 'd.amount'],
                ];

            case 'prizes':
                $where = ["p.payment_type = 'prize'"];
                $params = [];
                $needsTicketCount = false;
                $fullJoinCount = false;
                if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
                if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
                if (!empty($f['group_id'])) { $where[] = 'gt.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; $needsTicketCount = true; }
                if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }
                if (!empty($f['bank_account_id'])) { $where[] = 'p.bank_account_id = :bank_account_id'; $params['bank_account_id'] = (int) $f['bank_account_id']; }
                if ($search !== '') {
                    $where[] = '(g.name LIKE :s1 OR m.name LIKE :s2 OR p.receipt_number LIKE :s3 OR p.transaction_reference LIKE :s4 OR p.cheque_number LIKE :s7 OR p.cheque_bank LIKE :s8 OR ba.bank_name LIKE :s5 OR ba.account_number LIKE :s6)';
                    $params['s1'] = $like; $params['s2'] = $like; $params['s3'] = $like; $params['s4'] = $like; $params['s5'] = $like; $params['s6'] = $like; $params['s7'] = $like; $params['s8'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'JOIN members m ON m.id = p.member_id LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id LEFT JOIN bank_accounts ba ON ba.id = p.bank_account_id';
                $countJoins = $fullJoinCount ? $joins : ($needsTicketCount ? 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id' : '');
                $bankAccountExpr = $this->bankAccountExpr('ba');
                return [
                    'columns' => ['Group', 'Ticket', 'Member', 'Amount', 'Mode', 'Bank Account', 'Reference', 'Cheque No', 'Cheque Date', 'Issuing Bank', 'Date', 'Receipt No', 'Status'],
                    'count_sql' => "SELECT COUNT(*) FROM payments p $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT g.name AS \"Group\", gt.ticket_number AS \"Ticket\", m.name AS \"Member\", p.amount AS \"Amount\", p.payment_mode AS \"Mode\", {$bankAccountExpr} AS \"Bank Account\", p.transaction_reference AS \"Reference\", p.cheque_number AS \"Cheque No\", p.cheque_date AS \"Cheque Date\", p.cheque_bank AS \"Issuing Bank\", p.payment_date AS \"Date\", p.receipt_number AS \"Receipt No\", p.status AS \"Status\" FROM payments p $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'p.payment_date DESC, p.id DESC',
                    'sort_map' => ['Group' => 'g.name', 'Member' => 'm.name', 'Amount' => 'p.amount', 'Mode' => 'p.payment_mode', 'Date' => 'p.payment_date'],
                ];

            case 'payment_mode_summary':
                $where = ["p.payment_type IN ('collection', 'refund')", "p.status = 'completed'"];
                $params = [];
                if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
                if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
                if (!empty($f['group_id'])) { $where[] = 'gt.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; }
                if ($search !== '') { $where[] = 'p.payment_mode LIKE :s1'; $params['s1'] = $like; }
                $whereSql = implode(' AND ', $where);
                $joins = 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id';
                $netModeExpr = $this->netModeAmountExpr('p');
                return [
                    'columns' => ['Payment Mode', 'Transaction Count', 'Total Amount'],
                    'count_sql' => "SELECT COUNT(DISTINCT p.payment_mode) FROM payments p $joins WHERE $whereSql",
                    'select_sql' => "SELECT p.payment_mode AS \"Payment Mode\", COUNT(*) AS \"Transaction Count\", {$netModeExpr} AS \"Total Amount\" FROM payments p $joins WHERE $whereSql GROUP BY p.payment_mode",
                    'params' => $params,
                    'default_order' => 'p.payment_mode ASC',
                    'sort_map' => ['Payment Mode' => 'p.payment_mode'],
                ];

            case 'member_ledger':
                if (empty($f['member_id'])) {
                    throw new InvalidArgumentException('member_id is required for the member ledger report');
                }
                $where = ['p.member_id = :member_id'];
                $params = ['member_id' => (int) $f['member_id']];
                $fullJoinCount = false;
                if ($search !== '') {
                    $where[] = '(g.name LIKE :s1 OR p.receipt_number LIKE :s2 OR p.payment_mode LIKE :s3)';
                    $params['s1'] = $like; $params['s2'] = $like; $params['s3'] = $like;
                    $fullJoinCount = true;
                }
                $whereSql = implode(' AND ', $where);
                $joins = 'LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id LEFT JOIN chit_groups g ON g.id = gt.group_id';
                $countJoins = $fullJoinCount ? $joins : '';
                return [
                    'columns' => ['Date', 'Type', 'Group', 'Ticket', 'Amount', 'Mode', 'Receipt No', 'Status'],
                    'count_sql' => "SELECT COUNT(*) FROM payments p $countJoins WHERE $whereSql",
                    'select_sql' => "SELECT p.payment_date AS \"Date\", p.payment_type AS \"Type\", g.name AS \"Group\", gt.ticket_number AS \"Ticket\", p.amount AS \"Amount\", p.payment_mode AS \"Mode\", p.receipt_number AS \"Receipt No\", p.status AS \"Status\" FROM payments p $joins WHERE $whereSql",
                    'params' => $params,
                    'default_order' => 'p.payment_date DESC, p.id DESC',
                    'sort_map' => ['Date' => 'p.payment_date', 'Type' => 'p.payment_type', 'Amount' => 'p.amount', 'Mode' => 'p.payment_mode'],
                ];

            default:
                throw new InvalidArgumentException("Unknown report type: $type");
        }
    }

    private function collections(array $f): array
    {
        $where = ["p.payment_type = 'collection'", "p.status = 'completed'"];
        $params = [];
        if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = $f['group_id']; }
        if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }
        if (!empty($f['bank_account_id'])) { $where[] = 'p.bank_account_id = :bank_account_id'; $params['bank_account_id'] = (int) $f['bank_account_id']; }

        $netAmountExpr = $this->netCollectionAmountExpr('p');
        $bankAccountExpr = $this->bankAccountExpr('ba');
        $sql = "SELECT p.payment_date AS \"Date\", p.receipt_number AS \"Receipt No\", m.name AS \"Member\",
                       g.name AS \"Group\", gt.ticket_number AS \"Ticket\", {$netAmountExpr} AS \"Amount\",
                       p.payment_mode AS \"Mode\", {$bankAccountExpr} AS \"Bank Account\", p.transaction_reference AS \"Reference\",
                       p.cheque_number AS \"Cheque No\", p.cheque_date AS \"Cheque Date\", p.cheque_bank AS \"Issuing Bank\"
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                LEFT JOIN bank_accounts ba ON ba.id = p.bank_account_id
                WHERE " . implode(' AND ', $where) . '
                ORDER BY p.payment_date DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function refunds(array $f): array
    {
        $where = ["p.payment_type = 'refund'", "p.status = 'completed'"];
        $params = [];
        if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = $f['group_id']; }
        if (!empty($f['payment_mode'])) { $where[] = 'p.payment_mode = :payment_mode'; $params['payment_mode'] = $f['payment_mode']; }
        if (!empty($f['bank_account_id'])) { $where[] = 'p.bank_account_id = :bank_account_id'; $params['bank_account_id'] = (int) $f['bank_account_id']; }

        $bankAccountExpr = $this->bankAccountExpr('ba');
        $sql = "SELECT p.payment_date AS \"Date\", p.receipt_number AS \"Refund Receipt\",
                       orig.receipt_number AS \"Original Receipt\", m.name AS \"Member\",
                       g.name AS \"Group\", gt.ticket_number AS \"Ticket\",
                       i.installment_number AS \"Installment #\", p.amount AS \"Refund Amount\",
                       p.payment_mode AS \"Mode\", {$bankAccountExpr} AS \"Bank Account\",
                       p.transaction_reference AS \"Reference\",
                       p.cheque_number AS \"Cheque No\", p.cheque_date AS \"Cheque Date\", p.cheque_bank AS \"Issuing Bank\",
                       p.verification_notes AS \"Reason\"
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                LEFT JOIN installments i ON i.id = p.installment_id
                LEFT JOIN payments orig ON orig.id = p.refund_of_payment_id
                LEFT JOIN bank_accounts ba ON ba.id = p.bank_account_id
                WHERE " . implode(' AND ', $where) . '
                ORDER BY p.payment_date DESC, p.id DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function dues(array $f): array
    {
        Database::connection()->exec(
            "UPDATE installments SET status = 'overdue' WHERE status IN ('pending', 'partial') AND paid_amount < due_amount AND due_date < CURDATE()"
        );
        [$where, $params] = $this->duesFilterConditions($f);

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

    private function duesFilterConditions(array $f): array
    {
        $where = ["i.status IN ('pending', 'partial', 'overdue')", "g.status != 'cancelled'"];
        $params = [];
        if (!empty($f['from_date'])) {
            $where[] = 'i.due_date >= :from_date';
            $params['from_date'] = $f['from_date'];
        }
        if (!empty($f['to_date'])) {
            $where[] = 'i.due_date <= :to_date';
            $params['to_date'] = $f['to_date'];
        }
        if (!empty($f['group_id'])) {
            $where[] = 'gt.group_id = :group_id';
            $params['group_id'] = (int) $f['group_id'];
        }
        if (!empty($f['payment_status'])) {
            if ($f['payment_status'] === 'pending') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount AND i.due_date >= CURDATE()";
            } elseif ($f['payment_status'] === 'overdue') {
                $where[] = "i.status != 'paid' AND i.paid_amount < i.due_amount AND i.due_date < CURDATE()";
            } elseif ($f['payment_status'] === 'partial') {
                $where[] = "i.status != 'paid' AND i.paid_amount > 0 AND i.paid_amount < i.due_amount";
            }
        }
        return [$where, $params];
    }

    private function auctions(array $f): array
    {
        $where = ['1=1'];
        $params = [];
        if (!empty($f['group_id'])) { $where[] = 'g.id = :group_id'; $params['group_id'] = (int) $f['group_id']; }
        if (!empty($f['from_date'])) { $where[] = 'a.auction_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'a.auction_date <= :to_date'; $params['to_date'] = $f['to_date']; }

        $seqSql = "CASE WHEN a.status = 'cancelled' THEN a.installment_number ELSE (SELECT COUNT(*) FROM auctions a2 WHERE a2.group_id = a.group_id AND a2.status != 'cancelled' AND (a2.installment_number < a.installment_number OR (a2.installment_number = a.installment_number AND a2.id <= a.id))) END";
        $sql = "SELECT g.name AS \"Group\", $seqSql AS \"Month #\", a.auction_date AS \"Date\",
                       a.auction_type AS \"Type\", a.status AS \"Status\",
                       m.name AS \"Winner\", gt.ticket_number AS \"Winning Ticket\",
                       a.discount_amount AS \"Discount\", a.prize_amount AS \"Prize Amount\"
                FROM auctions a
                JOIN chit_groups g ON g.id = a.group_id
                LEFT JOIN group_tickets gt ON gt.id = a.winning_ticket_id
                LEFT JOIN members m ON m.id = gt.member_id
                WHERE " . implode(' AND ', $where) . '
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

        $seqSql = "CASE WHEN a.status = 'cancelled' THEN a.installment_number ELSE (SELECT COUNT(*) FROM auctions a2 WHERE a2.group_id = a.group_id AND a2.status != 'cancelled' AND (a2.installment_number < a.installment_number OR (a2.installment_number = a.installment_number AND a2.id <= a.id))) END";
        $sql = "SELECT g.name AS \"Group\", $seqSql AS \"Auction Month #\",
                       gt.ticket_number AS \"Ticket\", m.name AS \"Member\", d.amount AS \"Dividend Amount\"
                FROM dividends d
                JOIN auctions a ON a.id = d.auction_id
                JOIN chit_groups g ON g.id = a.group_id
                JOIN group_tickets gt ON gt.id = d.group_ticket_id
                JOIN members m ON m.id = gt.member_id
                WHERE " . implode(' AND ', $where) . '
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
        if (!empty($f['bank_account_id'])) { $where[] = 'p.bank_account_id = :bank_account_id'; $params['bank_account_id'] = (int) $f['bank_account_id']; }

        $bankAccountExpr = $this->bankAccountExpr('ba');
        $sql = "SELECT g.name AS \"Group\", gt.ticket_number AS \"Ticket\", m.name AS \"Member\",
                       p.amount AS \"Amount\", p.payment_mode AS \"Mode\", {$bankAccountExpr} AS \"Bank Account\",
                       p.transaction_reference AS \"Reference\",
                       p.cheque_number AS \"Cheque No\", p.cheque_date AS \"Cheque Date\", p.cheque_bank AS \"Issuing Bank\",
                       p.payment_date AS \"Date\",
                       p.receipt_number AS \"Receipt No\", p.status AS \"Status\"
                FROM payments p
                JOIN members m ON m.id = p.member_id
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                LEFT JOIN chit_groups g ON g.id = gt.group_id
                LEFT JOIN bank_accounts ba ON ba.id = p.bank_account_id
                WHERE " . implode(' AND ', $where) . '
                ORDER BY p.payment_date DESC, p.id DESC';

        $stmt = Database::connection()->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    private function paymentModeSummary(array $f): array
    {
        $where = ["p.payment_type IN ('collection', 'refund')", "p.status = 'completed'"];
        $params = [];
        if (!empty($f['from_date'])) { $where[] = 'p.payment_date >= :from_date'; $params['from_date'] = $f['from_date']; }
        if (!empty($f['to_date'])) { $where[] = 'p.payment_date <= :to_date'; $params['to_date'] = $f['to_date']; }
        if (!empty($f['group_id'])) { $where[] = 'gt.group_id = :group_id'; $params['group_id'] = (int) $f['group_id']; }

        $netModeExpr = $this->netModeAmountExpr('p');
        $sql = "SELECT p.payment_mode AS \"Payment Mode\", COUNT(*) AS \"Transaction Count\", {$netModeExpr} AS \"Total Amount\"
                FROM payments p
                LEFT JOIN group_tickets gt ON gt.id = p.group_ticket_id
                WHERE " . implode(' AND ', $where) . '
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

    private function netCollectionAmountExpr(string $alias = 'p'): string
    {
        $refundedSubquery = "COALESCE((
            SELECT SUM(r.amount)
            FROM payments r
            WHERE r.refund_of_payment_id = {$alias}.id
              AND r.payment_type = 'refund'
              AND r.status = 'completed'
        ), 0)";

        return "CASE WHEN ({$alias}.amount - {$refundedSubquery}) > 0 THEN ROUND({$alias}.amount - {$refundedSubquery}, 2) ELSE 0 END";
    }

    private function netModeAmountExpr(string $alias = 'p'): string
    {
        return "ROUND(SUM(CASE WHEN {$alias}.payment_type = 'collection' THEN {$alias}.amount WHEN {$alias}.payment_type = 'refund' THEN -{$alias}.amount ELSE 0 END), 2)";
    }

    private function bankAccountExpr(string $alias = 'ba'): string
    {
        $driver = Database::connection()->getAttribute(\PDO::ATTR_DRIVER_NAME);
        if ($driver === 'sqlite') {
            return "CASE WHEN {$alias}.id IS NOT NULL THEN ({$alias}.bank_name || ' (' || {$alias}.account_number || ')') ELSE NULL END";
        }
        return "CASE WHEN {$alias}.id IS NOT NULL THEN CONCAT({$alias}.bank_name, ' (', {$alias}.account_number, ')') ELSE NULL END";
    }
}
