<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;
use PDO;

class BankAccountRepository
{
    public function find(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT ba.*,
                    (SELECT COUNT(*) FROM payments p WHERE p.bank_account_id = ba.id) AS linked_transaction_count
             FROM bank_accounts ba
             WHERE ba.id = :id
             LIMIT 1'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function findActive(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT * FROM bank_accounts WHERE id = :id AND is_active = 1 LIMIT 1'
        );
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return $row ?: null;
    }

    public function options(bool $includeInactive = false): array
    {
        $where = $includeInactive ? '' : 'WHERE is_active = 1';
        $sql = "SELECT id, account_holder_name, bank_name, account_number, ifsc_code, branch, account_type, upi_id, is_default, is_active
                FROM bank_accounts
                $where
                ORDER BY is_active DESC, is_default DESC, bank_name ASC, id ASC";
        return Database::connection()->query($sql)->fetchAll();
    }

    public function paginate(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'bank_name',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];

        if (isset($filters['is_active']) && $filters['is_active'] !== '') {
            $where[] = 'ba.is_active = :is_active';
            $params['is_active'] = (int) $filters['is_active'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(ba.account_holder_name LIKE :s1 OR ba.bank_name LIKE :s2 OR ba.account_number LIKE :s3 OR ba.ifsc_code LIKE :s4 OR ba.branch LIKE :s5 OR ba.upi_id LIKE :s6)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
            $params['s5'] = $like;
            $params['s6'] = $like;
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM bank_accounts ba $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT ba.*,
                       (SELECT COUNT(*) FROM payments p WHERE p.bank_account_id = ba.id) AS linked_transaction_count
                FROM bank_accounts ba
                $whereSql
                ORDER BY ba.is_default DESC, $sortExpr $sortDir, ba.id DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $stmt->fetchAll(), 'total' => $total];
    }

    public function create(array $data, ?int $createdBy): array
    {
        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $isActive = isset($data['is_active']) ? (int) (bool) $data['is_active'] : 1;
            $isDefault = $isActive && !empty($data['is_default']) ? 1 : 0;

            if ($isDefault) {
                $pdo->exec('UPDATE bank_accounts SET is_default = 0 WHERE is_default = 1');
            }

            $stmt = $pdo->prepare(
                'INSERT INTO bank_accounts (
                    account_holder_name, bank_name, account_number, ifsc_code, branch,
                    account_type, upi_id, is_default, is_active, created_by, created_at, updated_at
                 ) VALUES (
                    :account_holder_name, :bank_name, :account_number, :ifsc_code, :branch,
                    :account_type, :upi_id, :is_default, :is_active, :created_by, NOW(), NOW()
                 )'
            );
            $stmt->execute([
                'account_holder_name' => $data['account_holder_name'],
                'bank_name' => $data['bank_name'],
                'account_number' => $data['account_number'],
                'ifsc_code' => $data['ifsc_code'],
                'branch' => $data['branch'],
                'account_type' => $data['account_type'],
                'upi_id' => $data['upi_id'] ?? null,
                'is_default' => $isDefault,
                'is_active' => $isActive,
                'created_by' => $createdBy,
            ]);
            $id = (int) $pdo->lastInsertId();
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        return $this->find($id);
    }

    public function update(int $id, array $data): ?array
    {
        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $isActive = isset($data['is_active']) ? (int) (bool) $data['is_active'] : 1;
            $isDefault = $isActive && !empty($data['is_default']) ? 1 : 0;

            if ($isDefault) {
                $stmtReset = $pdo->prepare('UPDATE bank_accounts SET is_default = 0 WHERE id != :id AND is_default = 1');
                $stmtReset->execute(['id' => $id]);
            }

            $stmt = $pdo->prepare(
                'UPDATE bank_accounts
                 SET account_holder_name = :account_holder_name,
                     bank_name = :bank_name,
                     account_number = :account_number,
                     ifsc_code = :ifsc_code,
                     branch = :branch,
                     account_type = :account_type,
                     upi_id = :upi_id,
                     is_default = :is_default,
                     is_active = :is_active,
                     updated_at = NOW()
                 WHERE id = :id'
            );
            $stmt->execute([
                'account_holder_name' => $data['account_holder_name'],
                'bank_name' => $data['bank_name'],
                'account_number' => $data['account_number'],
                'ifsc_code' => $data['ifsc_code'],
                'branch' => $data['branch'],
                'account_type' => $data['account_type'],
                'upi_id' => $data['upi_id'] ?? null,
                'is_default' => $isDefault,
                'is_active' => $isActive,
                'id' => $id,
            ]);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        return $this->find($id);
    }

    public function setActive(int $id, bool $active): ?array
    {
        $pdo = Database::connection();
        $stmt = $pdo->prepare(
            $active
                ? 'UPDATE bank_accounts SET is_active = 1, updated_at = NOW() WHERE id = :id'
                : 'UPDATE bank_accounts SET is_active = 0, is_default = 0, updated_at = NOW() WHERE id = :id'
        );
        $stmt->execute(['id' => $id]);
        return $this->find($id);
    }
}
