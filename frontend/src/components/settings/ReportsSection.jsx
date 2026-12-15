import { useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, getToken } from '../../services/api';
import { API_URL } from '../../config.js';
import { DownloadIcon } from '../ThemeIcons';
import Pagination from '../Pagination';
import CachedDataBanner from '../CachedDataBanner';
import { usePaginatedParams } from '../../hooks/usePaginatedParams';
import { applyOutboxToReport, getActiveOutboxEntries } from '../../offline/overlay';
import { applyOutboxToGroupOptions } from '../../offline/moduleOverlays';
import { useLanguage } from '../../context/LanguageContext';

const REPORT_TYPES = [
  { key: 'collections', filters: ['from_date', 'to_date', 'group_id', 'payment_mode', 'bank_account_id'] },
  { key: 'refunds', filters: ['from_date', 'to_date', 'group_id', 'payment_mode', 'bank_account_id'] },
  { key: 'dues', filters: ['from_date', 'to_date', 'group_id', 'payment_status'] },
  { key: 'auctions', filters: ['from_date', 'to_date', 'group_id'] },
  { key: 'dividends', filters: ['from_date', 'to_date', 'group_id'] },
  { key: 'prizes', filters: ['from_date', 'to_date', 'group_id', 'payment_mode', 'bank_account_id'] },
];

export default function ReportsSection() {
  const { t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedReport = (searchParams.get('report') || '').trim();
  const activeSpec = useMemo(
    () => REPORT_TYPES.find((r) => r.key === requestedReport) || REPORT_TYPES[0],
    [requestedReport]
  );
  const activeReport = activeSpec.key;
  const allowedFilters = activeSpec.filters;

  const reportParams = usePaginatedParams({
    prefix: 'r_',
    defaultLimit: 10,
    defaultFilters: { from_date: '', to_date: '', group_id: '', payment_mode: '', bank_account_id: '', payment_status: '' },
  });

  const [error, setError] = useState('');
  const [groups, setGroups] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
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
  const scopedFilters = useMemo(() => {
    const out = {};
    for (const key of allowedFilters) {
      if (filters[key]) out[key] = filters[key];
    }
    return out;
  }, [allowedFilters, filters]);

  const queryStr = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(reportParams.page));
    params.set('limit', String(reportParams.limit));
    if (reportParams.search) params.set('search', reportParams.search);
    if (reportParams.sortBy) params.set('sort_by', reportParams.sortBy);
    if (reportParams.sortDir) params.set('sort_dir', reportParams.sortDir);
    Object.entries(scopedFilters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    return params.toString();
  }, [reportParams.page, reportParams.limit, reportParams.search, reportParams.sortBy, reportParams.sortDir, scopedFilters]);

  useEffect(() => {
    const loadOptions = () => {
      Promise.all([api.get('/groups/options'), getActiveOutboxEntries()])
        .then(([g, activeOutbox]) => setGroups(applyOutboxToGroupOptions(g, activeOutbox)))
        .catch(() => {});
      api
        .get('/bank-accounts/options?include_inactive=1')
        .then((rows) => setBankAccounts(Array.isArray(rows) ? rows : []))
        .catch(() => {});
    };
    loadOptions();
    window.addEventListener('chitfund:outbox-synced', loadOptions);
    return () => window.removeEventListener('chitfund:outbox-synced', loadOptions);
  }, []);

  const loadRecords = useCallback(() => {
    if (!activeReport) return;
    setRecordsLoading(true);
    setError('');
    setRecordsData({
      title: '',
      columns: [],
      items: [],
      pagination: { page: 1, limit: reportParams.limit, total_records: 0, total_pages: 0 },
    });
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
          scopedFilters
        );
        setRecordsData(overlaid);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch((err) => setError(err.message || t('reports.loadFailed')))
      .finally(() => setRecordsLoading(false));
  }, [activeReport, queryStr, reportParams.page, reportParams.limit, reportParams.setPage, scopedFilters, t]);

  useEffect(loadRecords, [loadRecords]);

  function selectReport(typeKey) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('report', typeKey);
      next.delete('r_page');
      next.delete('r_sort_by');
      next.delete('r_sort_dir');
      return next;
    });
  }

  function handleTabKeyDown(e, index) {
    let nextIndex = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % REPORT_TYPES.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + REPORT_TYPES.length) % REPORT_TYPES.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = REPORT_TYPES.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const nextKey = REPORT_TYPES[nextIndex].key;
    selectReport(nextKey);
    const btn = document.getElementById(`report-tab-${nextKey}`);
    if (btn) btn.focus();
  }

  async function download(type) {
    setError('');
    setDownloadingKey(type);
    const token = getToken();
    const params = new URLSearchParams();
    Object.entries(scopedFilters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const qs = params.toString() ? `?${params.toString()}` : '';
    try {
      const res = await fetch(`${API_URL}/reports/${type}${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.message || t('reports.generateFailed'));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${type}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      // Offline fallback: export CSV from locally cached + outbox-overlaid report records
      try {
        const data = await api.get(`/reports/${encodeURIComponent(type)}/records${qs ? `${qs}&limit=1000` : '?limit=1000'}`);
        const activeOutbox = await getActiveOutboxEntries();
        const overlaid = applyOutboxToReport(type, data, activeOutbox, scopedFilters);
        const cols = overlaid.columns || (overlaid.items?.[0] ? Object.keys(overlaid.items[0]) : []);
        const rows = overlaid.items || [];
        if (cols.length > 0) {
          const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
          const csv = [cols.map(esc).join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${type}-report-offline.csv`;
          a.click();
          URL.revokeObjectURL(url);
          return;
        }
      } catch {
        // Fall through to error
      }
      setError(err.message);
    } finally {
      setDownloadingKey('');
    }
  }

  const hasActiveFilters = Boolean(
    Object.values(scopedFilters).some(Boolean) || reportParams.search
  );

  const showFromDate = allowedFilters.includes('from_date');
  const showToDate = allowedFilters.includes('to_date');
  const showGroup = allowedFilters.includes('group_id');
  const showMode = allowedFilters.includes('payment_mode');
  const showBankAccount = allowedFilters.includes('bank_account_id');
  const showPaymentStatus = allowedFilters.includes('payment_status');
  const isDownloading = downloadingKey === activeReport;

  return (
    <section
      id="section-reports"
      className="card card-section settings-section reports-section"
      aria-label={t('reports.title')}
    >
      <div className="card-section-body">
        <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
        {error && <div className="banner-error">{error}</div>}

        <nav className="report-tabs-bar" aria-label={t('reports.title')}>
          <div className="section-nav-list" role="tablist" aria-label={t('reports.title')}>
            {REPORT_TYPES.map((r, index) => {
              const isActive = activeReport === r.key;
              return (
                <button
                  key={r.key}
                  id={`report-tab-${r.key}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`report-panel-${r.key}`}
                  className={`section-nav-pill${isActive ? ' active' : ''}`}
                  onClick={() => selectReport(r.key)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                >
                  <span>{t(`reports.types.${r.key}.label`)}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div
          id={`report-panel-${activeReport}`}
          role="tabpanel"
          aria-labelledby={`report-tab-${activeReport}`}
        >
          <div className="report-filters-bar compact-form">
            <div className="report-filters-row">
              {showFromDate && (
                <div className="field report-filter-date">
                  <label htmlFor="report-from-date">{t('reports.fromDate')}</label>
                  <input
                    id="report-from-date"
                    type="date"
                    value={filters.from_date}
                    onChange={(e) => reportParams.setFilter('from_date', e.target.value)}
                  />
                </div>
              )}
              {showToDate && (
                <div className="field report-filter-date">
                  <label htmlFor="report-to-date">{t('reports.toDate')}</label>
                  <input
                    id="report-to-date"
                    type="date"
                    value={filters.to_date}
                    onChange={(e) => reportParams.setFilter('to_date', e.target.value)}
                  />
                </div>
              )}
              {showGroup && (
                <div className="field report-filter-group">
                  <label htmlFor="report-group">{t('reports.chitGroup')}</label>
                  <select
                    id="report-group"
                    value={filters.group_id}
                    onChange={(e) => reportParams.setFilter('group_id', e.target.value)}
                  >
                    <option value="">{t('reports.allGroups')}</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.group_code}){g.status && g.status !== 'active' ? ` — ${g.status}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {showMode && (
                <div className="field report-filter-mode">
                  <label htmlFor="report-mode">{t('reports.paymentMode')}</label>
                  <select
                    id="report-mode"
                    value={filters.payment_mode}
                    onChange={(e) => reportParams.setFilter('payment_mode', e.target.value)}
                  >
                    <option value="">{t('reports.allModes')}</option>
                    <option value="cash">{t('reports.cash')}</option>
                    <option value="upi">{t('reports.upi')}</option>
                    <option value="bank_transfer">{t('reports.bankTransfer')}</option>
                    <option value="cheque">{t('reports.cheque')}</option>
                  </select>
                </div>
              )}
              {showBankAccount && (
                <div className="field report-filter-bank">
                  <label htmlFor="report-bank-account">{t('reports.bankAccount')}</label>
                  <select
                    id="report-bank-account"
                    value={filters.bank_account_id}
                    onChange={(e) => reportParams.setFilter('bank_account_id', e.target.value)}
                  >
                    <option value="">{t('reports.allBankAccounts')}</option>
                    {bankAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.bank_name} ({acc.account_number}){Number(acc.is_active) === 0 ? ` — ${t('common.inactive')}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {showPaymentStatus && (
                <div className="field report-filter-mode">
                  <label htmlFor="report-payment-status">{t('reports.paymentStatus')}</label>
                  <select
                    id="report-payment-status"
                    value={filters.payment_status}
                    onChange={(e) => reportParams.setFilter('payment_status', e.target.value)}
                  >
                    <option value="">{t('reports.allStatuses')}</option>
                    <option value="pending">{t('collections.pending')}</option>
                    <option value="partial">{t('collections.partial')}</option>
                    <option value="overdue">{t('collections.overdue')}</option>
                  </select>
                </div>
              )}
              {hasActiveFilters && (
                <div className="report-filter-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={reportParams.resetAll}
                  >
                    {t('reports.clearFilters')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="report-content">
            <div className="report-toolbar">
              <div className="report-toolbar-title">
                <h4>{recordsData.title || t(`reports.types.${activeReport}.label`)}</h4>
              </div>
              <div className="report-toolbar-actions compact-form">
                <input
                  className="report-search-input"
                  placeholder={t('reports.searchPlaceholder')}
                  aria-label={t('common.search')}
                  value={reportParams.searchInput}
                  onChange={(e) => reportParams.setSearchInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => download(activeReport)}
                  disabled={Boolean(downloadingKey)}
                >
                  <DownloadIcon size={14} />
                  <span>{isDownloading ? t('reports.downloading') : t('reports.downloadCsv')}</span>
                </button>
              </div>
            </div>

            {recordsLoading ? (
              <div className="empty-state">{t('reports.loadingRecords')}</div>
            ) : recordsData.items.length === 0 ? (
              <div className="empty-state">{t('reports.noRecords')}</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('common.sno')}</th>
                      {recordsData.columns.map((col) => (
                        <th key={col}>{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {recordsData.items.map((row, idx) => (
                      <tr key={idx}>
                        <td>{(recordsData.pagination.page - 1) * recordsData.pagination.limit + idx + 1}</td>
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
        </div>
      </div>
    </section>
  );
}
