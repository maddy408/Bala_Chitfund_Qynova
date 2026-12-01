<?php

namespace App\Services;

use App\Helpers\Audit;
use App\Repositories\ChitGroupRepository;
use InvalidArgumentException;

class ChitGroupService
{
    public function __construct(private ChitGroupRepository $groups = new ChitGroupRepository())
    {
    }

    public function list(): array
    {
        return $this->groups->all();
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
        if (!$this->groups->find($id)) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if (isset($data['auction_day_of_month']) && $data['auction_day_of_month'] !== '' && $data['auction_day_of_month'] !== null) {
            $day = (int) $data['auction_day_of_month'];
            if ($day < 1 || $day > 31) {
                throw new InvalidArgumentException('Auction day of month must be between 1 and 31');
            }
        }
        $this->groups->update($id, $data);
        Audit::log($userId, 'update', 'chit_group', $id);
        return $this->groups->find($id);
    }
}
