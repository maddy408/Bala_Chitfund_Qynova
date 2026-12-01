<?php

namespace App\Helpers;

class Validator
{
    public const PHONE_LENGTH = 10;

    /**
     * Trims a phone string and returns null if empty.
     */
    public static function normalizePhone(mixed $value): ?string
    {
        if ($value === null || !is_scalar($value) || is_bool($value)) {
            return null;
        }
        $trimmed = trim((string) $value);
        return $trimmed === '' ? null : $trimmed;
    }

    /**
     * Validates a phone number: digits 0-9 only, exactly 10 digits when provided.
     * Returns a user-friendly error message or null if valid.
     */
    public static function validatePhone(mixed $value, bool $required = false, string $label = 'Phone number'): ?string
    {
        if ($value === null) {
            return $required ? "$label is required." : null;
        }

        if (!is_scalar($value) || is_bool($value)) {
            return "$label must contain only digits (0-9).";
        }

        $trimmed = trim((string) $value);
        if ($trimmed === '') {
            return $required ? "$label is required." : null;
        }

        if (preg_match('/[^0-9]/', $trimmed)) {
            return "$label must contain only digits (0-9).";
        }

        if (strlen($trimmed) !== self::PHONE_LENGTH) {
            return "$label must be exactly 10 digits.";
        }

        return null;
    }

    /**
     * Trims leading/trailing spaces from an email address and returns null if empty.
     */
    public static function normalizeEmail(mixed $value): ?string
    {
        if ($value === null || !is_scalar($value) || is_bool($value)) {
            return null;
        }
        $trimmed = trim((string) $value);
        return $trimmed === '' ? null : $trimmed;
    }

    /**
     * Validates an email address format, trimming leading/trailing spaces first.
     * Returns a user-friendly error message or null if valid.
     */
    public static function validateEmail(mixed $value, bool $required = false, string $label = 'Email'): ?string
    {
        if ($value === null) {
            return $required ? "$label is required." : null;
        }

        if (!is_scalar($value) || is_bool($value)) {
            return 'Please enter a valid email address.';
        }

        $trimmed = trim((string) $value);
        if ($trimmed === '') {
            return $required ? "$label is required." : null;
        }

        if (preg_match('/\s/', $trimmed)) {
            return 'Please enter a valid email address.';
        }

        $parts = explode('@', $trimmed);
        if (count($parts) !== 2) {
            return 'Please enter a valid email address.';
        }

        [$local, $domain] = $parts;
        if ($local === '' || $domain === '' || str_starts_with($local, '.') || str_ends_with($local, '.') || str_contains($local, '..')) {
            return 'Please enter a valid email address.';
        }

        if (!preg_match('/^[a-zA-Z0-9.!#$%&\'*+\/=?^_`{|}~-]+$/', $local)) {
            return 'Please enter a valid email address.';
        }

        if (!preg_match('/^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/', $domain)) {
            return 'Please enter a valid email address.';
        }

        if (filter_var($trimmed, FILTER_VALIDATE_EMAIL) === false) {
            return 'Please enter a valid email address.';
        }

        return null;
    }
}
