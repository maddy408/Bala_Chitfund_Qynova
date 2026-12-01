<?php

namespace App\Core;

use App\Helpers\Validator;

abstract class Controller
{
    protected function validate(array $data, array $rules): array
    {
        $errors = [];

        foreach ($rules as $field => $ruleString) {
            $rulesList = explode('|', $ruleString);
            $hasKey = array_key_exists($field, $data);
            $value = $data[$field] ?? null;
            $hasPhoneRule = in_array('phone', $rulesList, true);
            $hasEmailRule = in_array('email', $rulesList, true);
            $isEmpty = $value === null || $value === '' || (is_string($value) && trim($value) === '');

            foreach ($rulesList as $rule) {
                $param = null;
                if (str_contains($rule, ':')) {
                    [$rule, $param] = explode(':', $rule, 2);
                }

                if ($rule === 'required' && $isEmpty) {
                    if ($hasPhoneRule) {
                        $errors[$field][] = 'Phone number is required.';
                    } elseif ($hasEmailRule) {
                        $errors[$field][] = 'Email is required.';
                    } else {
                        $errors[$field][] = "$field is required";
                    }
                    break;
                }

                if ($isEmpty) {
                    if ($hasKey && ($hasPhoneRule || $hasEmailRule)) {
                        $data[$field] = null;
                    }
                    continue;
                }

                $checkValue = ($hasPhoneRule || $hasEmailRule) && is_scalar($value) && !is_bool($value)
                    ? trim((string) $value)
                    : $value;
                $inValue = is_bool($checkValue) ? ($checkValue ? '1' : '0') : (is_scalar($checkValue) ? (string) $checkValue : '');

                match ($rule) {
                    'numeric' => is_numeric($checkValue) ?: $errors[$field][] = "$field must be numeric",
                    'integer' => filter_var($checkValue, FILTER_VALIDATE_INT) !== false ?: $errors[$field][] = "$field must be an integer",
                    'phone' => ($msg = Validator::validatePhone($checkValue, false)) === null ?: $errors[$field][] = $msg,
                    'email' => ($msg = Validator::validateEmail($checkValue, false)) === null ?: $errors[$field][] = $msg,
                    'min' => strlen((string) $checkValue) >= (int) $param ?: $errors[$field][] = "$field must be at least $param characters",
                    'max' => strlen((string) $checkValue) <= (int) $param ?: $errors[$field][] = "$field must not exceed $param characters",
                    'in' => (is_scalar($checkValue) && in_array($inValue, explode(',', (string) $param), true)) ?: $errors[$field][] = "$field must be one of: $param",
                    'date' => self::isValidDate((string) $checkValue) ?: $errors[$field][] = "$field must be a valid date (YYYY-MM-DD)",
                    default => null,
                };
            }

            if (empty($errors[$field]) && !$isEmpty && $hasKey) {
                if ($hasPhoneRule) {
                    $data[$field] = Validator::normalizePhone($value);
                } elseif ($hasEmailRule) {
                    $data[$field] = Validator::normalizeEmail($value);
                }
            }
        }

        if (!empty($errors)) {
            Response::error('Validation failed', 422, $errors);
        }

        return $data;
    }

    private static function isValidDate(string $value): bool
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m)) {
            return false;
        }
        return checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
    }
}
