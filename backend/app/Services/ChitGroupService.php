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
     * Prevents duplicate members, duplicate ticket numbers, and out-of-range tickets.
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

        $seenMembers = [];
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
            if (isset($seenMembers[$memberId])) {
                throw new InvalidArgumentException('Duplicate member selection is not allowed when creating a group.');
            }
            $member = $this->members->find($memberId);
            if (!$member) {
                throw new InvalidArgumentException("Member #{$memberId} not found");
            }
            if (!(int) $member['is_active']) {
                throw new InvalidArgumentException("Cannot allocate a ticket to inactive member {$member['name']}");
            }
            $seenMembers[$memberId] = true;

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

        if (isset($data['chit_value']) && (float) $data['chit_value'] <= 0) {
            throw new InvalidArgumentException('Chit value must be greater than zero');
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

        $hasFinancialHistory = ((int) ($group['completed_auctions_count'] ?? 0)) > 0
            || ((int) ($group['active_payments_count'] ?? 0)) > 0;
        $allocatedTickets = (int) ($group['allocated_tickets'] ?? 0);

        if ($allocatedTickets > 0 && isset($data['ticket_count']) && (int) $data['ticket_count'] < $allocatedTickets) {
            throw new InvalidArgumentException("Ticket count cannot be less than already allocated tickets ({$allocatedTickets}).");
        }

        if ($hasFinancialHistory) {
            $immutable = ['chit_value', 'ticket_count', 'duration_months', 'monthly_installment', 'start_date'];
            foreach ($immutable as $field) {
                if (!isset($data[$field])) {
                    continue;
                }
                $changed = match ($field) {
                    'chit_value', 'monthly_installment' => round((float) $data[$field], 2) !== round((float) $group[$field], 2),
                    'ticket_count', 'duration_months' => (int) $data[$field] !== (int) $group[$field],
                    default => (string) $data[$field] !== (string) $group[$field],
                };
                if ($changed) {
                    throw new InvalidArgumentException('Cannot modify core financial terms (chit value, ticket count, duration, installment, or start date) because this group already has payments or completed auctions.');
                }
            }
        } elseif ($allocatedTickets > 0) {
            $scheduleFields = ['duration_months', 'monthly_installment', 'start_date'];
            foreach ($scheduleFields as $field) {
                if (isset($data[$field]) && (string) $data[$field] !== (string) $group[$field]) {
                    throw new InvalidArgumentException('Cannot modify duration, monthly installment, or start date after tickets have been allocated.');
                }
            }
        }

        $this->groups->update($id, $data);
        Audit::log($userId, 'update', 'chit_group', $id);
        return $this->groups->find($id);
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
