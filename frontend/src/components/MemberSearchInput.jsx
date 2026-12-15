import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { filterMemberOptions } from '../utils/groupMembers';

export default function MemberSearchInput({
  members = [],
  value = '',
  onChange,
  onSelect,
  loading = false,
  disabled = false,
  placeholder = 'Search member by name, phone or code...',
  ariaLabel = 'Search members',
  autoFocus = false,
  emptyText = 'No matching members found.',
  emptyAllText = 'No active members available.',
  renderAction,
  isOptionDisabled,
  maxDropdownHeight = 240,
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState(null);

  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const dropdownRef = useRef(null);
  const listId = useId();

  const filteredMembers = useMemo(
    () => filterMemberOptions(members, value),
    [members, value]
  );

  const updatePosition = useCallback(() => {
    const el = inputRef.current || wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const gap = 4;
    const margin = 8;
    const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
    const spaceAbove = Math.max(0, rect.top - gap - margin);
    const openUp = spaceBelow < 150 && spaceAbove > spaceBelow;
    const available = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(110, Math.min(maxDropdownHeight, available));
    const width = Math.min(rect.width, viewportW - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, viewportW - width - margin));

    setCoords({
      top: openUp ? undefined : rect.bottom + gap,
      bottom: openUp ? viewportH - rect.top + gap : undefined,
      left,
      width,
      maxHeight,
    });
  }, [maxDropdownHeight]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (dropdownRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [value, filteredMembers.length]);

  useEffect(() => {
    if (!open) return;
    dropdownRef.current
      ?.querySelector('.member-search-option.is-active')
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  function handleSelect(member) {
    if (isOptionDisabled && isOptionDisabled(member)) return;
    setOpen(false);
    onSelect?.(member);
  }

  function handleKeyDown(e) {
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        if (!disabled) setOpen(true);
        return;
      }
      setActiveIndex((i) => Math.min(Math.max(0, filteredMembers.length - 1), i + 1));
      return;
    }

    if (e.key === 'ArrowUp') {
      if (!open) return;
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
      return;
    }

    if (e.key === 'Enter' && open) {
      const target = filteredMembers[activeIndex];
      if (target && !(isOptionDisabled && isOptionDisabled(target))) {
        e.preventDefault();
        handleSelect(target);
      }
    }
  }

  const hasQuery = String(value || '').trim().length > 0;
  const resolvedEmptyText = hasQuery ? emptyText : emptyAllText;

  const dropdownEl =
    open && !disabled && coords
      ? createPortal(
          <div
            ref={dropdownRef}
            id={listId}
            className="member-search-dropdown member-search-dropdown-portal"
            role="listbox"
            style={{
              position: 'fixed',
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
            }}
          >
            {loading ? (
              <div className="member-search-empty">Loading members...</div>
            ) : filteredMembers.length === 0 ? (
              <div className="member-search-empty">{resolvedEmptyText}</div>
            ) : (
              filteredMembers.map((m, idx) => {
                const optionDisabled = Boolean(isOptionDisabled && isOptionDisabled(m));
                const isActive = idx === activeIndex && !optionDisabled;
                const actionContent = renderAction ? renderAction(m) : 'Select';
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`member-search-option${isActive ? ' is-active' : ''}`}
                    disabled={optionDisabled}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(m)}
                  >
                    <div className="member-search-option-info">
                      <span className="member-search-option-name">
                        {m.name}{' '}
                        <span className="assign-member-code">({m.member_code})</span>
                      </span>
                      {m.phone && <span className="member-search-option-meta">{m.phone}</span>}
                    </div>
                    <span className="member-search-option-action">{actionContent}</span>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <div className="member-search-input-wrap" ref={wrapRef}>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open && !disabled}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        onFocus={() => {
          if (!disabled) setOpen(true);
        }}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
        onChange={(e) => {
          onChange?.(e.target.value);
          if (!disabled) setOpen(true);
        }}
        onKeyDown={handleKeyDown}
      />
      {dropdownEl}
    </div>
  );
}
