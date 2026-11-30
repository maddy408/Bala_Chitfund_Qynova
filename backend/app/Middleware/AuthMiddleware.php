<?php

namespace App\Middleware;

use App\Core\Request;
use App\Core\Response;
use App\Core\Token;

class AuthMiddleware
{
    public function handle(Request $request): void
    {
        $token = $request->bearerToken();

        if (!$token) {
            Response::error('Authentication required', 401);
        }

        $payload = Token::verify($token);

        if (!$payload) {
            Response::error('Invalid or expired session', 401);
        }

        $request->user = $payload;
    }
}
