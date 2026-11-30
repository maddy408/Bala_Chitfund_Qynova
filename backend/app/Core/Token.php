<?php

namespace App\Core;

use App\Config\Env;

/**
 * Stateless signed auth token (HMAC-SHA256). Avoids a server-side sessions
 * table; revocation on logout is client-side (short TTL limits exposure).
 */
class Token
{
    public static function issue(array $claims): string
    {
        $ttlHours = (int) Env::get('TOKEN_TTL_HOURS', 12);
        $payload = array_merge($claims, [
            'iat' => time(),
            'exp' => time() + ($ttlHours * 3600),
        ]);

        $payloadEncoded = self::base64UrlEncode(json_encode($payload));
        $signature = self::sign($payloadEncoded);

        return $payloadEncoded . '.' . $signature;
    }

    public static function verify(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2) {
            return null;
        }

        [$payloadEncoded, $signature] = $parts;

        if (!hash_equals(self::sign($payloadEncoded), $signature)) {
            return null;
        }

        $payload = json_decode(self::base64UrlDecode($payloadEncoded), true);
        if (!is_array($payload) || !isset($payload['exp']) || $payload['exp'] < time()) {
            return null;
        }

        return $payload;
    }

    private static function sign(string $payloadEncoded): string
    {
        $secret = Env::get('APP_KEY', '');
        return self::base64UrlEncode(hash_hmac('sha256', $payloadEncoded, $secret, true));
    }

    private static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private static function base64UrlDecode(string $data): string
    {
        return base64_decode(strtr($data, '-_', '+/'));
    }
}
