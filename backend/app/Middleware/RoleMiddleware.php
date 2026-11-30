<?php

namespace App\Middleware;

use App\Core\Request;
use App\Core\Response;

class RoleMiddleware
{
    public function __construct(private array $allowedRoles)
    {
    }

    public function handle(Request $request): void
    {
        $role = $request->user['role'] ?? null;

        if (!$role || !in_array($role, $this->allowedRoles, true)) {
            Response::error('You do not have permission to perform this action', 403);
        }
    }
}
