import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

const ALLOWED_LIMITS = [10, 20, 25, 50];

export function usePaginatedParams({
  prefix = '',
  defaultSortBy = '',
  defaultSortDir = 'desc',
  defaultLimit = 10,
  defaultFilters = {},
} = {}) {
  const [searchParams, setSearchParams] = useSearchParams();

  const keyPage = `${prefix}page`;
  const keyLimit = `${prefix}limit`;
  const keySearch = `${prefix}search`;
  const keySortBy = `${prefix}sort_by`;
  const keySortDir = `${prefix}sort_dir`;

  const rawPage = Number(searchParams.get(keyPage));
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawLimit = Number(searchParams.get(keyLimit));
  const limit = ALLOWED_LIMITS.includes(rawLimit)
    ? rawLimit
    : ALLOWED_LIMITS.includes(defaultLimit)
      ? defaultLimit
      : 10;

  const search = searchParams.get(keySearch) ?? '';
  const sortBy = searchParams.get(keySortBy) || defaultSortBy;
  const rawDir = (searchParams.get(keySortDir) || defaultSortDir).toLowerCase();
  const sortDir = rawDir === 'asc' || rawDir === 'desc' ? rawDir : defaultSortDir;

  const defaultFiltersKey = JSON.stringify(defaultFilters);
  const stableDefaultFilters = useMemo(() => JSON.parse(defaultFiltersKey), [defaultFiltersKey]);
  const filterKeys = useMemo(() => Object.keys(stableDefaultFilters), [stableDefaultFilters]);
  const filters = useMemo(() => {
    const out = {};
    for (const k of filterKeys) {
      const val = searchParams.get(`${prefix}${k}`);
      out[k] = val !== null ? val : stableDefaultFilters[k];
    }
    return out;
  }, [searchParams, prefix, filterKeys, stableDefaultFilters]);

  const [searchInput, setSearchInput] = useState(search);

  // Keep input synced if URL changes via Back/Forward or Clear Filters.
  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  const updateParams = useCallback(
    (mutator, { replace = false } = {}) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutator(next);
          return next;
        },
        { replace }
      );
    },
    [setSearchParams]
  );

  // Debounce search input -> URL search param, resetting page ONLY when value changed.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === search.trim()) return;

    const timer = setTimeout(() => {
      updateParams((next) => {
        if (trimmed) {
          next.set(keySearch, trimmed);
        } else {
          next.delete(keySearch);
        }
        next.delete(keyPage);
      }, { replace: true });
    }, 250);

    return () => clearTimeout(timer);
  }, [searchInput, search, keySearch, keyPage, updateParams]);

  const setPage = useCallback(
    (nextPage) => {
      const safe = Math.max(1, Number(nextPage) || 1);
      updateParams((next) => {
        if (safe <= 1) {
          next.delete(keyPage);
        } else {
          next.set(keyPage, String(safe));
        }
      });
    },
    [keyPage, updateParams]
  );

  const setLimit = useCallback(
    (nextLimit) => {
      const safe = ALLOWED_LIMITS.includes(Number(nextLimit)) ? Number(nextLimit) : 10;
      updateParams((next) => {
        if (safe === defaultLimit) {
          next.delete(keyLimit);
        } else {
          next.set(keyLimit, String(safe));
        }
        next.delete(keyPage);
      });
    },
    [defaultLimit, keyLimit, keyPage, updateParams]
  );

  const setFilter = useCallback(
    (filterKey, value) => {
      updateParams((next) => {
        const paramKey = `${prefix}${filterKey}`;
        if (value === '' || value === null || value === undefined) {
          next.delete(paramKey);
        } else {
          next.set(paramKey, String(value));
        }
        next.delete(keyPage);
      });
    },
    [prefix, keyPage, updateParams]
  );

  const setSort = useCallback(
    (columnKey, initialDir = 'asc') => {
      updateParams((next) => {
        const nextDir = sortBy === columnKey ? (sortDir === 'asc' ? 'desc' : 'asc') : initialDir;
        next.set(keySortBy, columnKey);
        next.set(keySortDir, nextDir);
        next.delete(keyPage);
      });
    },
    [sortBy, sortDir, keySortBy, keySortDir, keyPage, updateParams]
  );

  const resetAll = useCallback(() => {
    setSearchInput('');
    updateParams((next) => {
      next.delete(keyPage);
      next.delete(keySearch);
      next.delete(keySortBy);
      next.delete(keySortDir);
      for (const k of filterKeys) {
        next.delete(`${prefix}${k}`);
      }
    });
  }, [prefix, filterKeys, keyPage, keySearch, keySortBy, keySortDir, updateParams]);

  const buildQuery = useCallback(
    (extra = {}) => {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('limit', String(limit));
      if (search) qs.set('search', search);
      if (sortBy) {
        qs.set('sort_by', sortBy);
        qs.set('sort_dir', sortDir);
      }
      for (const k of filterKeys) {
        const v = filters[k];
        if (v !== '' && v !== null && v !== undefined) {
          qs.set(k, String(v));
        }
      }
      for (const [k, v] of Object.entries(extra)) {
        if (v !== '' && v !== null && v !== undefined) {
          qs.set(k, String(v));
        }
      }
      return qs.toString();
    },
    [page, limit, search, sortBy, sortDir, filterKeys, filters]
  );

  return {
    page,
    limit,
    search,
    searchInput,
    setSearchInput,
    sortBy,
    sortDir,
    filters,
    setPage,
    setLimit,
    setFilter,
    setSort,
    resetAll,
    buildQuery,
  };
}
