<?php

namespace App\Middleware;

use App\Config\Env;
use App\Core\Request;

class CorsMiddleware
{
    public static function apply(): void
    {
        $origin = Env::get('CORS_ALLOWED_ORIGIN', '*');
        header("Access-Control-Allow-Origin: $origin");
        header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, Authorization');
        header('Access-Control-Allow-Credentials: true');

        if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
            http_response_code(204);
            exit;
        }
    }

    public function handle(Request $request): void
    {
        // CORS headers are applied globally before routing; nothing per-route needed.
    }
}
