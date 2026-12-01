<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use App\Repositories\GroupTicketRepository;
use App\Repositories\InstallmentRepository;
use App\Repositories\MemberRepository;
use App\Repositories\PaymentRepository;
use InvalidArgumentException;

class PaymentService
{
    public function __construct(
        private PaymentRepository $payments = new PaymentRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
        private ChitGroupRepository $groups = new ChitGroupRepository(),
        private MemberRepository $members = new MemberRepository(),
    ) {
    }

    public function list(
        array $filters,
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'p.created_at',
        string $sortDir = 'DESC',
        ?int $cursor = null
    ): array {
        return $this->payments->paginate($filters, $page, $limit, $sortExpr, $sortDir, $cursor);
    }

    public function find(int $id): ?array
    {
        return $this->payments->find($id);
    }

    public function collect(array $data, ?int $userId): array
    {
        if (!empty($data['client_uuid'])) {
            $existing = $this->payments->findByClientUuid($data['client_uuid']);
            if ($existing) {
                return $this->payments->find($existing['id']);
            }
        }

        $installment = $this->installments->find((int) $data['installment_id']);
        if (!$installment) {
            throw new InvalidArgumentException('Installment not found');
        }

        $ticket = $this->tickets->find((int) $installment['group_ticket_id']);
        if (!$ticket) {
            throw new InvalidArgumentException('Ticket not found for this installment');
        }

        $group = $this->groups->find((int) $ticket['group_id']);
        if (!$group || $group['status'] === 'cancelled') {
            throw new InvalidArgumentException('Cannot record payment for a cancelled chit group');
        }

        $member = $this->members->find((int) $ticket['member_id']);
        if (!$member || !(int) $member['is_active']) {
            throw new InvalidArgumentException('Cannot record payment for a deactivated member');
        }

        $remaining = round((float) $installment['due_amount'] - (float) $installment['paid_amount'], 2);
        $amount = round((float) $data['amount'], 2);

        if ($amount <= 0) {
            throw new InvalidArgumentException('Payment amount must be greater than zero');
        }

        if ($remaining <= 0) {
            throw new InvalidArgumentException('This installment is already fully paid');
        }

        if ($amount > $remaining) {
            throw new InvalidArgumentException("Amount exceeds the remaining due of ₹$remaining for this installment");
        }

        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $paymentId = $this->payments->create($pdo, [
                'payment_type' => 'collection',
                'member_id' => $ticket['member_id'],
                'group_ticket_id' => $ticket['id'],
                'installment_id' => $installment['id'],
                'amount' => $amount,
                'payment_mode' => $data['payment_mode'],
                'transaction_reference' => $data['transaction_reference'] ?? null,
                'payment_date' => $data['payment_date'] ?? date('Y-m-d'),
                'status' => 'completed',
                'client_uuid' => $data['client_uuid'] ?? null,
            ], $userId);

            $this->installments->applyPayment($pdo, $installment['id'], $amount);

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'collect_payment', 'payment', $paymentId, ['amount' => $amount]);

        return $this->payments->find($paymentId);
    }

    public function reverse(int $id, ?int $userId, string $reason): array
    {
        $cleanReason = trim($reason);
        if ($cleanReason === '') {
            throw new InvalidArgumentException('A reason is required to reverse a payment');
        }

        $payment = $this->payments->find($id);
        if (!$payment) {
            throw new InvalidArgumentException('Payment not found');
        }
        if ($payment['status'] !== 'completed') {
            throw new InvalidArgumentException('Only completed payments can be reversed');
        }
        if (($payment['group_status'] ?? '') === 'completed') {
            throw new InvalidArgumentException('Cannot reverse a payment belonging to a completed chit group');
        }

        $existingNotes = trim((string) ($payment['verification_notes'] ?? ''));
        $reversalLine = 'Reversed (' . date('Y-m-d H:i:s') . '): ' . $cleanReason;
        $notes = $existingNotes !== '' ? "$existingNotes\n$reversalLine" : $reversalLine;

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $this->payments->markCancelled($pdo, $id, $notes);
            if ($payment['payment_type'] === 'collection' && !empty($payment['installment_id'])) {
                $this->installments->reversePayment($pdo, (int) $payment['installment_id'], (float) $payment['amount']);
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'reverse_payment', 'payment', $id, [
            'receipt_number' => $payment['receipt_number'],
            'payment_type' => $payment['payment_type'],
            'amount' => (float) $payment['amount'],
            'member_id' => (int) $payment['member_id'],
            'installment_id' => $payment['installment_id'] ? (int) $payment['installment_id'] : null,
            'auction_id' => $payment['auction_id'] ? (int) $payment['auction_id'] : null,
            'reason' => $cleanReason,
        ]);

        return $this->payments->find($id);
    }
}
