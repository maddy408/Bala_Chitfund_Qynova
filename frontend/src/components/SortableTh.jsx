export default function SortableTh({ label, column, sortBy, sortDir, onSort, align = 'left' }) {
  const isActive = sortBy === column;
  const indicator = isActive ? (sortDir === 'asc' ? '▲' : '▼') : '↕';

  return (
    <th style={align === 'right' ? { textAlign: 'right' } : undefined}>
      <button
        type="button"
        className={`table-sort-btn ${isActive ? 'active' : ''}`}
        onClick={() => onSort(column)}
      >
        <span>{label}</span>
        <span className="table-sort-icon" aria-hidden="true">
          {indicator}
        </span>
      </button>
    </th>
  );
}
