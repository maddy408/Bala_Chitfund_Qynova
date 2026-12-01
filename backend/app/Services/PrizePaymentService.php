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
        $row['workflow_status'] = match (true) {
            $row['payment_status'] === 'completed' => 'disbursed',
            $row['prize_approved_at'] !== null => 'approved_pending_disbursement',
            default => 'pending_approval',
        };
        return $row;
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
                return $this->payments->find($existing['id']);
            }
        }

        $auction = $this->auctions->find($auctionId);
        if (!$auction || $auction['status'] !== 'completed') {
            throw new InvalidArgumentException('Auction must be finalized before disbursement');
        }
        if (!$auction['prize_approved_at']) {
            throw new InvalidArgumentException('Owner approval is required before disbursing the prize');
        }

        $existingPayment = $this->findExistingPrizePayment($auctionId);
        if ($existingPayment) {
            throw new InvalidArgumentException('Prize has already been disbursed for this auction');
        }

        $rawAmount = $data['amount'] ?? null;
        $amount = ($rawAmount === null || $rawAmount === '')
            ? round((float) $auction['prize_amount'], 2)
            : round((float) $rawAmount, 2);

        if ($amount <= 0) {
            throw new InvalidArgumentException('Disbursement amount must be greater than zero');
        }
        if ($amount > (float) $auction['chit_value']) {
            throw new InvalidArgumentException('Disbursement amount cannot exceed the chit value');
        }

        $winningTicket = Database::connection()->prepare(
            'SELECT member_id FROM group_tickets WHERE id = :id'
        );
        $winningTicket->execute(['id' => $auction['winning_ticket_id']]);
        $memberId = $winningTicket->fetchColumn();

        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $lock = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
            $lockStmt = $pdo->prepare("SELECT status, prize_approved_at FROM auctions WHERE id = :id$lock");
            $lockStmt->execute(['id' => $auctionId]);
            $lockedAuction = $lockStmt->fetch();
            if (!$lockedAuction || $lockedAuction['status'] !== 'completed') {
                throw new InvalidArgumentException('Auction must be finalized before disbursement');
            }
            if (!$lockedAuction['prize_approved_at']) {
                throw new InvalidArgumentException('Owner approval is required before disbursing the prize');
            }

            $dupStmt = $pdo->prepare("SELECT id FROM payments WHERE auction_id = :aid AND payment_type = 'prize' AND status = 'completed' LIMIT 1");
            $dupStmt->execute(['aid' => $auctionId]);
            if ($dupStmt->fetchColumn() !== false) {
                throw new InvalidArgumentException('Prize has already been disbursed for this auction');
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

        Audit::log($userId, 'disburse_prize', 'payment', $paymentId, ['auction_id' => $auctionId]);

        return $this->payments->find($paymentId);
    }

    private function findExistingPrizePayment(int $auctionId): ?array
    {
        $stmt = Database::connection()->prepare(
            "SELECT * FROM payments WHERE auction_id = :auction_id AND payment_type = 'prize' AND status != 'cancelled'"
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
        return $this->addWorkflowStatus($row);
    }
}
