<?php

namespace App\Repositories;

use App\Config\Database;
use App\Helpers\Paginator;

class UserRepository
{
    public function findByUsername(string $username): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT * FROM users WHERE username = :username LIMIT 1'
        );
        $stmt->execute(['username' => $username]);
        $user = $stmt->fetch();
        return $user ?: null;
    }

    public function findByEmail(string $email): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT * FROM users WHERE email = :email LIMIT 1'
        );
        $stmt->execute(['email' => $email]);
        $user = $stmt->fetch();
        return $user ?: null;
    }

    public function findById(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
        $stmt->execute(['id' => $id]);
        $user = $stmt->fetch();
        return $user ?: null;
    }

    public function findPublicById(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT id, name, username, email, phone, role, is_active, last_login_at, created_at, updated_at
             FROM users WHERE id = :id LIMIT 1'
        );
        $stmt->execute(['id' => $id]);
        $user = $stmt->fetch();
        return $user ?: null;
    }

    public function touchLastLogin(int $id): void
    {
        $stmt = Database::connection()->prepare(
            'UPDATE users SET last_login_at = NOW() WHERE id = :id'
        );
        $stmt->execute(['id' => $id]);
    }

    public function paginate(
        array $filters,
        int $page,
        int $limit,
        string $sortExpr = 'name',
        string $sortDir = 'ASC'
    ): array {
        $pdo = Database::connection();
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];

        if (!empty($filters['role']) && $filters['role'] !== 'all') {
            $where[] = 'role = :role';
            $params['role'] = $filters['role'];
        }
        if (isset($filters['is_active']) && $filters['is_active'] !== '') {
            $where[] = 'is_active = :is_active';
            $params['is_active'] = (int) $filters['is_active'];
        }

        $search = trim((string) ($filters['search'] ?? ''));
        if ($search !== '') {
            $like = "%$search%";
            $where[] = '(name LIKE :s1 OR username LIKE :s2 OR email LIKE :s3 OR phone LIKE :s4)';
            $params['s1'] = $like;
            $params['s2'] = $like;
            $params['s3'] = $like;
            $params['s4'] = $like;
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM users $whereSql");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        if ($total === 0) {
            return ['data' => [], 'total' => 0];
        }

        $sql = "SELECT id, name, username, email, phone, role, is_active, last_login_at, created_at
                FROM users
                $whereSql
                ORDER BY $sortExpr $sortDir, id ASC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        Paginator::bindAndExecute($stmt, $params, $limit, $offset);

        return ['data' => $this->attachFlags($stmt->fetchAll()), 'total' => $total];
    }

    public function all(): array
    {
        $rows = Database::connection()
            ->query('SELECT id, name, username, email, phone, role, is_active, last_login_at, created_at FROM users ORDER BY name')
            ->fetchAll();
        return $this->attachFlags($rows);
    }

    public function create(array $data): int
    {
        $stmt = Database::connection()->prepare(
            'INSERT INTO users (name, username, email, phone, password_hash, role, is_active, created_at, updated_at)
             VALUES (:name, :username, :email, :phone, :password_hash, :role, 1, NOW(), NOW())'
        );
        $stmt->execute([
            'name' => $data['name'],
            'username' => $data['username'],
            'email' => $data['email'] ?? null,
            'phone' => $data['phone'] ?? null,
            'password_hash' => password_hash($data['password'], PASSWORD_DEFAULT),
            'role' => $data['role'],
        ]);
        return (int) Database::connection()->lastInsertId();
    }

    public function update(int $id, array $data): void
    {
        $fields = [];
        $params = ['id' => $id];

        foreach (['name', 'email', 'phone', 'role', 'is_active'] as $field) {
            if (array_key_exists($field, $data)) {
                $fields[] = "$field = :$field";
                $params[$field] = $data[$field];
            }
        }

        if (!empty($data['password'])) {
            $fields[] = 'password_hash = :password_hash';
            $params['password_hash'] = password_hash($data['password'], PASSWORD_DEFAULT);
        }

        if (empty($fields)) {
            return;
        }

        $fields[] = 'updated_at = NOW()';
        $sql = 'UPDATE users SET ' . implode(', ', $fields) . ' WHERE id = :id';
        Database::connection()->prepare($sql)->execute($params);
    }

    public function activeOwnerCount(): int
    {
        return (int) Database::connection()
            ->query("SELECT COUNT(*) FROM users WHERE role = 'owner' AND is_active = 1")
            ->fetchColumn();
    }

    public function hasActivity(int $userId): bool
    {
        $pdo = Database::connection();
        $checks = [
            'SELECT 1 FROM members WHERE created_by = :u LIMIT 1',
            'SELECT 1 FROM chit_groups WHERE created_by = :u LIMIT 1',
            'SELECT 1 FROM group_tickets WHERE created_by = :u LIMIT 1',
            'SELECT 1 FROM auctions WHERE created_by = :u OR finalized_by = :u2 OR prize_approved_by = :u3 LIMIT 1',
            'SELECT 1 FROM auction_bids WHERE created_by = :u LIMIT 1',
            'SELECT 1 FROM payments WHERE created_by = :u OR verified_by = :u2 LIMIT 1',
            'SELECT 1 FROM message_logs WHERE created_by = :u LIMIT 1',
            'SELECT 1 FROM audit_logs WHERE user_id = :u LIMIT 1',
        ];
        foreach ($checks as $sql) {
            $stmt = $pdo->prepare($sql);
            $params = ['u' => $userId];
            if (str_contains($sql, ':u2')) {
                $params['u2'] = $userId;
            }
            if (str_contains($sql, ':u3')) {
                $params['u3'] = $userId;
            }
            $stmt->execute($params);
            if ($stmt->fetchColumn() !== false) {
                return true;
            }
        }
        return false;
    }

    public function delete(int $id): void
    {
        Database::connection()
            ->prepare('DELETE FROM users WHERE id = :id')
            ->execute(['id' => $id]);
    }

    private function attachFlags(array $rows): array
    {
        if (empty($rows)) {
            return $rows;
        }
        $activeOwners = $this->activeOwnerCount();
        foreach ($rows as &$row) {
            $id = (int) $row['id'];
            $isActive = (bool) (int) ($row['is_active'] ?? 1);
            $isOwner = ($row['role'] ?? '') === 'owner';
            $isLastActiveOwner = $isOwner && $isActive && $activeOwners <= 1;
            $hasActivity = $this->hasActivity($id);

            $row['has_activity'] = $hasActivity;
            $row['is_last_active_owner'] = $isLastActiveOwner;
            $row['can_delete'] = !$hasActivity && !$isLastActiveOwner;
        }
        return $rows;
    }
}
