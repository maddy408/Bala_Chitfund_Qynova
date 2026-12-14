<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\AuctionRepository;
use App\Repositories\PaymentRepository;
use InvalidArgumentException;

class PrizePaymentService
{
    public function __construct(
        private AuctionRepository $auctions = new AuctionRepository(),
        private PaymentRepository $payments = new PaymentRepository(),
    ) {
    }

    private function addWorkflowStatus(array $row): array
    {
        $computedPrize = round((float) $row['prize_amount'], 2);
        $paidAmount = round((float) ($row['paid_amount'] ?? 0), 2);
        $remainingBalance = round(max(0, $computedPrize - $paidAmount), 2);

        $row['computed_prize'] = $computedPrize;
        $row['paid_amount'] = $paidAmount;
        $row['remaining_balance'] = $remainingBalance;
        $row['payment_count'] = (int) ($row['payment_count'] ?? 0);
        $row['workflow_status'] = match (true) {
            $paidAmount > 0 && $remainingBalance <= 0 => 'disbursed',
            $paidAmount > 0 && $remainingBalance > 0 => 'partially_paid',
            $row['prize_approved_at'] !== null => 'approved_pending_disbursement',
            default => 'pending_approval',
        };
        $row['payment_status_label'] = match ($row['workflow_status']) {
            'disbursed' => 'Fully Paid',
            'partially_paid' => 'Partially Paid',
            default => 'Pending',
        };

        return $row;
    }

    private function attachPayments(array $rows): array
    {
        if (empty($rows)) {
            return $rows;
        }

        $auctionIds = array_values(array_unique(array_map(fn (array $r) => (int) $r['id'], $rows)));
        $placeholders = implode(',', array_fill(0, count($auctionIds), '?'));
        $stmt = Database::connection()->prepare(
            "SELECT id, auction_id, amount, payment_mode, transaction_reference, payment_date,
                    receipt_number, verification_notes, status, created_at
             FROM payments
             WHERE auction_id IN ($placeholders) AND payment_type = 'prize' AND status != 'cancelled'
             ORDER BY payment_date ASC, id ASC"
        );
        $stmt->execute($auctionIds);

        $grouped = [];
        foreach ($stmt->fetchAll() as $payment) {
            $payment['amount'] = round((float) $payment['amount'], 2);
            $grouped[(int) $payment['auction_id']][] = $payment;
        }

        foreach ($rows as &$row) {
            $row['payments'] = $grouped[(int) $row['id']] ?? [];
        }

        return $rows;
    }

    /**
     * One row per finalized auction, reflecting where it stands in the
     * approval -> disbursement workflow. Auction winning (finalize()) and
     * prize disbursement are intentionally separate actions/timestamps.
     */
    public function list(
        array $filters = [],
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'a.finalized_at',
        string $sortDir = 'DESC'
    ): array {
        $result = $this->auctions->completedAuctionsNeedingPrizeWorkflowPaginated(
            $filters,
            $page,
            $limit,
            $sortExpr,
            $sortDir
        );
        $result['data'] = array_map(fn (array $row) => $this->addWorkflowStatus($row), $result['data']);
        $result['data'] = $this->attachPayments($result['data']);
        return $result;
    }

    public function approve(int $auctionId, ?int $userId): array
    {
        if (!$userId) {
            throw new InvalidArgumentException('Owner authentication required');
        }

        $auction = $this->auctions->find($auctionId);
        if (!$auction || $auction['status'] !== 'completed') {
            throw new InvalidArgumentException('Auction must be finalized before prize approval');
        }
        if ($auction['prize_approved_at']) {
            throw new InvalidArgumentException('Prize payment has already been approved for this auction');
        }

        $this->auctions->approvePrize($auctionId, $userId);
        Audit::log($userId, 'approve_prize', 'auction', $auctionId);

        return $this->findWorkflowRow($auctionId);
    }

    public function revokeApproval(int $auctionId, ?int $userId, string $reason = ''): array
    {
        if (!$userId) {
            throw new InvalidArgumentException('Owner authentication required');
        }

        $auction = $this->auctions->find($auctionId);
        if (!$auction || $auction['status'] !== 'completed') {
            throw new InvalidArgumentException('Auction not found or not finalized');
        }
        if (($auction['group_status'] ?? 'active') === 'completed') {
            throw new InvalidArgumentException('Cannot revoke prize approval for a completed chit group');
        }
        if (!$auction['prize_approved_at']) {
            throw new InvalidArgumentException('Prize payment is not currently approved');
        }
        if ($this->findExistingPrizePayment($auctionId)) {
            throw new InvalidArgumentException('Cannot revoke approval after prize has been disbursed. Reverse the prize payment first.');
        }

        $this->auctions->revokePrizeApproval($auctionId);
        Audit::log($userId, 'revoke_prize_approval', 'auction', $auctionId, [
            'reason' => trim($reason) !== '' ? trim($reason) : 'Prize approval revoked by owner',
        ]);

        return $this->findWorkflowRow($auctionId);
    }

    public function disburse(int $auctionId, array $data, ?int $userId): array
    {
        if (!empty($data['client_uuid'])) {
            $existing = $this->payments->findByClientUuid($data['client_uuid']);
            if ($existing) {
                return $this->enrichDisbursementResponse($this->payments->find($existing['id']), $auctionId);
            }
        }

        $auction = $this->auctions->find($auctionId);
        if (!$auction || $auction['status'] !== 'completed') {
            throw new InvalidArgumentException('Auction must be finalized before disbursement');
        }
        if (($auction['group_status'] ?? 'active') === 'cancelled') {
            throw new InvalidArgumentException('Cannot disburse prize for a cancelled chit group');
        }
        if (!$auction['prize_approved_at']) {
            throw new InvalidArgumentException('Owner approval is required before disbursing the prize');
        }

        $winningTicket = Database::connection()->prepare(
            'SELECT member_id FROM group_tickets WHERE id = :id'
        );
        $winningTicket->execute(['id' => $auction['winning_ticket_id']]);
        $memberId = $winningTicket->fetchColumn();

        $pdo = Database::connection();
        $pdo->beginTransaction();

        $previouslyPaid = 0.0;
        $computedPrize = 0.0;
        $amount = 0.0;

        try {
            $lock = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
            $lockStmt = $pdo->prepare("SELECT status, prize_approved_at, prize_amount FROM auctions WHERE id = :id$lock");
            $lockStmt->execute(['id' => $auctionId]);
            $lockedAuction = $lockStmt->fetch();
            if (!$lockedAuction || $lockedAuction['status'] !== 'completed') {
                throw new InvalidArgumentException('Auction must be finalized before disbursement');
            }
            if (!$lockedAuction['prize_approved_at']) {
                throw new InvalidArgumentException('Owner approval is required before disbursing the prize');
            }

            $sumStmt = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE auction_id = :aid AND payment_type = 'prize' AND status = 'completed'"
            );
            $sumStmt->execute(['aid' => $auctionId]);
            $previouslyPaid = round((float) $sumStmt->fetchColumn(), 2);
            $computedPrize = round((float) $lockedAuction['prize_amount'], 2);
            $remainingBefore = round($computedPrize - $previouslyPaid, 2);

            if ($remainingBefore <= 0) {
                throw new InvalidArgumentException('Prize has already been fully paid for this auction');
            }

            $rawAmount = $data['amount'] ?? null;
            $amount = ($rawAmount === null || $rawAmount === '')
                ? $remainingBefore
                : round((float) $rawAmount, 2);

            if ($amount <= 0) {
                throw new InvalidArgumentException('Disbursement amount must be greater than zero');
            }
            if ($amount > $remainingBefore) {
                throw new InvalidArgumentException(
                    'Disbursement amount (₹' . number_format($amount, 2) . ') cannot exceed the remaining prize balance of ₹' . number_format($remainingBefore, 2)
                );
            }

            $paymentId = $this->payments->create($pdo, [
                'payment_type' => 'prize',
                'member_id' => $memberId,
                'group_ticket_id' => $auction['winning_ticket_id'],
                'auction_id' => $auctionId,
                'amount' => $amount,
                'payment_mode' => $data['payment_mode'],
                'transaction_reference' => $data['transaction_reference'] ?? null,
                'payment_date' => $data['payment_date'] ?? date('Y-m-d'),
                'status' => 'completed',
                'client_uuid' => $data['client_uuid'] ?? null,
            ], $userId);

            $pdo->prepare(
                'UPDATE payments SET verified_by = :verified_by, verified_at = :verified_at, verification_notes = :notes, documents_json = :docs WHERE id = :id'
            )->execute([
                'verified_by' => $auction['prize_approved_by'],
                'verified_at' => $auction['prize_approved_at'],
                'notes' => $data['verification_notes'] ?? null,
                'docs' => isset($data['documents']) ? json_encode($data['documents']) : null,
                'id' => $paymentId,
            ]);

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        $totalPaid = round($previouslyPaid + $amount, 2);
        $remainingBalance = round(max(0, $computedPrize - $totalPaid), 2);

        Audit::log($userId, 'disburse_prize', 'payment', $paymentId, [
            'auction_id' => $auctionId,
            'amount' => $amount,
            'previously_paid' => $previouslyPaid,
            'total_paid' => $totalPaid,
            'remaining_balance' => $remainingBalance,
        ]);

        (new ChitGroupService())->evaluateCompletion((int) $auction['group_id'], $userId);

        $payment = $this->payments->find($paymentId);
        $payment['computed_prize'] = $computedPrize;
        $payment['previously_paid'] = $previouslyPaid;
        $payment['current_disbursement'] = $amount;
        $payment['total_paid'] = $totalPaid;
        $payment['remaining_balance'] = $remainingBalance;
        $payment['is_fully_paid'] = $remainingBalance <= 0;

        return $payment;
    }

    private function enrichDisbursementResponse(array $payment, int $auctionId): array
    {
        $auction = $this->auctions->find($auctionId);
        $computedPrize = $auction ? round((float) $auction['prize_amount'], 2) : 0.0;
        $stmt = Database::connection()->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE auction_id = :aid AND payment_type = 'prize' AND status = 'completed' AND id <= :pid"
        );
        $stmt->execute(['aid' => $auctionId, 'pid' => $payment['id']]);
        $totalPaid = round((float) $stmt->fetchColumn(), 2);
        $currentAmount = round((float) $payment['amount'], 2);
        $previouslyPaid = round(max(0, $totalPaid - $currentAmount), 2);
        $remainingBalance = round(max(0, $computedPrize - $totalPaid), 2);

        $payment['computed_prize'] = $computedPrize;
        $payment['previously_paid'] = $previouslyPaid;
        $payment['current_disbursement'] = $currentAmount;
        $payment['total_paid'] = $totalPaid;
        $payment['remaining_balance'] = $remainingBalance;
        $payment['is_fully_paid'] = $remainingBalance <= 0;

        return $payment;
    }

    private function findExistingPrizePayment(int $auctionId): ?array
    {
        $stmt = Database::connection()->prepare(
            "SELECT * FROM payments WHERE auction_id = :auction_id AND payment_type = 'prize' AND status != 'cancelled' ORDER BY id DESC LIMIT 1"
        );
        $stmt->execute(['auction_id' => $auctionId]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    private function findWorkflowRow(int $auctionId): array
    {
        $row = $this->auctions->findPrizeWorkflowRow($auctionId);
        if (!$row) {
            throw new InvalidArgumentException('Auction not found');
        }
        $rows = $this->attachPayments([$this->addWorkflowStatus($row)]);
        return $rows[0];
    }
}
