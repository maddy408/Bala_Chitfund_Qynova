<?php

namespace App\Middleware;

use App\Core\Request;
use App\Core\Response;
use App\Core\Token;
use App\Repositories\UserRepository;

class AuthMiddleware
{
    public function handle(Request $request): void
    {
        $token = $request->bearerToken();

        if (!$token) {
            Response::error('Authentication required', 401);
        }

        $payload = Token::verify($token);

        if (!$payload || empty($payload['user_id'])) {
            Response::error('Invalid or expired session', 401);
        }

        $user = (new UserRepository())->findById((int) $payload['user_id']);
        if (!$user || !(int) $user['is_active']) {
            Response::error('Invalid or expired session', 401);
        }

        $payload['role'] = $user['role'];
        $payload['name'] = $user['name'];
        $request->user = $payload;
    }
}
