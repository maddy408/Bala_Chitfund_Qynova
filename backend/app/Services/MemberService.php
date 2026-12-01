<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\MemberRepository;
use InvalidArgumentException;
use PDOException;
use Throwable;

class MemberService
{
    public function __construct(private MemberRepository $members = new MemberRepository())
    {
    }

    public function list(
        string $search,
        int $page,
        int $limit,
        string $sortExpr = 'm.name',
        string $sortDir = 'ASC',
        ?int $isActive = 1,
        ?int $cursor = null
    ): array {
        return $this->members->paginate($search, $page, $limit, $sortExpr, $sortDir, $isActive, $cursor);
    }

    public function options(string $search = ''): array
    {
        return $this->members->options($search);
    }

    public function find(int $id): ?array
    {
        return $this->members->find($id);
    }

    public function findByPhone(string $phone): ?array
    {
        return $this->members->findByPhone($phone);
    }

    public function findByIdProof(string $type, string $number): ?array
    {
        return $this->members->findByIdProof($type, $number);
    }

    public function ledger(
        int $id,
        array $filters = [],
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'p.payment_date',
        string $sortDir = 'DESC'
    ): ?array {
        if (!$this->members->find($id)) {
            return null;
        }
        return [
            'tickets' => $this->members->ledgerTickets($id),
            'payments_page' => $this->members->ledgerPaymentsPaginate($id, $filters, $page, $limit, $sortExpr, $sortDir),
        ];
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

        $duplicate = $this->members->findByPhone(trim((string) ($data['phone'] ?? '')));
        if ($duplicate) {
            throw new InvalidArgumentException("A member with phone {$duplicate['phone']} already exists ({$duplicate['name']}, {$duplicate['member_code']}).");
        }

        $idProofType = trim((string) ($data['id_proof_type'] ?? ''));
        $idProofNumber = trim((string) ($data['id_proof_number'] ?? ''));
        if ($idProofType !== '' && $idProofNumber !== '') {
            $dupProof = $this->members->findByIdProof($idProofType, $idProofNumber);
            if ($dupProof) {
                throw new InvalidArgumentException("A member with {$idProofType} number {$idProofNumber} already exists ({$dupProof['name']}, {$dupProof['member_code']}).");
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

        $phone = trim((string) ($data['phone'] ?? ''));
        if ($phone !== '') {
            $duplicate = $this->members->findByPhone($phone);
            if ($duplicate && (int) $duplicate['id'] !== $id) {
                throw new InvalidArgumentException("A member with phone {$duplicate['phone']} already exists ({$duplicate['name']}, {$duplicate['member_code']}).");
            }
        }

        $idProofType = trim((string) ($data['id_proof_type'] ?? ''));
        $idProofNumber = trim((string) ($data['id_proof_number'] ?? ''));
        if ($idProofType !== '' && $idProofNumber !== '') {
            $dupProof = $this->members->findByIdProof($idProofType, $idProofNumber);
            if ($dupProof && (int) $dupProof['id'] !== $id) {
                throw new InvalidArgumentException("A member with {$idProofType} number {$idProofNumber} already exists ({$dupProof['name']}, {$dupProof['member_code']}).");
            }
        }

        $this->members->update($id, $data);
        Audit::log($userId, 'update', 'member', $id);

        return $this->members->find($id);
    }

    public function delete(int $id, ?int $userId, string $reason = ''): void
    {
        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $member = $this->members->findForDelete($pdo, $id);
            if (!$member) {
                throw new InvalidArgumentException('Member not found');
            }
            if (!empty($member['has_active_participation'])) {
                throw new InvalidArgumentException(
                    $member['delete_blocked_reason']
                    ?? 'Cannot delete member because they have active chit group participation or unpaid dues.'
                );
            }
            if (!empty($member['has_dependent_records']) || !empty($member['has_financial_history']) || empty($member['can_delete'])) {
                throw new InvalidArgumentException(
                    $member['delete_blocked_reason']
                    ?? 'Cannot permanently delete member because they have chit, payment, auction, or dependent history. Deactivate the member instead.'
                );
            }

            if (!$this->members->deleteWithPdo($pdo, $id)) {
                throw new InvalidArgumentException('Member not found');
            }

            Audit::log($userId, 'delete', 'member', $id, [
                'member_code' => $member['member_code'],
                'name' => $member['name'],
                'reason' => trim($reason) !== '' ? trim($reason) : 'Removed unused member record',
            ]);

            $pdo->commit();
        } catch (InvalidArgumentException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        } catch (PDOException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ((string) $e->getCode() === '23000' || str_contains(strtolower($e->getMessage()), 'constraint')) {
                throw new InvalidArgumentException('Cannot permanently delete member because dependent records exist. Deactivate the member instead.');
            }
            throw $e;
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public function deactivate(int $id, ?int $userId, string $reason = ''): array
    {
        $member = $this->members->find($id);
        if (!$member) {
            throw new InvalidArgumentException('Member not found');
        }
        if (!(int) $member['is_active']) {
            throw new InvalidArgumentException('Member is already deactivated');
        }
        if ($member['has_active_participation']) {
            throw new InvalidArgumentException('Cannot deactivate member because they have active chit group participation or unpaid dues.');
        }

        $this->members->deactivate($id);
        Audit::log($userId, 'deactivate', 'member', $id, [
            'member_code' => $member['member_code'],
            'name' => $member['name'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Deactivated by owner',
        ]);

        return $this->members->find($id);
    }

    public function activate(int $id, ?int $userId, string $reason = ''): array
    {
        $member = $this->members->find($id);
        if (!$member) {
            throw new InvalidArgumentException('Member not found');
        }
        if ((int) $member['is_active']) {
            throw new InvalidArgumentException('Member is already active');
        }

        $this->members->activate($id);
        Audit::log($userId, 'activate', 'member', $id, [
            'member_code' => $member['member_code'],
            'name' => $member['name'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Reactivated by owner',
        ]);

        return $this->members->find($id);
    }
}
