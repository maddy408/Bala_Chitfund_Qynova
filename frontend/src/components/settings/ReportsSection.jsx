import { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, getToken } from '../../services/api';
import { API_URL } from '../../config.js';
import { BarChartIcon, DownloadIcon } from '../ThemeIcons';
import SectionCard from './SectionCard';
import Pagination from '../Pagination';
import CachedDataBanner from '../CachedDataBanner';
import { usePaginatedParams } from '../../hooks/usePaginatedParams';
import { applyOutboxToReport, getActiveOutboxEntries } from '../../offline/overlay';

const REPORT_TYPES = [
  {
    key: 'collections',
    label: 'Group Collections',
    description: 'All installment payments received, filtered by date, group, or payment mode.',
  },
  {
    key: 'refunds',
    label: 'Installment Refunds',
    description: 'All installment refunds issued, with original receipt, method, date, and reason.',
  },
  {
    key: 'dues',
    label: 'Monthly Dues (Outstanding)',
    description: 'Pending, partial, and overdue installments currently owed by members.',
  },
  {
    key: 'auctions',
    label: 'Auction History',
    description: 'Completed and scheduled auctions with winning bids and prize amounts.',
  },
  {
    key: 'dividends',
    label: 'Dividend Allocations',
    description: 'Monthly dividend amounts distributed across tickets after each auction.',
  },
  {
    key: 'prizes',
    label: 'Prize Payments',
    description: 'Winning prize approvals and disbursements paid out to auction winners.',
  },
  {
    key: 'payment_mode_summary',
    label: 'Cash / UPI / Bank Summary',
    description: 'Totals grouped by payment method for quick daily and monthly reconciliation.',
  },
];

export default function ReportsSection() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeReport = searchParams.get('report') || '';

  const reportParams = usePaginatedParams({
    prefix: 'r_',
    defaultLimit: 10,
    defaultFilters: { from_date: '', to_date: '', group_id: '', payment_mode: '' },
  });

  const [error, setError] = useState('');
  const [groups, setGroups] = useState([]);
  const [downloadingKey, setDownloadingKey] = useState('');

  const [recordsData, setRecordsData] = useState({
    title: '',
    columns: [],
    items: [],
    pagination: { page: 1, limit: 10, total_records: 0, total_pages: 0 },
  });
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });

  const filters = reportParams.filters;
  const queryStr = reportParams.buildQuery();

  useEffect(() => {
    api.get('/groups/options').then(setGroups).catch(() => {});
  }, []);

  const loadRecords = useCallback(() => {
    if (!activeReport) return;
    setRecordsLoading(true);
    setError('');
    api
      .getWithMeta(`/reports/${encodeURIComponent(activeReport)}/records?${queryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        if (data.pagination?.total_pages > 0 && reportParams.page > data.pagination.total_pages) {
          reportParams.setPage(data.pagination.total_pages);
          return;
        }
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToReport(
          activeReport,
          {
            title: data.title || '',
            columns: data.columns || [],
            items: data.items || [],
            pagination: data.pagination || { page: reportParams.page, limit: reportParams.limit, total_records: 0, total_pages: 0 },
          },
          activeOutbox,
          filters
        );
        setRecordsData(overlaid);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message || 'Failed to load report records'))
      .finally(() => setRecordsLoading(false));
  }, [activeReport, queryStr, reportParams.page, reportParams.limit, reportParams.setPage]);

  useEffect(loadRecords, [loadRecords]);

  function selectReport(typeKey) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (typeKey) {
        next.set('report', typeKey);
      } else {
        next.delete('report');
      }
      next.delete('r_page');
      next.delete('r_sort_by');
      next.delete('r_sort_dir');
      return next;
    });
  }

  async function download(type) {
    setError('');
    setDownloadingKey(type);
    const token = getToken();
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const qs = params.toString() ? `?${params.toString()}` : '';
    try {
      const res = await fetch(`${API_URL}/reports/${type}${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || 'Failed to generate report');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${type}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloadingKey('');
    }
  }

  const hasActiveFilters = Boolean(
    filters.from_date || filters.to_date || filters.group_id || filters.payment_mode || reportParams.search
  );

  return (
    <SectionCard
      id="section-reports"
      title="Reports"
      description="Filter your records, preview detailed report rows, and download spreadsheet-ready CSV reports."
      icon={BarChartIcon}
    >
      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}

      <div className="card-subtle compact-form" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
            marginBottom: 4,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)' }}>
            Filter Reports (Optional)
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={reportParams.resetAll}
            >
              Clear Filters
            </button>
          )}
        </div>

        <div className="form-grid form-grid-4">
          <div className="field">
            <label htmlFor="report-from-date">From Date</label>
            <input
              id="report-from-date"
              type="date"
              value={filters.from_date}
              onChange={(e) => reportParams.setFilter('from_date', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="report-to-date">To Date</label>
            <input
              id="report-to-date"
              type="date"
              value={filters.to_date}
              onChange={(e) => reportParams.setFilter('to_date', e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="report-group">Chit Group</label>
            <select
              id="report-group"
              value={filters.group_id}
              onChange={(e) => reportParams.setFilter('group_id', e.target.value)}
            >
              <option value="">All Groups</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.group_code})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="report-mode">Payment Mode</label>
            <select
              id="report-mode"
              value={filters.payment_mode}
              onChange={(e) => reportParams.setFilter('payment_mode', e.target.value)}
            >
              <option value="">All Modes</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank_transfer">Bank Transfer</option>
            </select>
          </div>
        </div>
      </div>

      <div className="report-grid">
        {REPORT_TYPES.map((r) => {
          const isDownloading = downloadingKey === r.key;
          const isViewing = activeReport === r.key;
          return (
            <div key={r.key} className="report-tile">
              <div>
                <h4 className="report-tile-title">{r.label}</h4>
                <p className="report-tile-desc">{r.description}</p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${isViewing ? '' : 'btn-secondary'}`}
                  onClick={() => selectReport(isViewing ? '' : r.key)}
                >
                  <span>{isViewing ? 'Hide Records' : 'View Records'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => download(r.key)}
                  disabled={Boolean(downloadingKey)}
                >
                  <DownloadIcon size={14} />
                  <span>{isDownloading ? 'Downloading...' : 'Download CSV'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {activeReport && (
        <div className="subsection" style={{ marginTop: 20 }}>
          <div className="subsection-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h4>{recordsData.title || 'Report Records'}</h4>
              <p>Detailed records matching your active filters.</p>
            </div>
            <div className="compact-form" style={{ minWidth: 220 }}>
              <input
                placeholder="Search report records..."
                value={reportParams.searchInput}
                onChange={(e) => reportParams.setSearchInput(e.target.value)}
              />
            </div>
          </div>

          {recordsLoading ? (
            <div className="empty-state">Loading report records...</div>
          ) : recordsData.items.length === 0 ? (
            <div className="empty-state">No records found for the selected filters.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {recordsData.columns.map((col) => (
                      <th key={col}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {recordsData.items.map((row, idx) => (
                    <tr key={idx}>
                      {recordsData.columns.map((col) => (
                        <td key={col}>{row[col] ?? '-'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            page={recordsData.pagination.page}
            limit={recordsData.pagination.limit}
            totalRecords={recordsData.pagination.total_records}
            totalPages={recordsData.pagination.total_pages}
            onPageChange={reportParams.setPage}
            onLimitChange={reportParams.setLimit}
            disabled={recordsLoading}
          />
        </div>
      )}
    </SectionCard>
  );
}
