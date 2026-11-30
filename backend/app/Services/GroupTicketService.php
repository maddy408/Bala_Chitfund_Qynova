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

    public function list(int $groupId): array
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

        if (!$this->members->find((int) $data['member_id'])) {
            throw new InvalidArgumentException('Member not found');
        }

        $ticketNumber = isset($data['ticket_number']) && $data['ticket_number'] !== ''
            ? (int) $data['ticket_number']
            : $this->tickets->countForGroup($groupId) + 1;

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

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'allocate', 'group_ticket', $ticketId, ['group_id' => $groupId, 'ticket_number' => $ticketNumber]);

        return $this->tickets->find($ticketId);
    }
}
