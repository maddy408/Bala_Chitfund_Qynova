<?php

namespace App\Services;

use App\Config\License as LicenseConfig;
use App\Helpers\Audit;
use App\Helpers\Uuid;
use App\Repositories\AppSettingsRepository;
use App\Repositories\LicenseRepository;
use InvalidArgumentException;

class LicenseService
{
    private const DEVICE_ID_SETTING = 'device_registration_id';
    private const DEVICE_NAME_SETTING = 'device_name';

    public function __construct(
        private LicenseRepository $licenses = new LicenseRepository(),
        private AppSettingsRepository $settings = new AppSettingsRepository(),
    ) {
    }

    /**
     * The device registration ID is generated once, on first run, and persisted
     * locally — it is NOT a hardware fingerprint. This is a deliberate, documented
     * trade-off (see README): it identifies "this installation", not "this specific
     * physical machine" in a tamper-proof way, which no purely offline scheme can
     * guarantee. It exists before any license is imported, since the customer must
     * see it in order to request activation in the first place.
     */
    public function getOrCreateDeviceId(): string
    {
        $existing = $this->settings->get(self::DEVICE_ID_SETTING);
        if ($existing) {
            return $existing;
        }

        $deviceId = Uuid::v4();
        $this->settings->set(self::DEVICE_ID_SETTING, $deviceId);
        return $deviceId;
    }

    public function setDeviceName(string $name): void
    {
        $this->settings->set(self::DEVICE_NAME_SETTING, $name);
    }

    public function getDeviceName(): string
    {
        return $this->settings->get(self::DEVICE_NAME_SETTING, 'This device') ?? 'This device';
    }

    /** Full status for the License & Device Management screen. */
    public function status(): array
    {
        $deviceId = $this->getOrCreateDeviceId();
        $license = $this->licenses->current();

        if (!$license) {
            return [
                'activated' => false,
                'device_id' => $deviceId,
                'device_name' => $this->getDeviceName(),
                'license' => null,
                'devices' => [],
            ];
        }

        $devices = $this->licenses->devicesForLicense((int) $license['id']);
        $check = $this->evaluate($license, $devices, $deviceId);

        return [
            'activated' => $check['valid'],
            'status_reason' => $check['reason'],
            'device_id' => $deviceId,
            'device_name' => $this->getDeviceName(),
            'license' => [
                'customer_name' => $license['customer_name'],
                'license_key_masked' => $this->maskKey($license['license_key_identifier']),
                'license_type' => $license['license_type'],
                'device_limit' => (int) $license['device_limit'],
                'expiry_date' => $license['expiry_date'],
                'status' => $license['status'],
                'activated_at' => $license['activated_at'],
                'last_validated_at' => $license['last_validated_at'],
            ],
            'devices' => array_map(fn ($d) => [
                'device_id' => $d['device_registration_id'],
                'device_name' => $d['device_name'],
                'status' => $d['activation_status'],
                'activation_date' => $d['activation_date'],
                'is_this_device' => (bool) $d['is_this_device'],
            ], $devices),
            'remaining_slots' => max(0, (int) $license['device_limit'] - count(array_filter($devices, fn ($d) => $d['activation_status'] === 'authorized'))),
        ];
    }

    /**
     * Called on every protected request (cheap local checks only — no network).
     * Re-verifies the signature every time rather than trusting a cached flag,
     * since the check is sub-millisecond and this is the one thing standing
     * between "offline" and "unlicensed".
     */
    public function validateForGate(): array
    {
        $license = $this->licenses->current();
        if (!$license) {
            return ['valid' => false, 'reason' => 'not_activated'];
        }

        $deviceId = $this->getOrCreateDeviceId();
        $devices = $this->licenses->devicesForLicense((int) $license['id']);
        $result = $this->evaluate($license, $devices, $deviceId);

        if ($result['valid']) {
            $this->licenses->touchLastValidated((int) $license['id']);
        }

        return $result;
    }

    private function evaluate(array $license, array $devices, string $thisDeviceId): array
    {
        if (!$this->verifySignatureOfStoredPayload($license)) {
            return ['valid' => false, 'reason' => 'invalid_signature'];
        }

        if ($license['status'] !== 'active') {
            return ['valid' => false, 'reason' => 'revoked'];
        }

        if ($license['license_type'] === 'expiry' && $license['expiry_date'] !== null) {
            if (strtotime($license['expiry_date']) < strtotime('today')) {
                return ['valid' => false, 'reason' => 'expired'];
            }
        }

        $thisDeviceAuthorized = false;
        foreach ($devices as $d) {
            if ($d['device_registration_id'] === $thisDeviceId && $d['activation_status'] === 'authorized') {
                $thisDeviceAuthorized = true;
                break;
            }
        }
        if (!$thisDeviceAuthorized) {
            return ['valid' => false, 'reason' => 'device_not_authorized'];
        }

        return ['valid' => true, 'reason' => null];
    }

    private function verifySignatureOfStoredPayload(array $license): bool
    {
        // The ORIGINAL signed file (payload_b64 + signature) is kept verbatim in
        // raw_payload_json so this can re-verify against the exact bytes that were
        // signed — never against a re-serialized copy (see the generator's README
        // for why that distinction matters).
        $file = json_decode($license['raw_payload_json'], true);
        if (!isset($file['payload_b64'], $file['signature'])) {
            return false;
        }

        $publicKey = hex2bin(LicenseConfig::PUBLIC_KEY_HEX);
        $payloadBytes = base64_decode($file['payload_b64']);
        $signature = base64_decode($file['signature']);

        if ($signature === false || strlen($signature) !== SODIUM_CRYPTO_SIGN_BYTES) {
            return false;
        }

        return sodium_crypto_sign_verify_detached($signature, $payloadBytes, $publicKey);
    }

    /**
     * Verifies a freshly uploaded .qlf file and, if valid, activates it for
     * this installation.
     */
    public function importLicenseFile(string $fileContents): array
    {
        $file = json_decode($fileContents, true);
        if (!is_array($file) || !isset($file['payload_b64'], $file['signature'])) {
            throw new InvalidArgumentException('This does not look like a valid Qynova license file.');
        }

        $publicKey = hex2bin(LicenseConfig::PUBLIC_KEY_HEX);
        $payloadBytes = base64_decode($file['payload_b64'], true);
        $signature = base64_decode($file['signature'], true);

        if ($payloadBytes === false || $signature === false || strlen($signature) !== SODIUM_CRYPTO_SIGN_BYTES) {
            throw new InvalidArgumentException('License file is corrupted or has been modified.');
        }

        if (!sodium_crypto_sign_verify_detached($signature, $payloadBytes, $publicKey)) {
            throw new InvalidArgumentException('License file signature is invalid. It may have been tampered with, or was not issued by Qynova.');
        }

        $payload = json_decode($payloadBytes, true);
        if (!is_array($payload)) {
            throw new InvalidArgumentException('License file payload is malformed.');
        }

        if (($payload['format_version'] ?? null) !== LicenseConfig::FORMAT_VERSION) {
            throw new InvalidArgumentException('This license file was issued for an incompatible app version.');
        }

        if (($payload['status'] ?? null) !== 'active') {
            throw new InvalidArgumentException('This license has been marked ' . ($payload['status'] ?? 'inactive') . ' and cannot be activated.');
        }

        if ($payload['license_type'] === 'expiry' && !empty($payload['expiry_date'])) {
            if (strtotime($payload['expiry_date']) < strtotime('today')) {
                throw new InvalidArgumentException('This license expired on ' . $payload['expiry_date'] . '.');
            }
        }

        $deviceId = $this->getOrCreateDeviceId();
        $authorizedIds = array_column($payload['authorized_devices'] ?? [], 'device_id');

        if (!in_array($deviceId, $authorizedIds, true)) {
            throw new InvalidArgumentException(
                "This device (ID: $deviceId) is not authorized on this license. " .
                'Send this device ID to Qynova to have it added, then import the reissued file.'
            );
        }

        if (count($authorizedIds) > (int) $payload['max_devices']) {
            // Defense in depth — the generator itself enforces this, but the
            // app never trusts a file's internal consistency blindly.
            throw new InvalidArgumentException('License file is internally inconsistent (more authorized devices than its stated limit).');
        }

        $result = $this->licenses->replaceWithImportedLicense($payload, $fileContents, $deviceId);
        Audit::log(null, 'license_import', 'license', (int) $payload['license_id'], ['customer' => $payload['customer_name']]);

        return $result;
    }

    private function maskKey(string $key): string
    {
        // QYNOVA-AB12-CD34-EF56 -> QYNOVA-****-****-EF56
        $parts = explode('-', $key);
        $count = count($parts);
        for ($i = 1; $i < $count - 1; $i++) {
            $parts[$i] = str_repeat('*', strlen($parts[$i]));
        }
        return implode('-', $parts);
    }
}
