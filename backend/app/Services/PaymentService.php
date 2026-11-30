<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\GroupTicketRepository;
use App\Repositories\InstallmentRepository;
use App\Repositories\PaymentRepository;
use InvalidArgumentException;

class PaymentService
{
    public function __construct(
        private PaymentRepository $payments = new PaymentRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
    ) {
    }

    public function list(array $filters): array
    {
        return $this->payments->list($filters);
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
}
