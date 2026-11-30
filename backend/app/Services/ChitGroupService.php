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
        if ((float) $data['monthly_installment'] * (int) $data['duration_months'] > (float) $data['chit_value'] * 1.5) {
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
        $this->groups->update($id, $data);
        Audit::log($userId, 'update', 'chit_group', $id);
        return $this->groups->find($id);
    }
}
