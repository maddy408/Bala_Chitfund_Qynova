<?php

namespace App\Middleware;

use App\Core\Request;
use App\Core\Response;
use App\Services\LicenseService;

/**
 * Gates every business route behind a valid, locally-verified license.
 * Entirely offline: re-verifies the signature and checks expiry/device
 * authorization against local SQLite state only — no network call, ever.
 */
class LicenseMiddleware
{
    public function handle(Request $request): void
    {
        $result = (new LicenseService())->validateForGate();

        if (!$result['valid']) {
            $messages = [
                'not_activated' => 'This application has not been activated. Please import your license file.',
                'invalid_signature' => 'License file failed verification. Please re-import a valid license file.',
                'revoked' => 'This license has been revoked.',
                'expired' => 'This license has expired. Please contact Qynova for renewal.',
                'device_not_authorized' => 'This device is not authorized on the current license.',
            ];
            Response::error($messages[$result['reason']] ?? 'License validation failed', 403, ['reason' => $result['reason']]);
        }
    }
}
