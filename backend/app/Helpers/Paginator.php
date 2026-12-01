<?php

namespace App\Helpers;

use App\Core\Request;
use PDO;
use PDOStatement;

class Paginator
{
    public const DEFAULT_LIMIT = 10;
    public const MAX_LIMIT = 50;
    public const ALLOWED_LIMITS = [10, 20, 25, 50];

    /**
     * Parse and validate standard pagination, search, and whitelisted sorting parameters.
     *
     * @param array<string, string> $sortMap Map of client sort key => safe SQL column/expression
     */
    public static function fromRequest(
        Request $request,
        array $sortMap = [],
        string $defaultSortKey = '',
        string $defaultDir = 'DESC'
    ): array {
        $rawPage = $request->input('page', 1);
        $page = filter_var($rawPage, FILTER_VALIDATE_INT);
        if ($page === false || $page < 1) {
            $page = 1;
        }

        // Accept `limit` (primary) or `per_page` (backward-compatible alias).
        $rawLimit = $request->input('limit', $request->input('per_page', self::DEFAULT_LIMIT));
        $limit = self::normalizeLimit($rawLimit);

        $search = trim((string) $request->input('search', ''));
        if (strlen($search) > 120) {
            $search = substr($search, 0, 120);
        }

        $sortKey = $defaultSortKey;
        $sortExpr = $sortMap[$defaultSortKey] ?? '';
        if (!empty($sortMap)) {
            $requestedSort = trim((string) $request->input('sort_by', $defaultSortKey));
            if ($requestedSort !== '' && array_key_exists($requestedSort, $sortMap)) {
                $sortKey = $requestedSort;
                $sortExpr = $sortMap[$requestedSort];
            }
        }

        $rawDir = strtoupper(trim((string) $request->input('sort_dir', $defaultDir)));
        $fallbackDir = strtoupper($defaultDir) === 'ASC' ? 'ASC' : 'DESC';
        $sortDir = in_array($rawDir, ['ASC', 'DESC'], true) ? $rawDir : $fallbackDir;

        $rawCursor = $request->input('cursor', null);
        $cursor = ($rawCursor !== null && $rawCursor !== '' && filter_var($rawCursor, FILTER_VALIDATE_INT) !== false)
            ? max(0, (int) $rawCursor)
            : null;

        return [
            'page' => $page,
            'limit' => $limit,
            'offset' => ($page - 1) * $limit,
            'search' => $search,
            'sort_key' => $sortKey,
            'sort_expr' => $sortExpr,
            'sort_dir' => $sortDir,
            'cursor' => $cursor,
        ];
    }

    public static function normalizeLimit(mixed $rawLimit): int
    {
        $parsed = filter_var($rawLimit, FILTER_VALIDATE_INT);
        if ($parsed === false || $parsed < 1) {
            return self::DEFAULT_LIMIT;
        }
        if ($parsed > self::MAX_LIMIT) {
            return self::MAX_LIMIT;
        }
        if (in_array($parsed, self::ALLOWED_LIMITS, true)) {
            return $parsed;
        }
        return self::DEFAULT_LIMIT;
    }

    public static function format(array $items, int $totalRecords, int $page, int $limit, array $extra = []): array
    {
        $totalRecords = max(0, $totalRecords);
        $totalPages = $totalRecords > 0 ? (int) ceil($totalRecords / $limit) : 0;

        return array_merge([
            'items' => $items,
            'pagination' => [
                'page' => $page,
                'limit' => $limit,
                'total_records' => $totalRecords,
                'total_pages' => $totalPages,
            ],
        ], $extra);
    }

    /**
     * Binds named parameters plus integer LIMIT/OFFSET safely for MySQL native prepares and SQLite.
     */
    public static function bindAndExecute(PDOStatement $stmt, array $params, int $limit, int $offset): void
    {
        foreach ($params as $key => $value) {
            $type = is_int($value) ? PDO::PARAM_INT : (is_null($value) ? PDO::PARAM_NULL : PDO::PARAM_STR);
            $stmt->bindValue($key, $value, $type);
        }
        $stmt->bindValue('limit', $limit, PDO::PARAM_INT);
        $stmt->bindValue('offset', $offset, PDO::PARAM_INT);
        $stmt->execute();
    }
}
