<?php

namespace App\Core;

abstract class Controller
{
    protected function validate(array $data, array $rules): array
    {
        $errors = [];

        foreach ($rules as $field => $ruleString) {
            $rulesList = explode('|', $ruleString);
            $value = $data[$field] ?? null;

            foreach ($rulesList as $rule) {
                $param = null;
                if (str_contains($rule, ':')) {
                    [$rule, $param] = explode(':', $rule, 2);
                }

                if ($rule === 'required' && ($value === null || $value === '')) {
                    $errors[$field][] = "$field is required";
                    break;
                }

                if ($value === null || $value === '') {
                    continue;
                }

                match ($rule) {
                    'numeric' => is_numeric($value) ?: $errors[$field][] = "$field must be numeric",
                    'integer' => filter_var($value, FILTER_VALIDATE_INT) !== false ?: $errors[$field][] = "$field must be an integer",
                    'email' => filter_var($value, FILTER_VALIDATE_EMAIL) !== false ?: $errors[$field][] = "$field must be a valid email",
                    'min' => strlen((string) $value) >= (int) $param ?: $errors[$field][] = "$field must be at least $param characters",
                    'max' => strlen((string) $value) <= (int) $param ?: $errors[$field][] = "$field must not exceed $param characters",
                    'in' => in_array($value, explode(',', (string) $param), true) ?: $errors[$field][] = "$field must be one of: $param",
                    'date' => strtotime((string) $value) !== false ?: $errors[$field][] = "$field must be a valid date",
                    default => null,
                };
            }
        }

        if (!empty($errors)) {
            Response::error('Validation failed', 422, $errors);
        }

        return $data;
    }
}
