<?php

namespace App\Services;

use App\Core\Token;
use App\Helpers\Audit;
use App\Repositories\UserRepository;

class AuthService
{
    public function __construct(private UserRepository $users = new UserRepository())
    {
    }

    public function login(string $username, string $password): ?array
    {
        $user = $this->users->findByUsername($username);

        if (!$user || !$user['is_active']) {
            return null;
        }

        if (!password_verify($password, $user['password_hash'])) {
            return null;
        }

        $this->users->touchLastLogin((int) $user['id']);
        Audit::log((int) $user['id'], 'login', 'user', (int) $user['id']);

        $token = Token::issue([
            'user_id' => (int) $user['id'],
            'role' => $user['role'],
            'name' => $user['name'],
        ]);

        return [
            'token' => $token,
            'user' => $this->publicUser($user),
        ];
    }

    public function publicUser(array $user): array
    {
        return [
            'id' => (int) $user['id'],
            'name' => $user['name'],
            'username' => $user['username'],
            'email' => $user['email'],
            'role' => $user['role'],
        ];
    }
}
