<?php

namespace App\Middleware;

use App\Config\Env;
use App\Core\Request;

class CorsMiddleware
{
    public static function apply(): void
    {
        $configured = Env::get('CORS_ALLOWED_ORIGIN', '*');
        if ($configured === '*') {
            header('Access-Control-Allow-Origin: *');
        } else {
            $allowed = array_values(array_filter(array_map('trim', explode(',', $configured))));
            $requestOrigin = $_SERVER['HTTP_ORIGIN'] ?? '';
            $origin = ($requestOrigin !== '' && in_array($requestOrigin, $allowed, true))
                ? $requestOrigin
                : ($allowed[0] ?? '*');
            header("Access-Control-Allow-Origin: $origin");
            header('Vary: Origin');
        }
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
