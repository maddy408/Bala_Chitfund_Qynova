import { useLanguage } from '../context/LanguageContext';

const PAGE_SIZE_OPTIONS = [10, 25, 50];

function buildPageNumbers(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }

  const pages = new Set([1, total, current - 1, current, current + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);

  const result = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      result.push('...');
    }
    result.push(sorted[i]);
  }
  return result;
}

export default function Pagination({
  page = 1,
  limit = 10,
  totalRecords = 0,
  totalPages = 0,
  onPageChange,
  onLimitChange,
  disabled = false,
  compact = false,
}) {
  const { t } = useLanguage();
  if (!totalRecords || totalRecords <= 0) {
    return null;
  }

  const safeTotalPages = Math.max(1, totalPages || Math.ceil(totalRecords / limit));
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const startRecord = (safePage - 1) * limit + 1;
  const endRecord = Math.min(safePage * limit, totalRecords);
  const pageNumbers = buildPageNumbers(safePage, safeTotalPages);

  return (
    <div className={`pagination-bar ${compact ? 'pagination-bar-compact' : ''}`} aria-label="Pagination">
      <div className="pagination-summary">
        {t('common.showingRange', { from: startRecord, to: endRecord, total: totalRecords })}
      </div>

      <div className="pagination-controls">
        {onLimitChange && (
          <label className="pagination-size">
            <span>{t('common.rowsPerPage')}</span>
            <select
              value={PAGE_SIZE_OPTIONS.includes(Number(limit)) ? Number(limit) : 10}
              onChange={(e) => onLimitChange(Number(e.target.value))}
              disabled={disabled}
              aria-label="Records per page"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="pagination-pages">
          <button
            type="button"
            className="btn btn-secondary pagination-btn"
            disabled={disabled || safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
          >
            {t('common.prev')}
          </button>

          {pageNumbers.map((item, idx) =>
            item === '...' ? (
              <span key={`ellipsis-${idx}`} className="pagination-ellipsis" aria-hidden="true">
                ...
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className={`btn pagination-btn pagination-num ${
                  item === safePage ? 'pagination-num-active' : 'btn-secondary'
                }`}
                disabled={disabled}
                aria-current={item === safePage ? 'page' : undefined}
                onClick={() => {
                  if (item !== safePage) onPageChange(item);
                }}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            className="btn btn-secondary pagination-btn"
            disabled={disabled || safePage >= safeTotalPages}
            onClick={() => onPageChange(safePage + 1)}
          >
            {t('common.next')}
          </button>
        </div>
      </div>
    </div>
  );
}
