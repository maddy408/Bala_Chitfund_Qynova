<?php

namespace App\Services;

use App\Helpers\Audit;
use App\Repositories\MemberRepository;
use InvalidArgumentException;

class MemberService
{
    public function __construct(private MemberRepository $members = new MemberRepository())
    {
    }

    public function list(string $search, int $page, int $perPage): array
    {
        return $this->members->paginate($search, $page, $perPage);
    }

    public function find(int $id): ?array
    {
        return $this->members->find($id);
    }

    public function ledger(int $id): ?array
    {
        if (!$this->members->find($id)) {
            return null;
        }
        return $this->members->ledger($id);
    }

    public function create(array $data, ?int $userId): array
    {
        // Offline-safe idempotency: if this client_uuid was already synced, return the existing record.
        if (!empty($data['client_uuid'])) {
            $existing = $this->members->findByClientUuid($data['client_uuid']);
            if ($existing) {
                return $existing;
            }
        }

        $data['member_code'] = $this->members->nextMemberCode();
        $id = $this->members->create($data, $userId);
        Audit::log($userId, 'create', 'member', $id, ['member_code' => $data['member_code']]);

        return $this->members->find($id);
    }

    public function update(int $id, array $data, ?int $userId): array
    {
        $existing = $this->members->find($id);
        if (!$existing) {
            throw new InvalidArgumentException('Member not found');
        }

        $this->members->update($id, $data);
        Audit::log($userId, 'update', 'member', $id);

        return $this->members->find($id);
    }

    public function deactivate(int $id, ?int $userId): void
    {
        if (!$this->members->find($id)) {
            throw new InvalidArgumentException('Member not found');
        }
        $this->members->deactivate($id);
        Audit::log($userId, 'deactivate', 'member', $id);
    }
}
