<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use App\Repositories\GroupTicketRepository;
use App\Repositories\InstallmentRepository;
use App\Repositories\MemberRepository;
use InvalidArgumentException;

class GroupTicketService
{
    public function __construct(
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
        private ChitGroupRepository $groups = new ChitGroupRepository(),
        private MemberRepository $members = new MemberRepository(),
    ) {
    }

    public function list(
        int $groupId,
        array $filters = [],
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'gt.ticket_number',
        string $sortDir = 'ASC'
    ): array {
        return $this->tickets->forGroupPaginated($groupId, $filters, $page, $limit, $sortExpr, $sortDir);
    }

    public function allForGroup(int $groupId): array
    {
        return $this->tickets->forGroup($groupId);
    }

    public function allocate(int $groupId, array $data, ?int $userId): array
    {
        if (!empty($data['client_uuid'])) {
            $existing = $this->tickets->findByClientUuid($data['client_uuid']);
            if ($existing) {
                return $existing;
            }
        }

        $group = $this->groups->find($groupId);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException('Tickets can only be allocated to an active chit group');
        }

        $member = $this->members->find((int) $data['member_id']);
        if (!$member) {
            throw new InvalidArgumentException('Member not found');
        }
        if (!(int) $member['is_active']) {
            throw new InvalidArgumentException('Cannot allocate a ticket to an inactive member');
        }

        if (isset($data['ticket_number']) && $data['ticket_number'] !== '') {
            $ticketNumber = (int) $data['ticket_number'];
        } else {
            $ticketNumber = $this->tickets->nextAvailableTicketNumber($groupId, (int) $group['ticket_count']);
            if ($ticketNumber === null) {
                throw new InvalidArgumentException('All tickets in this group are already allocated');
            }
        }

        if ($ticketNumber < 1 || $ticketNumber > (int) $group['ticket_count']) {
            throw new InvalidArgumentException("Ticket number must be between 1 and {$group['ticket_count']}");
        }

        if ($this->tickets->ticketNumberTaken($groupId, $ticketNumber)) {
            throw new InvalidArgumentException("Ticket #$ticketNumber is already allocated in this group");
        }

        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $ticketId = $this->tickets->create($pdo, [
                'group_id' => $groupId,
                'ticket_number' => $ticketNumber,
                'member_id' => $data['member_id'],
                'allocated_at' => $data['allocated_at'] ?? date('Y-m-d'),
                'client_uuid' => $data['client_uuid'] ?? null,
            ], $userId);

            $this->installments->generateSchedule(
                $pdo,
                $ticketId,
                (int) $group['duration_months'],
                (float) $group['monthly_installment'],
                $group['start_date']
            );

            $this->installments->applyCompletedAuctionsToTicket(
                $pdo,
                $groupId,
                $ticketId,
                (int) $group['ticket_count']
            );

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'allocate', 'group_ticket', $ticketId, ['group_id' => $groupId, 'ticket_number' => $ticketNumber]);

        return $this->tickets->find($ticketId);
    }

    public function allocateBulk(int $groupId, array $assignments, ?int $userId): array
    {
        if (empty($assignments)) {
            throw new InvalidArgumentException('Please select at least one member to assign.');
        }

        $group = $this->groups->find($groupId);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException('Tickets can only be allocated to an active chit group');
        }

        $ticketCount = (int) $group['ticket_count'];
        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $createdTickets = [];
            $usedNumbers = [];

            foreach ($assignments as $idx => $item) {
                $memberId = (int) ($item['member_id'] ?? 0);
                if ($memberId <= 0) {
                    throw new InvalidArgumentException('Invalid member selected at row ' . ($idx + 1));
                }

                $member = $this->members->find($memberId);
                if (!$member) {
                    throw new InvalidArgumentException("Member #{$memberId} not found");
                }
                if (!(int) $member['is_active']) {
                    throw new InvalidArgumentException("Cannot allocate a ticket to inactive member {$member['name']}");
                }

                if (isset($item['ticket_number']) && $item['ticket_number'] !== '' && $item['ticket_number'] !== null) {
                    $ticketNumber = (int) $item['ticket_number'];
                } else {
                    $ticketNumber = $this->tickets->nextAvailableTicketNumber($groupId, $ticketCount);
                    while ($ticketNumber !== null && isset($usedNumbers[$ticketNumber])) {
                        $ticketNumber++;
                        if ($ticketNumber > $ticketCount) {
                            $ticketNumber = null;
                            break;
                        }
                        if ($this->tickets->ticketNumberTaken($groupId, $ticketNumber)) {
                            $usedNumbers[$ticketNumber] = true;
                        }
                    }
                    if ($ticketNumber === null) {
                        throw new InvalidArgumentException('Not enough remaining tickets in this group for all selected members.');
                    }
                }

                if ($ticketNumber < 1 || $ticketNumber > $ticketCount) {
                    throw new InvalidArgumentException("Ticket number must be between 1 and {$ticketCount}");
                }
                if (isset($usedNumbers[$ticketNumber]) || $this->tickets->ticketNumberTaken($groupId, $ticketNumber)) {
                    throw new InvalidArgumentException("Ticket #{$ticketNumber} is already allocated in this group");
                }

                $usedNumbers[$ticketNumber] = true;

                $ticketId = $this->tickets->create($pdo, [
                    'group_id' => $groupId,
                    'ticket_number' => $ticketNumber,
                    'member_id' => $memberId,
                    'allocated_at' => $item['allocated_at'] ?? date('Y-m-d'),
                    'client_uuid' => $item['client_uuid'] ?? null,
                ], $userId);

                $this->installments->generateSchedule(
                    $pdo,
                    $ticketId,
                    (int) $group['duration_months'],
                    (float) $group['monthly_installment'],
                    $group['start_date']
                );

                $this->installments->applyCompletedAuctionsToTicket(
                    $pdo,
                    $groupId,
                    $ticketId,
                    $ticketCount
                );

                $createdTickets[] = $ticketId;
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        foreach ($createdTickets as $ticketId) {
            $t = $this->tickets->find($ticketId);
            if ($t) {
                Audit::log($userId, 'allocate', 'group_ticket', $ticketId, [
                    'group_id' => $groupId,
                    'ticket_number' => (int) $t['ticket_number'],
                    'bulk' => true,
                ]);
            }
        }

        return array_values(array_filter(array_map(fn ($id) => $this->tickets->find($id), $createdTickets)));
    }

    public function replaceMember(int $groupId, int $ticketId, int $newMemberId, ?int $userId, string $reason = ''): array
    {
        $group = $this->groups->find($groupId);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException('Members can only be replaced in an active chit group');
        }

        $ticket = $this->tickets->find($ticketId);
        if (!$ticket || (int) $ticket['group_id'] !== $groupId) {
            throw new InvalidArgumentException('Ticket not found in this chit group');
        }
        if ($ticket['status'] !== 'active' || !empty($ticket['won_auction_id'])) {
            throw new InvalidArgumentException('Cannot replace member on a ticket that has already won an auction or is completed; winner status cannot be transferred.');
        }

        $oldMemberId = (int) $ticket['member_id'];
        if ($newMemberId === $oldMemberId) {
            throw new InvalidArgumentException('Please select a different member to replace the current member.');
        }

        $newMember = $this->members->find($newMemberId);
        if (!$newMember) {
            throw new InvalidArgumentException('Replacement member not found');
        }
        if (!(int) $newMember['is_active']) {
            throw new InvalidArgumentException('Cannot assign an inactive member to a ticket');
        }

        $oldMember = $this->members->find($oldMemberId);

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            // Only updates group_tickets.member_id; existing payments, ledgers, and auction records remain untouched.
            $this->tickets->replaceMember($pdo, $ticketId, $newMemberId);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'replace_member', 'group_ticket', $ticketId, [
            'group_id' => $groupId,
            'group_code' => $group['group_code'],
            'ticket_number' => (int) $ticket['ticket_number'],
            'old_member_id' => $oldMemberId,
            'old_member_name' => $oldMember['name'] ?? null,
            'new_member_id' => $newMemberId,
            'new_member_name' => $newMember['name'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Member replaced on active ticket',
        ]);

        return $this->tickets->find($ticketId);
    }

    public function delete(int $groupId, int $ticketId, ?int $userId, string $reason = ''): void
    {
        $group = $this->groups->find($groupId);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException('Tickets can only be removed from an active chit group');
        }

        $ticket = $this->tickets->find($ticketId);
        if (!$ticket || (int) $ticket['group_id'] !== $groupId) {
            throw new InvalidArgumentException('Ticket not found in this chit group');
        }
        if ($ticket['status'] !== 'active') {
            throw new InvalidArgumentException("Cannot remove a ticket with status '{$ticket['status']}'");
        }

        $deps = $this->tickets->dependencyCounts($ticketId);
        if ($deps['payments'] > 0 || $deps['paid_installments'] > 0) {
            throw new InvalidArgumentException('Cannot remove ticket because it has recorded installment payments.');
        }
        if ($deps['bids'] > 0) {
            throw new InvalidArgumentException('Cannot remove ticket because it has recorded auction bids.');
        }
        if ($deps['dividends'] > 0) {
            throw new InvalidArgumentException('Cannot remove ticket because it has recorded auction dividends.');
        }

        $member = $this->members->find((int) $ticket['member_id']);

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $this->tickets->deleteWithInstallments($pdo, $ticketId);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'delete', 'group_ticket', $ticketId, [
            'group_id' => $groupId,
            'group_code' => $group['group_code'],
            'ticket_number' => (int) $ticket['ticket_number'],
            'member_id' => (int) $ticket['member_id'],
            'member_name' => $member['name'] ?? null,
            'reason' => trim($reason) !== '' ? trim($reason) : 'Removed unutilized ticket allocation',
        ]);
    }
}
