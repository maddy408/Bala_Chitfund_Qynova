<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use App\Repositories\GroupTicketRepository;
use App\Repositories\InstallmentRepository;
use App\Repositories\MemberRepository;
use InvalidArgumentException;

class ChitGroupService
{
    public function __construct(
        private ChitGroupRepository $groups = new ChitGroupRepository(),
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
        private MemberRepository $members = new MemberRepository(),
    ) {
    }

    public function list(
        array $filters = [],
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'g.created_at',
        string $sortDir = 'DESC'
    ): array {
        return $this->groups->paginate($filters, $page, $limit, $sortExpr, $sortDir);
    }

    public function options(): array
    {
        return $this->groups->options();
    }

    public function find(int $id): ?array
    {
        return $this->groups->find($id);
    }

    public function create(array $data, ?int $userId): array
    {
        $chitValue = (float) $data['chit_value'];
        $ticketCount = (int) $data['ticket_count'];
        $durationMonths = (int) $data['duration_months'];
        $monthlyInstallment = (float) $data['monthly_installment'];

        if ($chitValue <= 0) {
            throw new InvalidArgumentException('Chit value must be greater than zero');
        }
        if ($ticketCount < 1) {
            throw new InvalidArgumentException('Ticket count must be at least 1');
        }
        if ($durationMonths < 1) {
            throw new InvalidArgumentException('Duration must be at least 1 month');
        }
        if ($monthlyInstallment <= 0) {
            throw new InvalidArgumentException('Monthly installment must be greater than zero');
        }
        if (isset($data['auction_day_of_month']) && $data['auction_day_of_month'] !== '' && $data['auction_day_of_month'] !== null) {
            $day = (int) $data['auction_day_of_month'];
            if ($day < 1 || $day > 31) {
                throw new InvalidArgumentException('Auction day of month must be between 1 and 31');
            }
        }

        if (isset($data['commission_percent']) && (float) $data['commission_percent'] < 0) {
            throw new InvalidArgumentException('Commission percent cannot be negative');
        }

        $winnerExtra = ($data['winner_extra_monthly_amount'] ?? '') === '' ? 0.0 : round((float) $data['winner_extra_monthly_amount'], 2);
        if ($winnerExtra < 0) {
            throw new InvalidArgumentException('Extra monthly amount for auction winner cannot be negative');
        }
        $data['winner_extra_monthly_amount'] = $winnerExtra;
        $data['winner_extra_effective_date'] = null;

        if ($monthlyInstallment * $durationMonths > $chitValue * 1.5) {
            // Sanity guard only - not a hard business rule, just catches obvious data-entry mistakes.
            throw new InvalidArgumentException('Monthly installment × duration looks inconsistent with the chit value. Please double-check.');
        }

        $assignments = $this->validateInitialAssignments($data['assignments'] ?? [], $ticketCount);

        $pdo = Database::connection();
        $pdo->beginTransaction();

        $createdTickets = [];
        try {
            $data['group_code'] = $this->groups->nextGroupCode();
            $id = $this->groups->create($data, $userId);

            foreach ($assignments as $assignment) {
                $ticketId = $this->tickets->create($pdo, [
                    'group_id' => $id,
                    'ticket_number' => $assignment['ticket_number'],
                    'member_id' => $assignment['member_id'],
                    'allocated_at' => $assignment['allocated_at'] ?? date('Y-m-d'),
                    'client_uuid' => $assignment['client_uuid'] ?? null,
                ], $userId);

                $this->installments->generateSchedule(
                    $pdo,
                    $ticketId,
                    $durationMonths,
                    $monthlyInstallment,
                    $data['start_date']
                );

                $createdTickets[] = [
                    'id' => $ticketId,
                    'ticket_number' => $assignment['ticket_number'],
                    'member_id' => $assignment['member_id'],
                ];
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'create', 'chit_group', $id, [
            'group_code' => $data['group_code'],
            'assigned_tickets' => count($createdTickets),
        ]);
        foreach ($createdTickets as $t) {
            Audit::log($userId, 'allocate', 'group_ticket', $t['id'], [
                'group_id' => $id,
                'ticket_number' => $t['ticket_number'],
                'member_id' => $t['member_id'],
            ]);
        }

        return $this->groups->find($id);
    }

    /**
     * Validates optional initial member-ticket assignments for a new group.
     * Supports multiple tickets per member while preventing duplicate ticket numbers and out-of-range tickets.
     */
    private function validateInitialAssignments(mixed $rawAssignments, int $ticketCount): array
    {
        if ($rawAssignments === null || $rawAssignments === []) {
            return [];
        }
        if (!is_array($rawAssignments)) {
            throw new InvalidArgumentException('assignments must be an array');
        }
        if (count($rawAssignments) > $ticketCount) {
            throw new InvalidArgumentException("Cannot assign more than {$ticketCount} ticket(s) to this group.");
        }

        $memberCache = [];
        $usedNumbers = [];
        $pendingAutoAssign = [];
        $normalized = [];

        foreach ($rawAssignments as $idx => $item) {
            if (!is_array($item)) {
                throw new InvalidArgumentException('Invalid assignment entry at row ' . ($idx + 1));
            }
            $memberId = (int) ($item['member_id'] ?? 0);
            if ($memberId <= 0) {
                throw new InvalidArgumentException('Invalid member selected at row ' . ($idx + 1));
            }
            if (!isset($memberCache[$memberId])) {
                $member = $this->members->find($memberId);
                if (!$member) {
                    throw new InvalidArgumentException("Member #{$memberId} not found");
                }
                if (!(int) $member['is_active']) {
                    throw new InvalidArgumentException("Cannot allocate a ticket to inactive member {$member['name']}");
                }
                $memberCache[$memberId] = $member;
            }

            $rawTicket = $item['ticket_number'] ?? null;
            if ($rawTicket !== null && $rawTicket !== '') {
                $ticketNumber = filter_var($rawTicket, FILTER_VALIDATE_INT);
                if ($ticketNumber === false || $ticketNumber < 1 || $ticketNumber > $ticketCount) {
                    throw new InvalidArgumentException("Ticket number must be between 1 and {$ticketCount}");
                }
                if (isset($usedNumbers[$ticketNumber])) {
                    throw new InvalidArgumentException("Ticket #{$ticketNumber} is assigned more than once.");
                }
                $usedNumbers[$ticketNumber] = true;
            } else {
                $ticketNumber = null;
            }

            $entry = [
                'member_id' => $memberId,
                'ticket_number' => $ticketNumber,
                'allocated_at' => $item['allocated_at'] ?? null,
                'client_uuid' => $item['client_uuid'] ?? null,
            ];
            if ($ticketNumber === null) {
                $pendingAutoAssign[] = count($normalized);
            }
            $normalized[] = $entry;
        }

        $nextNum = 1;
        foreach ($pendingAutoAssign as $index) {
            while ($nextNum <= $ticketCount && isset($usedNumbers[$nextNum])) {
                $nextNum++;
            }
            if ($nextNum > $ticketCount) {
                throw new InvalidArgumentException('Not enough available tickets for all selected members.');
            }
            $usedNumbers[$nextNum] = true;
            $normalized[$index]['ticket_number'] = $nextNum;
        }

        return $normalized;
    }

    public function update(int $id, array $data, ?int $userId): array
    {
        $group = $this->groups->find($id);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException("Only active chit groups can be edited (current status: {$group['status']}).");
        }

        if (array_key_exists('status', $data) && $data['status'] !== null && $data['status'] !== '' && $data['status'] !== $group['status']) {
            throw new InvalidArgumentException('Group status cannot be changed manually. Completed status is managed automatically.');
        }
        unset($data['status']);

        if (isset($data['chit_value']) && (float) $data['chit_value'] <= 0) {
            throw new InvalidArgumentException('Chit value must be greater than zero');
        }
        if (
            array_key_exists('chit_value', $data)
            && $data['chit_value'] !== null
            && $data['chit_value'] !== ''
            && round((float) $data['chit_value'], 2) !== round((float) $group['chit_value'], 2)
            && $this->groups->hasRecordedPayments($id)
        ) {
            throw new InvalidArgumentException('Chit value is locked and cannot be edited once a payment has been recorded for this group.');
        }
        if (isset($data['ticket_count']) && (int) $data['ticket_count'] < 1) {
            throw new InvalidArgumentException('Ticket count must be at least 1');
        }
        if (isset($data['duration_months']) && (int) $data['duration_months'] < 1) {
            throw new InvalidArgumentException('Duration must be at least 1 month');
        }
        if (isset($data['monthly_installment']) && (float) $data['monthly_installment'] <= 0) {
            throw new InvalidArgumentException('Monthly installment must be greater than zero');
        }
        if (isset($data['auction_day_of_month']) && $data['auction_day_of_month'] !== '' && $data['auction_day_of_month'] !== null) {
            $day = (int) $data['auction_day_of_month'];
            if ($day < 1 || $day > 31) {
                throw new InvalidArgumentException('Auction day of month must be between 1 and 31');
            }
        }

        if (array_key_exists('winner_extra_monthly_amount', $data)) {
            $newExtra = ($data['winner_extra_monthly_amount'] === '' || $data['winner_extra_monthly_amount'] === null)
                ? 0.0
                : round((float) $data['winner_extra_monthly_amount'], 2);
            if ($newExtra < 0) {
                throw new InvalidArgumentException('Extra monthly amount for auction winner cannot be negative');
            }
            $data['winner_extra_monthly_amount'] = $newExtra;
        }
        $data['winner_extra_effective_date'] = null;

        $allocatedTickets = (int) ($group['allocated_tickets'] ?? 0);

        if ($allocatedTickets > 0 && isset($data['ticket_count']) && (int) $data['ticket_count'] < $allocatedTickets) {
            throw new InvalidArgumentException("Ticket count cannot be less than already allocated tickets ({$allocatedTickets}).");
        }

        $newDuration = isset($data['duration_months']) ? (int) $data['duration_months'] : (int) $group['duration_months'];
        $newInstallment = isset($data['monthly_installment']) ? (float) $data['monthly_installment'] : (float) $group['monthly_installment'];
        $newStartDate = isset($data['start_date']) ? (string) $data['start_date'] : (string) $group['start_date'];

        $scheduleChanged = $allocatedTickets > 0 && (
            $newDuration !== (int) $group['duration_months']
            || round($newInstallment, 2) !== round((float) $group['monthly_installment'], 2)
            || $newStartDate !== (string) $group['start_date']
        );

        $pdo = Database::connection();

        if ($newDuration < (int) $group['duration_months']) {
            $maxAuctionStmt = $pdo->prepare(
                "SELECT COALESCE(MAX(installment_number), 0) FROM auctions WHERE group_id = :group_id AND status != 'cancelled'"
            );
            $maxAuctionStmt->execute(['group_id' => $id]);
            $maxAuctionInst = (int) $maxAuctionStmt->fetchColumn();
            if ($maxAuctionInst > $newDuration) {
                throw new InvalidArgumentException("Duration cannot be less than existing auction installment #{$maxAuctionInst}.");
            }

            if ($allocatedTickets > 0) {
                $maxPaidRefStmt = $pdo->prepare(
                    'SELECT COALESCE(MAX(i.installment_number), 0)
                     FROM installments i
                     JOIN group_tickets gt ON gt.id = i.group_ticket_id
                     WHERE gt.group_id = :group_id
                       AND (i.paid_amount > 0 OR EXISTS (SELECT 1 FROM payments p WHERE p.installment_id = i.id))'
                );
                $maxPaidRefStmt->execute(['group_id' => $id]);
                $maxRef = (int) $maxPaidRefStmt->fetchColumn();
                if ($maxRef > $newDuration) {
                    throw new InvalidArgumentException("Cannot reduce duration below installment #{$maxRef} because payment history references it.");
                }
            }
        }

        if ($scheduleChanged) {
            $maxCompletedStmt = $pdo->prepare(
                "SELECT COALESCE(MAX(installment_number), 0) FROM auctions WHERE group_id = :group_id AND status = 'completed'"
            );
            $maxCompletedStmt->execute(['group_id' => $id]);
            $minFutureInstallment = (int) $maxCompletedStmt->fetchColumn();

            $pdo->beginTransaction();
            try {
                $this->groups->update($id, $data);
                $this->installments->syncScheduleForGroup(
                    $pdo,
                    $id,
                    $newDuration,
                    $newInstallment,
                    $newStartDate,
                    $minFutureInstallment
                );
                $pdo->commit();
            } catch (\Throwable $e) {
                $pdo->rollBack();
                throw $e;
            }
        } else {
            $this->groups->update($id, $data);
        }

        Audit::log($userId, 'update', 'chit_group', $id, array_filter([
            'winner_extra_monthly_amount' => $data['winner_extra_monthly_amount'] ?? null,
            'winner_extra_effective_date' => $data['winner_extra_effective_date'] ?? null,
            'schedule_resynced' => $scheduleChanged ? true : null,
        ], fn ($v) => $v !== null));

        $this->evaluateCompletion($id, $userId);
        return $this->groups->find($id);
    }

    public function evaluateCompletion(int $groupId, ?int $userId = null): bool
    {
        $completed = $this->groups->evaluateCompletion(Database::connection(), $groupId);
        if ($completed) {
            Audit::log($userId, 'auto_complete', 'chit_group', $groupId, [
                'reason' => 'All auctions, scheduled installments, and financial obligations completed',
            ]);
        }
        return $completed;
    }

    public function delete(int $id, ?int $userId, string $reason = ''): void
    {
        $group = $this->groups->find($id);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if (!$group['can_delete']) {
            throw new InvalidArgumentException('Cannot delete chit group because it has allocated tickets or auctions. Cancel the group instead if no active transactions exist.');
        }

        $this->groups->delete($id);
        Audit::log($userId, 'delete', 'chit_group', $id, [
            'group_code' => $group['group_code'],
            'name' => $group['name'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Removed unused chit group',
        ]);
    }

    public function cancel(int $id, ?int $userId, string $reason = ''): array
    {
        $group = $this->groups->find($id);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException("Only active chit groups can be cancelled (current status: {$group['status']})");
        }
        if ($group['completed_auctions_count'] > 0 || $group['active_payments_count'] > 0) {
            throw new InvalidArgumentException('Cannot cancel chit group because it has completed auctions or active payment records.');
        }

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $this->groups->cancel($pdo, $id);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'cancel', 'chit_group', $id, [
            'group_code' => $group['group_code'],
            'name' => $group['name'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Cancelled by owner',
        ]);

        return $this->groups->find($id);
    }

    public function restore(int $id, ?int $userId, string $reason = ''): array
    {
        $group = $this->groups->find($id);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'cancelled') {
            throw new InvalidArgumentException("Only cancelled chit groups can be restored (current status: {$group['status']}).");
        }

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $this->groups->restore($pdo, $id);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'restore', 'chit_group', $id, [
            'group_code' => $group['group_code'],
            'name' => $group['name'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Restored by owner',
        ]);

        return $this->groups->find($id);
    }
}
