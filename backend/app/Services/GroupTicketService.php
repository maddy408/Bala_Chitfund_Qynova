<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use App\Repositories\GroupTicketRepository;
use App\Repositories\InstallmentRepository;
use App\Repositories\MemberRepository;
use App\Repositories\TicketTransferRepository;
use InvalidArgumentException;

class GroupTicketService
{
    public function __construct(
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
        private ChitGroupRepository $groups = new ChitGroupRepository(),
        private MemberRepository $members = new MemberRepository(),
        private TicketTransferRepository $transfers = new TicketTransferRepository(),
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

    public function transferHistory(int $groupId, ?int $ticketId = null): array
    {
        return $this->transfers->forGroup($groupId, $ticketId);
    }

    public function replacePreview(int $groupId, int $ticketId, string $effectiveDate): array
    {
        $ticket = $this->tickets->find($ticketId);
        if (!$ticket || (int) $ticket['group_id'] !== $groupId) {
            throw new InvalidArgumentException('Ticket not found in this chit group');
        }

        $dt = \DateTimeImmutable::createFromFormat('Y-m-d', $effectiveDate);
        if (!$dt || $dt->format('Y-m-d') !== $effectiveDate) {
            throw new InvalidArgumentException('Effective date must be a valid date (YYYY-MM-DD)');
        }

        $pdo = Database::connection();
        $instRows = $this->installments->forTicket($ticketId);
        $oldMemberId = (int) $ticket['member_id'];

        $paidTotal = 0.0;
        $pastUnpaidTotal = 0.0;
        $futureUnpaidTotal = 0.0;
        $pastUnpaidCount = 0;
        $futureEligibleCount = 0;

        foreach ($instRows as $row) {
            $ownerId = (int) ($row['member_id'] ?? $oldMemberId);
            if ($ownerId !== $oldMemberId) {
                continue;
            }
            $due = round((float) $row['due_amount'], 2);
            $paid = round((float) $row['paid_amount'], 2);
            $rem = max(0.0, round($due - $paid, 2));
            $paidTotal = round($paidTotal + $paid, 2);

            if ($rem > 0.009) {
                if ((string) $row['due_date'] < $effectiveDate) {
                    $pastUnpaidTotal = round($pastUnpaidTotal + $rem, 2);
                    $pastUnpaidCount++;
                } else {
                    $futureUnpaidTotal = round($futureUnpaidTotal + $rem, 2);
                    $futureEligibleCount++;
                }
            }
        }

        $prizeStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM payments WHERE group_ticket_id = :tid AND payment_type = 'prize' AND status != 'cancelled'"
        );
        $prizeStmt->execute(['tid' => $ticketId]);
        $hasPrizeSettlement = (int) $prizeStmt->fetchColumn() > 0;
        $isWinnerTicket = ($ticket['status'] ?? '') === 'won' || !empty($ticket['won_auction_id']);

        return [
            'ticket' => $ticket,
            'effective_date' => $effectiveDate,
            'paid_amount_at_transfer' => $paidTotal,
            'past_unpaid_balance' => $pastUnpaidTotal,
            'past_unpaid_count' => $pastUnpaidCount,
            'future_unpaid_balance' => $futureUnpaidTotal,
            'future_eligible_count' => $futureEligibleCount,
            'is_winner_ticket' => $isWinnerTicket,
            'has_prize_settlement' => $hasPrizeSettlement,
        ];
    }

    public function replaceMember(int $groupId, int $ticketId, array $payload, ?int $userId, string $userRole = 'staff'): array
    {
        $clientUuid = !empty($payload['client_uuid']) ? trim((string) $payload['client_uuid']) : null;
        if ($clientUuid) {
            $existing = $this->transfers->findByClientUuid($clientUuid);
            if ($existing) {
                return $this->tickets->find((int) $existing['group_ticket_id']);
            }
        }

        $group = $this->groups->find($groupId);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException('Members can only be replaced in an active chit group');
        }

        $newMemberId = (int) ($payload['member_id'] ?? 0);
        if ($newMemberId <= 0) {
            throw new InvalidArgumentException('Replacement member is required');
        }

        $effectiveDate = trim((string) ($payload['effective_date'] ?? date('Y-m-d')));
        $dt = \DateTimeImmutable::createFromFormat('Y-m-d', $effectiveDate);
        if (!$dt || $dt->format('Y-m-d') !== $effectiveDate) {
            throw new InvalidArgumentException('Effective date must be a valid date (YYYY-MM-DD)');
        }

        $transferOutstandingBalance = !empty($payload['transfer_outstanding_balance']);
        $approveWinnerTransfer = !empty($payload['approve_winner_transfer']);
        $reason = trim((string) ($payload['reason'] ?? ''));

        if ($transferOutstandingBalance && $userRole !== 'owner') {
            throw new InvalidArgumentException('Only the owner can approve transferring old unpaid balances to the new member.');
        }

        $newMember = $this->members->find($newMemberId);
        if (!$newMember) {
            throw new InvalidArgumentException('Replacement member not found');
        }
        if (!(int) $newMember['is_active']) {
            throw new InvalidArgumentException('Cannot assign an inactive member to a ticket');
        }

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $lock = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
            $tStmt = $pdo->prepare("SELECT * FROM group_tickets WHERE id = :id AND group_id = :gid$lock");
            $tStmt->execute(['id' => $ticketId, 'gid' => $groupId]);
            $ticket = $tStmt->fetch();
            if (!$ticket) {
                throw new InvalidArgumentException('Ticket not found in this chit group');
            }
            if (!in_array($ticket['status'], ['active', 'won'], true)) {
                throw new InvalidArgumentException('Cannot replace member on a completed ticket.');
            }

            $oldMemberId = (int) $ticket['member_id'];
            if ($newMemberId === $oldMemberId) {
                throw new InvalidArgumentException('Please select a different member to replace the current member.');
            }

            $prizeStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM payments WHERE group_ticket_id = :tid AND payment_type = 'prize' AND status != 'cancelled'"
            );
            $prizeStmt->execute(['tid' => $ticketId]);
            $hasPrizeSettlement = (int) $prizeStmt->fetchColumn() > 0;
            $isWinnerTicket = $ticket['status'] === 'won' || !empty($ticket['won_auction_id']);

            if ($isWinnerTicket || $hasPrizeSettlement) {
                if ($userRole !== 'owner' || !$approveWinnerTransfer) {
                    throw new InvalidArgumentException(
                        'Transferring a ticket with a previous auction win or prize settlement requires explicit Owner special approval.'
                    );
                }
            }

            $oldMember = $this->members->find($oldMemberId);

            // Lock and inspect installments for this ticket
            $instStmt = $pdo->prepare(
                "SELECT id, due_date, due_amount, paid_amount, member_id FROM installments WHERE group_ticket_id = :tid$lock"
            );
            $instStmt->execute(['tid' => $ticketId]);
            $instRows = $instStmt->fetchAll();

            $paidAtTransfer = 0.0;
            $outstandingPastBalance = 0.0;
            $updInstStmt = $pdo->prepare('UPDATE installments SET member_id = :member_id, updated_at = NOW() WHERE id = :id');

            foreach ($instRows as $inst) {
                $currentOwner = $inst['member_id'] !== null ? (int) $inst['member_id'] : $oldMemberId;
                // Do not reassign historical unpaid dues belonging to an even earlier member
                if ($currentOwner !== $oldMemberId) {
                    continue;
                }
                $due = round((float) $inst['due_amount'], 2);
                $paid = round((float) $inst['paid_amount'], 2);
                $rem = max(0.0, round($due - $paid, 2));
                $paidAtTransfer = round($paidAtTransfer + $paid, 2);

                if ($rem <= 0.009) {
                    // Already fully paid: pin to old member so payment & ledger history stays intact
                    $updInstStmt->execute(['member_id' => $oldMemberId, 'id' => (int) $inst['id']]);
                } elseif ((string) $inst['due_date'] < $effectiveDate) {
                    $outstandingPastBalance = round($outstandingPastBalance + $rem, 2);
                    $targetMember = $transferOutstandingBalance ? $newMemberId : $oldMemberId;
                    $updInstStmt->execute(['member_id' => $targetMember, 'id' => (int) $inst['id']]);
                } else {
                    // Eligible future installment from effective_date onwards
                    $updInstStmt->execute(['member_id' => $newMemberId, 'id' => (int) $inst['id']]);
                }
            }

            // Update group_tickets.member_id; won_auction_id, status, payments, and dividends remain untouched.
            $this->tickets->replaceMember($pdo, $ticketId, $newMemberId);

            $transferId = $this->transfers->create($pdo, [
                'group_id' => $groupId,
                'group_ticket_id' => $ticketId,
                'old_member_id' => $oldMemberId,
                'new_member_id' => $newMemberId,
                'effective_date' => $effectiveDate,
                'transfer_outstanding_balance' => $transferOutstandingBalance,
                'outstanding_balance_amount' => $outstandingPastBalance,
                'paid_amount_at_transfer' => $paidAtTransfer,
                'is_winner_ticket' => $isWinnerTicket,
                'has_prize_settlement' => $hasPrizeSettlement,
                'winner_approval_confirmed' => ($isWinnerTicket || $hasPrizeSettlement) && $approveWinnerTransfer,
                'balance_approved_by' => $transferOutstandingBalance ? $userId : null,
                'reason' => $reason !== '' ? $reason : null,
                'transferred_by' => $userId,
                'client_uuid' => $clientUuid,
            ]);

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'replace_member', 'group_ticket', $ticketId, [
            'transfer_id' => $transferId,
            'group_id' => $groupId,
            'group_code' => $group['group_code'],
            'ticket_number' => (int) $ticket['ticket_number'],
            'old_member_id' => $oldMemberId,
            'old_member_name' => $oldMember['name'] ?? null,
            'new_member_id' => $newMemberId,
            'new_member_name' => $newMember['name'],
            'effective_date' => $effectiveDate,
            'transfer_outstanding_balance' => $transferOutstandingBalance,
            'outstanding_balance_amount' => $outstandingPastBalance,
            'paid_amount_at_transfer' => $paidAtTransfer,
            'is_winner_ticket' => $isWinnerTicket,
            'has_prize_settlement' => $hasPrizeSettlement,
            'reason' => $reason !== '' ? $reason : 'Member replaced on ticket',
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
