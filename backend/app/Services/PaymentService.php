<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\BankAccountRepository;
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
        private BankAccountRepository $bankAccounts = new BankAccountRepository(),
    ) {
    }

    public static function resolveChequeDetails(string $paymentMode, array $data): array
    {
        if ($paymentMode !== 'cheque') {
            return [
                'cheque_number' => null,
                'cheque_date' => null,
                'cheque_bank' => null,
            ];
        }

        $chequeNumber = trim((string) ($data['cheque_number'] ?? ''));
        $chequeDate = trim((string) ($data['cheque_date'] ?? ''));
        $chequeBank = trim((string) ($data['cheque_bank'] ?? ''));

        if ($chequeNumber === '') {
            throw new InvalidArgumentException('Cheque number is required for Cheque payments');
        }
        if ($chequeDate === '') {
            throw new InvalidArgumentException('Cheque date is required for Cheque payments');
        }
        $dt = \DateTimeImmutable::createFromFormat('Y-m-d', $chequeDate);
        if (!$dt || $dt->format('Y-m-d') !== $chequeDate) {
            throw new InvalidArgumentException('Cheque date must be a valid date (YYYY-MM-DD)');
        }
        if ($chequeBank === '') {
            throw new InvalidArgumentException('Issuing bank name is required for Cheque payments');
        }

        return [
            'cheque_number' => $chequeNumber,
            'cheque_date' => $chequeDate,
            'cheque_bank' => $chequeBank,
        ];
    }

    private function resolveBankAccountId(string $paymentMode, mixed $rawBankAccountId, ?int $existingAllowedId = null): ?int
    {
        if ($paymentMode === 'cash') {
            return null;
        }
        if ($rawBankAccountId === null || $rawBankAccountId === '') {
            if ($paymentMode === 'bank_transfer') {
                throw new InvalidArgumentException('Bank account selection is required for Bank Transfer payments');
            }
            return null;
        }
        $id = (int) $rawBankAccountId;
        if ($id <= 0) {
            throw new InvalidArgumentException('Invalid bank account selected');
        }
        if ($existingAllowedId !== null && $id === $existingAllowedId) {
            return $id;
        }
        $account = $this->bankAccounts->findActive($id);
        if (!$account) {
            throw new InvalidArgumentException('Selected bank account is invalid or inactive');
        }
        return $id;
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
        if (!$group || $group['status'] !== 'active') {
            $statusLabel = $group['status'] ?? 'unknown';
            throw new InvalidArgumentException("Cannot record payment for a {$statusLabel} chit group");
        }

        $responsibleMemberId = !empty($installment['member_id'])
            ? (int) $installment['member_id']
            : (int) $ticket['member_id'];
        $member = $this->members->find($responsibleMemberId);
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

        $bankAccountId = $this->resolveBankAccountId((string) $data['payment_mode'], $data['bank_account_id'] ?? null);
        $cheque = self::resolveChequeDetails((string) $data['payment_mode'], $data);

        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $paymentId = $this->payments->create($pdo, [
                'payment_type' => 'collection',
                'member_id' => $responsibleMemberId,
                'group_ticket_id' => $ticket['id'],
                'installment_id' => $installment['id'],
                'amount' => $amount,
                'payment_mode' => $data['payment_mode'],
                'bank_account_id' => $bankAccountId,
                'transaction_reference' => $data['transaction_reference'] ?? null,
                'cheque_number' => $cheque['cheque_number'],
                'cheque_date' => $cheque['cheque_date'],
                'cheque_bank' => $cheque['cheque_bank'],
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
        (new ChitGroupService())->evaluateCompletion((int) $group['id'], $userId);

        return $this->payments->find($paymentId);
    }

    public function collectBulk(array $data, ?int $userId): array
    {
        $allocations = $data['allocations'] ?? [];
        if (!is_array($allocations) || empty($allocations)) {
            throw new InvalidArgumentException('Please select at least one installment to pay.');
        }

        $baseUuid = !empty($data['client_uuid']) ? trim((string) $data['client_uuid']) : null;
        if ($baseUuid) {
            $firstUuid = count($allocations) === 1 ? $baseUuid : "$baseUuid-0";
            $existing = $this->payments->findByClientUuid($firstUuid);
            if ($existing) {
                return $this->payments->find($existing['id']);
            }
        }

        $seenIds = [];
        $memberId = null;
        $groupId = null;
        $validatedRows = [];

        foreach ($allocations as $item) {
            $instId = (int) ($item['installment_id'] ?? 0);
            $amt = round((float) ($item['amount'] ?? 0), 2);
            if ($instId <= 0) {
                throw new InvalidArgumentException('Invalid installment selected.');
            }
            if (isset($seenIds[$instId])) {
                throw new InvalidArgumentException('Duplicate installment selected in payment request.');
            }
            $seenIds[$instId] = true;

            if ($amt <= 0) {
                throw new InvalidArgumentException('Each allocated installment amount must be greater than zero.');
            }

            $installment = $this->installments->find($instId);
            if (!$installment) {
                throw new InvalidArgumentException("Installment #$instId not found.");
            }

            $ticket = $this->tickets->find((int) $installment['group_ticket_id']);
            if (!$ticket) {
                throw new InvalidArgumentException('Ticket not found for selected installment.');
            }
            $responsibleMemberId = !empty($installment['member_id'])
                ? (int) $installment['member_id']
                : (int) $ticket['member_id'];
            if ($memberId === null) {
                $memberId = $responsibleMemberId;
                $groupId = (int) $ticket['group_id'];
            } elseif ($memberId !== $responsibleMemberId || $groupId !== (int) $ticket['group_id']) {
                throw new InvalidArgumentException('All selected installments must belong to the same member and chit group.');
            }

            $group = $this->groups->find((int) $ticket['group_id']);
            if (!$group || $group['status'] !== 'active') {
                $statusLabel = $group['status'] ?? 'unknown';
                throw new InvalidArgumentException("Cannot record payment for a {$statusLabel} chit group.");
            }

            $member = $this->members->find($memberId);
            if (!$member || !(int) $member['is_active']) {
                throw new InvalidArgumentException('Cannot record payment for a deactivated member.');
            }

            $remaining = round((float) $installment['due_amount'] - (float) $installment['paid_amount'], 2);
            if ($remaining <= 0) {
                throw new InvalidArgumentException("Installment #{$installment['installment_number']} is already fully paid.");
            }
            if ($amt > $remaining) {
                throw new InvalidArgumentException("Amount ₹{$amt} exceeds remaining due of ₹{$remaining} for Installment #{$installment['installment_number']}.");
            }

            $validatedRows[] = [
                'installment' => $installment,
                'ticket_id' => (int) $ticket['id'],
                'amount' => $amt,
            ];
        }

        $bankAccountId = $this->resolveBankAccountId((string) $data['payment_mode'], $data['bank_account_id'] ?? null);
        $cheque = self::resolveChequeDetails((string) $data['payment_mode'], $data);

        $isMulti = count($validatedRows) > 1;
        $batchJson = $isMulti ? json_encode(['batch_id' => bin2hex(random_bytes(8))]) : null;

        $pdo = Database::connection();
        $pdo->beginTransaction();
        $createdIds = [];

        try {
            foreach ($validatedRows as $idx => $row) {
                $instId = (int) $row['installment']['id'];
                $amt = $row['amount'];
                $rowUuid = $baseUuid ? ($isMulti ? "$baseUuid-$idx" : $baseUuid) : null;

                $paymentId = $this->payments->create($pdo, [
                    'payment_type' => 'collection',
                    'member_id' => $memberId,
                    'group_ticket_id' => $row['ticket_id'],
                    'installment_id' => $instId,
                    'amount' => $amt,
                    'payment_mode' => $data['payment_mode'],
                    'bank_account_id' => $bankAccountId,
                    'transaction_reference' => $data['transaction_reference'] ?? null,
                    'cheque_number' => $cheque['cheque_number'],
                    'cheque_date' => $cheque['cheque_date'],
                    'cheque_bank' => $cheque['cheque_bank'],
                    'payment_date' => $data['payment_date'] ?? date('Y-m-d'),
                    'status' => 'completed',
                    'documents_json' => $batchJson,
                    'client_uuid' => $rowUuid,
                ], $userId);

                $this->installments->applyPayment($pdo, $instId, $amt);
                $createdIds[] = $paymentId;
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        foreach ($createdIds as $idx => $pid) {
            Audit::log($userId, 'collect_payment', 'payment', $pid, [
                'amount' => $validatedRows[$idx]['amount'],
                'installment_id' => (int) $validatedRows[$idx]['installment']['id'],
                'multi_installment' => $isMulti,
            ]);
        }

        if ($groupId !== null) {
            (new ChitGroupService())->evaluateCompletion($groupId, $userId);
        }

        return $this->payments->find($createdIds[0]);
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
        if ($payment['payment_type'] === 'refund') {
            throw new InvalidArgumentException('Refund transactions cannot be reversed');
        }
        if (($payment['group_status'] ?? '') === 'completed') {
            throw new InvalidArgumentException('Cannot reverse a payment belonging to a completed chit group');
        }

        $pdo = Database::connection();
        $refCheck = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE refund_of_payment_id = :id AND payment_type = 'refund' AND status = 'completed'"
        );
        $refCheck->execute(['id' => $id]);
        if ((float) $refCheck->fetchColumn() > 0) {
            throw new InvalidArgumentException('Cannot reverse a payment that already has refunds issued against it');
        }

        $existingNotes = trim((string) ($payment['verification_notes'] ?? ''));
        $reversalLine = 'Reversed (' . date('Y-m-d H:i:s') . '): ' . $cleanReason;
        $notes = $existingNotes !== '' ? "$existingNotes\n$reversalLine" : $reversalLine;

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $lock = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
            $stmt = $pdo->prepare("SELECT status FROM payments WHERE id = :id$lock");
            $stmt->execute(['id' => $id]);
            $locked = $stmt->fetch();
            if (!$locked || $locked['status'] !== 'completed') {
                throw new InvalidArgumentException('Only completed payments can be reversed');
            }

            if (!$this->payments->markCancelled($pdo, $id, $notes)) {
                throw new InvalidArgumentException('Only completed payments can be reversed');
            }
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

    public function installmentHistory(int $installmentId): array
    {
        $installment = $this->installments->findWithContext($installmentId);
        if (!$installment) {
            throw new InvalidArgumentException('Installment not found');
        }

        $transactions = $this->payments->forInstallmentHistory($installmentId);
        $totalCollected = 0.0;
        $totalRefunded = 0.0;

        foreach ($transactions as &$tx) {
            $amt = round((float) $tx['amount'], 2);
            $refundedAmt = round((float) ($tx['refunded_amount'] ?? 0), 2);
            $tx['refundable_amount'] = ($tx['payment_type'] === 'collection' && $tx['status'] === 'completed')
                ? max(0.0, round($amt - $refundedAmt, 2))
                : 0.0;

            if ($tx['status'] === 'completed') {
                if ($tx['payment_type'] === 'collection') {
                    $totalCollected += $amt;
                } elseif ($tx['payment_type'] === 'refund') {
                    $totalRefunded += $amt;
                }
            }
        }
        unset($tx);

        $dueAmount = round((float) $installment['due_amount'], 2);
        $paidAmount = round((float) $installment['paid_amount'], 2);

        return [
            'installment' => $installment,
            'summary' => [
                'due_amount' => $dueAmount,
                'total_collected' => round($totalCollected, 2),
                'total_refunded' => round($totalRefunded, 2),
                'net_paid' => $paidAmount,
                'balance' => max(0.0, round($dueAmount - $paidAmount, 2)),
            ],
            'transactions' => $transactions,
        ];
    }

    public function refundInstallment(int $installmentId, array $data, ?int $userId): array
    {
        if (!empty($data['client_uuid'])) {
            $existing = $this->payments->findByClientUuid($data['client_uuid']);
            if ($existing) {
                return $this->payments->find((int) $existing['id']);
            }
        }

        $cleanReason = trim((string) ($data['reason'] ?? ''));
        if ($cleanReason === '') {
            throw new InvalidArgumentException('A reason is required to process a refund');
        }

        $amount = round((float) ($data['amount'] ?? 0), 2);
        if ($amount <= 0) {
            throw new InvalidArgumentException('Refund amount must be greater than zero');
        }

        $bankAccountId = $this->resolveBankAccountId((string) $data['payment_mode'], $data['bank_account_id'] ?? null);
        $cheque = self::resolveChequeDetails((string) $data['payment_mode'], $data);

        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $lock = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
            $instStmt = $pdo->prepare(
                "SELECT i.*, gt.group_id, gt.member_id, g.status AS group_status
                 FROM installments i
                 JOIN group_tickets gt ON gt.id = i.group_ticket_id
                 JOIN chit_groups g ON g.id = gt.group_id
                 WHERE i.id = :id$lock"
            );
            $instStmt->execute(['id' => $installmentId]);
            $inst = $instStmt->fetch();
            if (!$inst) {
                throw new InvalidArgumentException('Installment not found');
            }
            if (($inst['group_status'] ?? '') !== 'active') {
                $gStatus = $inst['group_status'] ?? 'non-active';
                throw new InvalidArgumentException("Cannot refund an installment belonging to a {$gStatus} chit group");
            }
            if (round((float) $inst['paid_amount'], 2) <= 0) {
                throw new InvalidArgumentException('This installment has no paid amount to refund');
            }

            $requestedPaymentId = !empty($data['payment_id']) ? (int) $data['payment_id'] : null;
            if ($requestedPaymentId !== null) {
                $pStmt = $pdo->prepare(
                    "SELECT * FROM payments
                     WHERE id = :pid AND installment_id = :iid AND payment_type = 'collection' AND status = 'completed'$lock"
                );
                $pStmt->execute(['pid' => $requestedPaymentId, 'iid' => $installmentId]);
                $origPayment = $pStmt->fetch();
                if (!$origPayment) {
                    throw new InvalidArgumentException('Original completed payment not found for this installment');
                }
            } else {
                $pStmt = $pdo->prepare(
                    "SELECT p.*
                     FROM payments p
                     WHERE p.installment_id = :iid AND p.payment_type = 'collection' AND p.status = 'completed'
                       AND p.amount > COALESCE((
                           SELECT SUM(r.amount) FROM payments r
                           WHERE r.refund_of_payment_id = p.id AND r.payment_type = 'refund' AND r.status = 'completed'
                       ), 0)
                     ORDER BY p.id DESC$lock"
                );
                $pStmt->execute(['iid' => $installmentId]);
                $candidates = $pStmt->fetchAll();
                if (empty($candidates)) {
                    throw new InvalidArgumentException('No refundable payment found for this installment');
                }
                if (count($candidates) > 1) {
                    throw new InvalidArgumentException('Multiple payments exist for this installment. Please select which payment receipt to refund.');
                }
                $origPayment = $candidates[0];
            }

            $refStmt = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0)
                 FROM payments
                 WHERE refund_of_payment_id = :pid AND payment_type = 'refund' AND status = 'completed'"
            );
            $refStmt->execute(['pid' => (int) $origPayment['id']]);
            $alreadyRefunded = round((float) $refStmt->fetchColumn(), 2);
            $refundable = round((float) $origPayment['amount'] - $alreadyRefunded, 2);

            if ($refundable <= 0) {
                throw new InvalidArgumentException('This payment has already been fully refunded');
            }
            if ($amount > $refundable) {
                throw new InvalidArgumentException("Refund amount ₹{$amount} exceeds remaining refundable amount of ₹{$refundable}");
            }
            if ($amount > round((float) $inst['paid_amount'], 2)) {
                throw new InvalidArgumentException('Refund amount exceeds the installment paid amount');
            }

            $refundId = $this->payments->create($pdo, [
                'payment_type' => 'refund',
                'member_id' => (int) $origPayment['member_id'],
                'group_ticket_id' => $origPayment['group_ticket_id'] ? (int) $origPayment['group_ticket_id'] : null,
                'installment_id' => $installmentId,
                'refund_of_payment_id' => (int) $origPayment['id'],
                'amount' => $amount,
                'payment_mode' => $data['payment_mode'],
                'bank_account_id' => $bankAccountId,
                'transaction_reference' => isset($data['transaction_reference']) && trim((string) $data['transaction_reference']) !== ''
                    ? trim((string) $data['transaction_reference'])
                    : null,
                'cheque_number' => $cheque['cheque_number'],
                'cheque_date' => $cheque['cheque_date'],
                'cheque_bank' => $cheque['cheque_bank'],
                'payment_date' => $data['payment_date'] ?? date('Y-m-d'),
                'status' => 'completed',
                'verification_notes' => $cleanReason,
                'client_uuid' => $data['client_uuid'] ?? null,
            ], $userId);

            $this->installments->reversePayment($pdo, $installmentId, $amount);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        $refund = $this->payments->find($refundId);
        Audit::log($userId, 'refund_payment', 'payment', $refundId, [
            'receipt_number' => $refund['receipt_number'] ?? null,
            'refund_of_payment_id' => (int) $origPayment['id'],
            'refund_of_receipt_number' => $origPayment['receipt_number'] ?? null,
            'installment_id' => $installmentId,
            'amount' => $amount,
            'payment_mode' => $data['payment_mode'],
            'payment_date' => $data['payment_date'] ?? date('Y-m-d'),
            'reason' => $cleanReason,
        ]);

        return $refund;
    }

    public function updateDetails(int $paymentId, array $data, ?int $userId): array
    {
        $cleanReason = trim((string) ($data['reason'] ?? ''));
        if ($cleanReason === '') {
            throw new InvalidArgumentException('A reason is required when editing payment details');
        }

        $payment = $this->payments->find($paymentId);
        if (!$payment) {
            throw new InvalidArgumentException('Payment not found');
        }
        if ($payment['status'] !== 'completed') {
            throw new InvalidArgumentException('Only completed payments can be edited');
        }
        if (($payment['group_status'] ?? '') === 'cancelled') {
            throw new InvalidArgumentException('Cannot edit a payment belonging to a cancelled chit group');
        }

        $newMode = $data['payment_mode'];
        $newDate = $data['payment_date'];
        $newBankAccountId = $this->resolveBankAccountId(
            $newMode,
            $data['bank_account_id'] ?? null,
            $payment['bank_account_id'] ? (int) $payment['bank_account_id'] : null
        );
        $newRef = isset($data['transaction_reference']) && trim((string) $data['transaction_reference']) !== ''
            ? trim((string) $data['transaction_reference'])
            : null;
        $newCheque = self::resolveChequeDetails($newMode, $data);

        $before = [
            'payment_mode' => $payment['payment_mode'],
            'bank_account_id' => $payment['bank_account_id'] ? (int) $payment['bank_account_id'] : null,
            'payment_date' => $payment['payment_date'],
            'transaction_reference' => $payment['transaction_reference'],
            'cheque_number' => $payment['cheque_number'] ?? null,
            'cheque_date' => $payment['cheque_date'] ?? null,
            'cheque_bank' => $payment['cheque_bank'] ?? null,
        ];
        $after = [
            'payment_mode' => $newMode,
            'bank_account_id' => $newBankAccountId,
            'payment_date' => $newDate,
            'transaction_reference' => $newRef,
            'cheque_number' => $newCheque['cheque_number'],
            'cheque_date' => $newCheque['cheque_date'],
            'cheque_bank' => $newCheque['cheque_bank'],
        ];

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $updated = $this->payments->updateDetails($pdo, $paymentId, $after);
            if (!$updated) {
                throw new InvalidArgumentException('Only completed payments can be edited');
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'edit_payment', 'payment', $paymentId, [
            'receipt_number' => $payment['receipt_number'],
            'before' => $before,
            'after' => $after,
            'reason' => $cleanReason,
        ]);

        return $this->payments->find($paymentId);
    }
}
