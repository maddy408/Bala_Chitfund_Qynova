<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use InvalidArgumentException;

class ChitGroupService
{
    public function __construct(private ChitGroupRepository $groups = new ChitGroupRepository())
    {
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

        $data['group_code'] = $this->groups->nextGroupCode();
        $id = $this->groups->create($data, $userId);
        Audit::log($userId, 'create', 'chit_group', $id, ['group_code' => $data['group_code']]);

        return $this->groups->find($id);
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
                if (isset($data[$field]) && (string) $data[$field] !== (string) $group[$field]) {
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
