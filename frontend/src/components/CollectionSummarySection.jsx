import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import {
  applyOutboxToInstallments,
  applyOutboxToPayments,
  getActiveOutboxEntries,
} from '../offline/overlay';
import { ChevronRightIcon } from './ActionIcons';
import { RupeeIcon } from './ThemeIcons';

const FILTER_OPTIONS = [
  { key: 'today', labelKey: 'dashboard.filterToday' },
  { key: 'yesterday', labelKey: 'dashboard.filterYesterday' },
  { key: 'this_week', labelKey: 'dashboard.filterThisWeek' },
  { key: 'custom', labelKey: 'dashboard.filterCustomRange' },
];

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function toLocalDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPresetRange(preset) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayStr = toLocalDateStr(today);

  if (preset === 'yesterday') {
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const yStr = toLocalDateStr(yesterday);
    return { fromDate: yStr, toDate: yStr };
  }

  if (preset === 'this_week') {
    const day = today.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - diffToMonday);
    return { fromDate: toLocalDateStr(monday), toDate: todayStr };
  }

  return { fromDate: todayStr, toDate: todayStr };
}

function isSuccessfulPayment(payment) {
  if (!payment) return false;
  // Exclude failed and reversed (cancelled) payments, and any non-completed server payments.
  if (payment.is_offline) {
    return payment.status === 'pending_sync' && payment.sync_status !== 'Failed Sync';
  }
  return payment.status === 'completed';
}

function mergePrizeOutboxEntries(items, activeOutbox, fromDate, toDate) {
  const existingUuids = new Set((items || []).map((p) => p.client_uuid).filter(Boolean));
  const todayStr = toLocalDateStr(new Date());
  const prizeAdditions = [];

  for (const entry of activeOutbox || []) {
    if (entry.kind !== 'prize_disburse') continue;
    const cUuid = entry.body?.client_uuid;
    if (cUuid && existingUuids.has(cUuid)) continue;
    const pDate = entry.body?.payment_date || todayStr;
    if (fromDate && pDate < fromDate) continue;
    if (toDate && pDate > toDate) continue;

    prizeAdditions.push({
      id: `offline-disb-${entry.uuid}`,
      is_offline: true,
      offline_uuid: entry.uuid,
      sync_status: 'Pending Sync',
      payment_type: 'prize',
      amount: Number(entry.body?.amount || 0),
      payment_date: pDate,
      status: 'pending_sync',
      client_uuid: cUuid || null,
    });
  }

  return [...prizeAdditions, ...(items || [])];
}

async function fetchPaginatedAll(basePath) {
  const sep = basePath.includes('?') ? '&' : '?';
  const firstPage = await api.get(`${basePath}${sep}page=1&limit=50`);
  const allItems = [...(firstPage?.items || [])];
  const totalPages = Math.max(1, Number(firstPage?.pagination?.total_pages || 1));

  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) => api.get(`${basePath}${sep}page=${i + 2}&limit=50`))
    );
    for (const res of rest) {
      if (Array.isArray(res?.items)) {
        allItems.push(...res.items);
      }
    }
  }
  return allItems;
}

async function fetchCollectionSummaryData(fromDate, toDate) {
  const activeOutbox = await getActiveOutboxEntries();

  const paymentPromise = fetchPaginatedAll(
    `/payments?from_date=${encodeURIComponent(fromDate)}&to_date=${encodeURIComponent(toDate)}`
  );

  const installmentPromise = fetchPaginatedAll(
    `/installments/due?to_date=${encodeURIComponent(toDate)}`
  ).catch(() => null);

  const [rawPayments, dueInstallments] = await Promise.all([paymentPromise, installmentPromise]);

  const overlaidPayments = applyOutboxToPayments(
    rawPayments,
    { page: 1, limit: rawPayments.length || 50, total_records: rawPayments.length, total_pages: 1 },
    activeOutbox,
    { from_date: fromDate, to_date: toDate }
  );

  const mergedPayments = mergePrizeOutboxEntries(overlaidPayments.items, activeOutbox, fromDate, toDate).filter(
    (p) => {
      if (!p) return false;
      if (p.payment_type !== 'collection' && p.payment_type !== 'prize' && p.payment_type !== 'refund') {
        return false;
      }
      const pDate = p.payment_date || '';
      return pDate >= fromDate && pDate <= toDate;
    }
  );

  let collectedAmount = 0;
  let distributedAmount = 0;
  for (const p of mergedPayments) {
    if (!isSuccessfulPayment(p)) continue;
    const amt = Number(p.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    if (p.payment_type === 'collection') {
      collectedAmount += amt;
    } else if (p.payment_type === 'refund') {
      collectedAmount -= amt;
    } else if (p.payment_type === 'prize') {
      distributedAmount += amt;
    }
  }

  let pendingAmount = 0;
  if (Array.isArray(dueInstallments)) {
    const instMap = new Map();
    for (const inst of dueInstallments) {
      if (inst?.id !== undefined && inst?.id !== null && !instMap.has(String(inst.id))) {
        instMap.set(String(inst.id), inst);
      }
    }
    const { items: overlaidInsts } = applyOutboxToInstallments(
      Array.from(instMap.values()),
      null,
      activeOutbox
    );
    for (const inst of overlaidInsts || []) {
      const dueDate = inst.due_date || '';
      if (dueDate > toDate) continue;
      if (inst.status === 'paid') continue;
      const due = Number(inst.due_amount || 0);
      const paid = Number(inst.paid_amount || 0);
      if (due > paid) {
        pendingAmount += due - paid;
      }
    }
  }

  return {
    collectedAmount: round2(collectedAmount),
    pendingAmount: round2(pendingAmount),
    distributedAmount: round2(distributedAmount),
  };
}

export default function CollectionSummarySection() {
  const { t } = useLanguage();
  const todayStr = useMemo(() => toLocalDateStr(new Date()), []);

  const [preset, setPreset] = useState('today');
  const [customFrom, setCustomFrom] = useState(todayStr);
  const [customTo, setCustomTo] = useState(todayStr);
  const [summaryData, setSummaryData] = useState({
    collectedAmount: 0,
    pendingAmount: 0,
    distributedAmount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const { fromDate, toDate } = useMemo(() => {
    if (preset === 'custom') {
      return { fromDate: customFrom, toDate: customTo };
    }
    return getPresetRange(preset);
  }, [preset, customFrom, customTo]);

  const isRangeValid = Boolean(fromDate && toDate && fromDate <= toDate);

  const loadData = useCallback(async () => {
    if (!fromDate || !toDate) {
      setSummaryData({ collectedAmount: 0, pendingAmount: 0, distributedAmount: 0 });
      setLoading(false);
      setError('');
      return;
    }
    if (fromDate > toDate) {
      setSummaryData({ collectedAmount: 0, pendingAmount: 0, distributedAmount: 0 });
      setLoading(false);
      setError(t('dashboard.invalidDateRange'));
      return;
    }

    setLoading(true);
    setError('');
    try {
      const result = await fetchCollectionSummaryData(fromDate, toDate);
      setSummaryData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('dashboard.collectionSummaryFailed'));
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, t]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (!fromDate || !toDate) {
        if (!cancelled) {
          setSummaryData({ collectedAmount: 0, pendingAmount: 0, distributedAmount: 0 });
          setLoading(false);
          setError('');
        }
        return;
      }
      if (fromDate > toDate) {
        if (!cancelled) {
          setSummaryData({ collectedAmount: 0, pendingAmount: 0, distributedAmount: 0 });
          setLoading(false);
          setError(t('dashboard.invalidDateRange'));
        }
        return;
      }

      if (!cancelled) {
        setLoading(true);
        setError('');
      }
      try {
        const result = await fetchCollectionSummaryData(fromDate, toDate);
        if (!cancelled) {
          setSummaryData(result);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : t('dashboard.collectionSummaryFailed'));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    run();
    const onChanged = () => loadData();
    window.addEventListener('chitfund:data-changed', onChanged);
    window.addEventListener('chitfund:outbox-synced', onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('chitfund:data-changed', onChanged);
      window.removeEventListener('chitfund:outbox-synced', onChanged);
    };
  }, [fromDate, toDate, t, loadData]);

  const rangeLabel = useMemo(() => {
    if (!isRangeValid) return '';
    if (fromDate === toDate) return formatDate(fromDate);
    return `${formatDate(fromDate)} – ${formatDate(toDate)}`;
  }, [fromDate, toDate, isRangeValid]);

  const fullLedgerTo = isRangeValid
    ? `/collections?view=history&pay_from_date=${encodeURIComponent(fromDate)}&pay_to_date=${encodeURIComponent(toDate)}`
    : '/collections?view=history';

  return (
    <section className="card collection-summary-section" aria-label={t('dashboard.collectionSummary')}>
      <div className="collection-summary-row">
        <div className="collection-summary-main">
          <span className="collection-summary-icon" aria-hidden="true">
            <RupeeIcon size={18} />
          </span>
          <div className="collection-summary-info">
            <div className="collection-summary-title-row">
              <h3 className="collection-summary-title">{t('dashboard.collectionSummary')}</h3>
              {rangeLabel && <span className="collection-summary-range">· {rangeLabel}</span>}
            </div>
          </div>
        </div>

        <div className="collection-summary-filters">
          <div className="segmented-tabs collection-summary-tabs" role="tablist" aria-label={t('dashboard.collectionSummary')}>
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={preset === opt.key}
                className={`segmented-tab${preset === opt.key ? ' active' : ''}`}
                onClick={() => setPreset(opt.key)}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="collection-summary-custom-dates">
          <label className="collection-summary-date-field">
            <span>{t('common.fromDate')}</span>
            <input
              type="date"
              className="form-control"
              value={customFrom}
              max={customTo || undefined}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
          </label>
          <label className="collection-summary-date-field">
            <span>{t('common.toDate')}</span>
            <input
              type="date"
              className="form-control"
              value={customTo}
              min={customFrom || undefined}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          </label>
        </div>
      )}

      {error ? (
        <div className="collection-summary-error-text">{error}</div>
      ) : (
        <>
          <div className="collection-summary-metrics">
            <Link
              to={`/collections?view=history&pay_payment_type=collection&pay_status=completed&pay_from_date=${encodeURIComponent(fromDate)}&pay_to_date=${encodeURIComponent(toDate)}`}
              className="collection-summary-metric collection-summary-metric-link metric-collected"
            >
              <span className="collection-summary-metric-label-row">
                <span className="collection-summary-metric-label">{t('dashboard.collectedAmount')}</span>
                <span className="collection-summary-metric-arrow" aria-hidden="true">
                  <ChevronRightIcon size={14} />
                </span>
              </span>
              <span className="collection-summary-metric-value">
                {loading ? t('common.loading') : formatCurrency(summaryData.collectedAmount)}
              </span>
            </Link>
            <Link
              to={`/collections?tab=unpaid&due_status=unpaid&due_to_date=${encodeURIComponent(toDate)}`}
              className="collection-summary-metric collection-summary-metric-link metric-pending"
            >
              <span className="collection-summary-metric-label-row">
                <span className="collection-summary-metric-label">{t('dashboard.pendingAmount')}</span>
                <span className="collection-summary-metric-arrow" aria-hidden="true">
                  <ChevronRightIcon size={14} />
                </span>
              </span>
              <span className="collection-summary-metric-value">
                {loading ? t('common.loading') : formatCurrency(summaryData.pendingAmount)}
              </span>
            </Link>
            <Link
              to={`/prize-payments?from_date=${encodeURIComponent(fromDate)}&to_date=${encodeURIComponent(toDate)}`}
              className="collection-summary-metric collection-summary-metric-link metric-distributed"
            >
              <span className="collection-summary-metric-label-row">
                <span className="collection-summary-metric-label">{t('dashboard.distributedAmount')}</span>
                <span className="collection-summary-metric-arrow" aria-hidden="true">
                  <ChevronRightIcon size={14} />
                </span>
              </span>
              <span className="collection-summary-metric-value">
                {loading ? t('common.loading') : formatCurrency(summaryData.distributedAmount)}
              </span>
            </Link>
          </div>

          <div className="collection-summary-footer">
            <Link to={fullLedgerTo} className="collection-summary-ledger-link">
              <span>{t('dashboard.viewFullLedger')}</span>
              <ChevronRightIcon size={13} />
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
