import { useEffect, useState, useCallback } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { translations } from '../../i18n/translations';
import { api, ApiError } from '../../services/api';
import { getActiveOutboxEntries } from '../../offline/overlay';
import { applyOutboxToMessageLogs, applyOutboxToTemplates } from '../../offline/moduleOverlays';
import { queueMessageLogDelete, queueTemplateReset, queueTemplateUpdate } from '../../offline/sync';
import { formatDate } from '../../utils/format';
import { MessageSquareIcon } from '../ThemeIcons';
import { PencilIcon, RotateCcwIcon } from '../ActionIcons';
import SectionCard from './SectionCard';
import ConfirmDialog from '../ConfirmDialog';
import Pagination from '../Pagination';
import SortableTh from '../SortableTh';
import CachedDataBanner from '../CachedDataBanner';
import { usePaginatedParams } from '../../hooks/usePaginatedParams';

function extractPlaceholders(text) {
  const matches = String(text || '').match(/\{[a-zA-Z0-9_]+\}/g);
  return matches ? [...new Set(matches)] : [];
}

export default function WhatsAppTemplatesSection({ canEdit }) {
  const { lang, t: tr } = useLanguage();
  const logParams = usePaginatedParams({
    prefix: 'msg_',
    defaultSortBy: 'created_at',
    defaultSortDir: 'desc',
    defaultLimit: 10,
    defaultFilters: { template_key: '' },
  });

  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedKey, setSavedKey] = useState('');

  const [logs, setLogs] = useState([]);
  const [logsPagination, setLogsPagination] = useState({ page: 1, limit: 10, total_records: 0, total_pages: 0 });
  const [logsLoading, setLogsLoading] = useState(true);
  const [cacheInfo, setCacheInfo] = useState({ fromCache: false, cachedAt: null });
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [confirmAction, setConfirmAction] = useState(null); // { type: 'reset_template'|'delete_log', template?, log? }

  const logQueryStr = logParams.buildQuery();

  function load() {
    setLoading(true);
    Promise.all([api.get('/message-templates'), getActiveOutboxEntries()])
      .then(([rows, activeOutbox]) => {
        setTemplates(applyOutboxToTemplates(rows, activeOutbox));
        setError('');
      })
      .catch((err) => setError(err.message || 'Failed to load message templates'))
      .finally(() => setLoading(false));
  }

  const loadLogs = useCallback(() => {
    setLogsLoading(true);
    api
      .getWithMeta(`/message-logs?${logQueryStr}`)
      .then(async ({ data, fromCache, cachedAt }) => {
        const activeOutbox = await getActiveOutboxEntries();
        const basePagination = data.pagination || { page: logParams.page, limit: logParams.limit, total_records: 0, total_pages: 0 };
        const overlaid = applyOutboxToMessageLogs(data.items || [], basePagination, activeOutbox);
        if (overlaid.pagination?.total_pages > 0 && logParams.page > overlaid.pagination.total_pages) {
          logParams.setPage(overlaid.pagination.total_pages);
          return;
        }
        setLogs(overlaid.items || []);
        setLogsPagination(overlaid.pagination || basePagination);
        setCacheInfo({ fromCache, cachedAt });
      })
      .catch(() => {})
      .finally(() => setLogsLoading(false));
  }, [logQueryStr, logParams.page, logParams.limit, logParams.setPage]);

  useEffect(load, []);
  useEffect(loadLogs, [loadLogs]);

  async function save(key) {
    if (!draftTitle.trim()) {
      setError('Message title cannot be empty.');
      return;
    }
    if (!draft.trim()) {
      setError('Template message cannot be empty.');
      return;
    }
    setError('');
    setSaving(true);
    const body = { label: draftTitle.trim(), text: draft };
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queueTemplateUpdate(key, body);
      } else {
        await api.put(`/message-templates/${key}`, body);
      }
      setEditing(null);
      setSavedKey(key);
      setTimeout(() => setSavedKey(''), 2500);
      load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        await queueTemplateUpdate(key, body);
        setEditing(null);
        setSavedKey(key);
        setTimeout(() => setSavedKey(''), 2500);
        load();
        return;
      }
      setError(err.message || 'Failed to save template');
    } finally {
      setSaving(false);
    }
  }

  async function executeConfirm(reason) {
    if (!confirmAction) return;
    const offlineOnly = typeof navigator !== 'undefined' && !navigator.onLine;
    if (confirmAction.type === 'reset_template') {
      const t = confirmAction.template;
      if (offlineOnly) {
        await queueTemplateReset(t.key, reason);
      } else {
        try {
          await api.delete(`/message-templates/${t.key}`, { reason });
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueTemplateReset(t.key, reason);
          } else throw err;
        }
      }
      setBannerSuccess(`Template "${t.label}" was reset to default.`);
      setConfirmAction(null);
      load();
      return;
    }
    if (confirmAction.type === 'delete_log') {
      const row = confirmAction.log;
      if (offlineOnly) {
        await queueMessageLogDelete(row.id, reason);
      } else {
        try {
          await api.delete(`/message-logs/${row.id}`, { reason });
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) {
            await queueMessageLogDelete(row.id, reason);
          } else throw err;
        }
      }
      setBannerSuccess(`Notification log for ${row.member_name} (${row.phone}) was deleted.`);
      setConfirmAction(null);
      loadLogs();
    }
  }

  return (
    <SectionCard
      id="section-whatsapp"
      title={tr('whatsapp.title')}
      description={
        canEdit
          ? tr('whatsapp.descEdit')
          : tr('whatsapp.descView')
      }
      icon={MessageSquareIcon}
    >
      <CachedDataBanner fromCache={cacheInfo.fromCache} cachedAt={cacheInfo.cachedAt} />
      {error && <div className="banner-error">{error}</div>}
      {bannerSuccess && <div className="banner-success">{bannerSuccess}</div>}

      {loading ? (
        <div className="empty-state">{tr('whatsapp.loading')}</div>
      ) : (
        <div className="template-grid">
          {templates.map((t) => {
            const isEditing = editing === t.key;
            const taTpl = lang === 'ta' && !t.is_customized ? translations.ta?.whatsapp?.templates?.[t.key] : null;
            const displayLabel = taTpl?.label || t.label;
            const displayText = taTpl?.text || t.text;
            const placeholders = extractPlaceholders(t.text);

            return (
              <div key={t.key} className="template-card">
                <div className="template-card-header">
                  <div className="template-card-title">
                    <span>{displayLabel}</span>
                    {t.is_customized && <span className="badge">{tr('whatsapp.customized')}</span>}
                    {savedKey === t.key && <span className="badge badge-success">{tr('whatsapp.saved')}</span>}
                  </div>
                  {canEdit && !isEditing && (
                    <div className="row-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        title="Edit Template"
                        aria-label={`Edit ${t.label}`}
                        onClick={() => {
                          setError('');
                          setEditing(t.key);
                          setDraftTitle(t.label || '');
                          setDraft(t.text);
                        }}
                      >
                        <PencilIcon />
                      </button>
                      {t.is_customized && (
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          title="Reset to Default"
                          aria-label={`Reset ${t.label} to default`}
                          onClick={() => setConfirmAction({ type: 'reset_template', template: t })}
                        >
                          <RotateCcwIcon />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <div className="compact-form">
                    <div className="field">
                      <label>Message Title *</label>
                      <input
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        aria-label={`Edit title for ${t.label}`}
                      />
                    </div>
                    <div className="field">
                      <label>Message Text *</label>
                      <textarea
                        rows={4}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        aria-label={`Edit ${t.label}`}
                      />
                    </div>
                    {placeholders.length > 0 && (
                      <div className="field-hint">
                        Available placeholders:{' '}
                        {placeholders.map((ph, idx) => (
                          <span key={ph}>
                            <code>{ph}</code>
                            {idx < placeholders.length - 1 ? ' ' : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="form-actions" style={{ justifyContent: 'flex-start', marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={saving}
                        onClick={() => save(t.key)}
                      >
                        {saving ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={saving}
                        onClick={() => {
                          setEditing(null);
                          setError('');
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <pre className="template-preview-box">{displayText}</pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="subsection" style={{ marginTop: 24 }}>
        <div className="subsection-header">
          <h4>Notification &amp; Reminder Log</h4>
          <p>History of WhatsApp reminders and prize notifications logged by staff.</p>
        </div>

        <div className="list-toolbar compact-form">
          <div className="field list-toolbar-search">
            <label>Search</label>
            <input
              placeholder="Search member, phone, group or message..."
              value={logParams.searchInput}
              onChange={(e) => logParams.setSearchInput(e.target.value)}
            />
          </div>
          <div className="field list-toolbar-filter">
            <label>Template</label>
            <select
              value={logParams.filters.template_key}
              onChange={(e) => logParams.setFilter('template_key', e.target.value)}
            >
              <option value="">All Templates</option>
              {templates.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {logsLoading ? (
          <div className="empty-state">{tr('whatsapp.loadingLogs')}</div>
        ) : logs.length === 0 ? (
          <div className="empty-state">{tr('whatsapp.noLogs')}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr('common.sno')}</th>
                  <SortableTh label={tr('whatsapp.date')} column="created_at" sortBy={logParams.sortBy} sortDir={logParams.sortDir} onSort={logParams.setSort} />
                  <SortableTh label={tr('whatsapp.member')} column="member_name" sortBy={logParams.sortBy} sortDir={logParams.sortDir} onSort={logParams.setSort} />
                  <th>{tr('whatsapp.phone')}</th>
                  <SortableTh label={tr('whatsapp.type')} column="template_key" sortBy={logParams.sortBy} sortDir={logParams.sortDir} onSort={logParams.setSort} />
                  <SortableTh label={tr('common.status')} column="status" sortBy={logParams.sortBy} sortDir={logParams.sortDir} onSort={logParams.setSort} />
                  {canEdit && <th style={{ textAlign: 'right' }}>{tr('common.actions')}</th>}
                </tr>
              </thead>
              <tbody>
                {logs.map((row, idx) => (
                  <tr key={row.id}>
                    <td>{(logsPagination.page - 1) * logsPagination.limit + idx + 1}</td>
                    <td>{formatDate(String(row.created_at).slice(0, 10))}</td>
                    <td>{row.member_name} ({row.member_code})</td>
                    <td>{row.phone}</td>
                    <td>{row.template_label || row.template_key}</td>
                    <td><span className="badge">{row.status}</span></td>
                    {canEdit && (
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          onClick={() => setConfirmAction({ type: 'delete_log', log: row })}
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={logsPagination.page}
          limit={logsPagination.limit}
          totalRecords={logsPagination.total_records}
          totalPages={logsPagination.total_pages}
          onPageChange={logParams.setPage}
          onLimitChange={logParams.setLimit}
          disabled={logsLoading}
        />
      </div>

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.type === 'reset_template' ? 'Reset Template to Default' : 'Delete Notification Log'}
          message={
            confirmAction.type === 'reset_template'
              ? `Delete custom text for "${confirmAction.template.label}" and restore the built-in default message?`
              : `Delete notification log for ${confirmAction.log.member_name} (${confirmAction.log.phone}, ${confirmAction.log.template_label || confirmAction.log.template_key})?`
          }
          confirmLabel={confirmAction.type === 'reset_template' ? 'Reset Default' : 'Delete'}
          onConfirm={executeConfirm}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </SectionCard>
  );
}
