import { useEffect, useId, useMemo, useRef, useState } from 'react';

export default function SearchableSelect({
  value = '',
  onChange,
  options = [],
  placeholder = 'All',
  searchPlaceholder = 'Search...',
  emptyText = 'No matches found',
  ariaLabel,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef(null);
  const searchRef = useRef(null);
  const listId = useId();

  const normalizedValue = value === null || value === undefined ? '' : String(value);

  const selectedOption = useMemo(
    () => options.find((opt) => String(opt.value) === normalizedValue) || null,
    [options, normalizedValue]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => (opt.searchText || opt.label).toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery('');
      const idx = options.findIndex((opt) => String(opt.value) === normalizedValue);
      setActiveIndex(idx >= 0 ? idx : 0);
      requestAnimationFrame(() => {
        searchRef.current?.focus();
      });
    }
  }, [open, options, normalizedValue]);

  function selectValue(nextVal) {
    onChange(nextVal);
    setOpen(false);
  }

  function handleKeyDown(e) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(filteredOptions.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[activeIndex];
      if (target) {
        selectValue(target.value);
      }
    }
  }

  const displayLabel = selectedOption ? selectedOption.label : placeholder;

  return (
    <div
      ref={rootRef}
      className={`searchable-select ${open ? 'is-open' : ''} ${className}`.trim()}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        className="searchable-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="searchable-select-value">{displayLabel}</span>
        <svg
          className="searchable-select-chevron"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="searchable-select-menu">
          <div className="searchable-select-search-wrap">
            <input
              ref={searchRef}
              type="text"
              className="searchable-select-search"
              placeholder={searchPlaceholder}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              aria-label={searchPlaceholder}
            />
          </div>
          <ul id={listId} role="listbox" className="searchable-select-list">
            {filteredOptions.length === 0 ? (
              <li className="searchable-select-empty">{emptyText}</li>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = String(opt.value) === normalizedValue;
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={String(opt.value)}
                    role="option"
                    aria-selected={isSelected}
                    className={`searchable-select-option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectValue(opt.value)}
                  >
                    <span>{opt.label}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      {opt.badge && <span className="badge badge-info">{opt.badge}</span>}
                      {isSelected && (
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      )}
                    </span>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

