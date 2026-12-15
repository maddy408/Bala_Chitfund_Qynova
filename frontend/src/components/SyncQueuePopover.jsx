import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { discardOutboxEntry, retryOutboxEntry, syncOutbox } from '../offline/sync';
import { formatCurrency, formatDate, formatPaymentMode } from '../utils/format';

const KIND_LABELS = {
  collection: 'Collection',
  refund: 'Refund',
  payment_update: 'Edit Payment',
  payment_reverse: 'Reverse Payment',
  member: 'New Customer',
  member_update: 'Edit Customer',
  member_activate: 'Activate Customer',
  member_deactivate: 'Deactivate Customer',
  member_delete: 'Delete Customer',
  group: 'New Chit Group',
  group_update: 'Edit Chit Group',
  group_cancel: 'Cancel Chit Group',
  group_restore: 'Restore Chit Group',
  group_delete: 'Delete Chit Group',
  ticket_allocate: 'Allocate Ticket',
  ticket_allocate_bulk: 'Allocate Tickets',
  ticket_delete: 'Remove Ticket',
  ticket_replace: 'Replace Ticket',
  auction: 'Schedule Auction',
  auction_update: 'Edit Auction',
  auction_cancel: 'Cancel Auction',
  auction_delete: 'Delete Auction',
  auction_bid: 'Submit Bid',
  auction_bid_delete: 'Remove Bid',
  auction_finalize: 'Finalize Auction',
  auction_interested_add: 'Add Interested Members',
  auction_interested_remove: 'Remove Interested Member',
  prize_approve: 'Approve Prize',
  prize_revoke: 'Revoke Prize Approval',
  prize_disburse: 'Disburse Prize',
  settings_update: 'Update Settings',
  user: 'New Staff',
  user_update: 'Edit Staff',
  user_activate: 'Activate Staff',
  user_deactivate: 'Deactivate Staff',
  user_delete: 'Delete Staff',
  template_update: 'Update Template',
  template_reset: 'Reset Template',
  message_log_delete: 'Delete Message Log',
};

function formatModeLabel(mode) {
  return formatPaymentMode(mode);
}

function isPaymentEntry(entry) {
  return !entry.kind || entry.kind === 'collection' || entry.kind === 'refund';
}

function getEntryTitle(entry) {
  if (entry.meta?.member_name) return entry.meta.member_name;
  if (entry.meta?.name) return entry.meta.name;
  if (entry.meta?.group_name) return entry.meta.group_name;
  if (entry.body?.name) return entry.body.name;
  if (Array.isArray(entry.meta?.items) && entry.meta.items.length > 0) {
    if (entry.meta.items.length === 1 && entry.meta.items[0]?.member_name) {
      return entry.meta.items[0].member_name;
    }
    return `${entry.meta.items.length} Interested Member(s)`;
  }
  if (entry.body?.installment_id) return `Installment #${entry.body.installment_id}`;
  if (entry.meta?.auction_id) return `Auction #${entry.meta.auction_id}`;
  return 'Record';
}

function getEntrySubtitle(entry) {
  const parts = [];
  if (entry.meta?.group_name && entry.meta?.group_name !== getEntryTitle(entry)) {
    parts.push(
      entry.meta?.ticket_number
        ? `${entry.meta.group_name} #${entry.meta.ticket_number}`
        : entry.meta.group_name
    );
  } else if (entry.meta?.ticket_number) {
    parts.push(`Ticket #${entry.meta.ticket_number}`);
  }
  if (isPaymentEntry(entry)) {
    if (entry.body?.payment_mode) parts.push(formatModeLabel(entry.body.payment_mode));
    if (entry.body?.payment_date) parts.push(formatDate(entry.body.payment_date));
  } else if (entry.created_at) {
    parts.push(formatDate(entry.created_at.slice(0, 10)));
  }
  return parts.join(' · ');
}

/**
 * Compact popover showing pending and failed offline sync queue items,
 * preserving retry, amount adjustment, discard, receipt link, and error visibility.
 */
export default function SyncQueuePopover({
  open,
  onClose,
  triggerRef,
  outboxState,
  isOnline,
}) {
  const { t } = useLanguage();
  const popoverRef = useRef(null);
  const [retryAmounts, setRetryAmounts] = useState({});
  const [syncError, setSyncError] = useState('');
  const [confirmDiscardId, setConfirmDiscardId] = useState(null);
  const [busyUuid, setBusyUuid] = useState(null);

  useEffect(() => {
    if (!open) {
      setSyncError('');
      setConfirmDiscardId(null);
      return;
    }

    const handlePointerDown = (e) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target) &&
        (!triggerRef?.current || !triggerRef.current.contains(e.target))
      ) {
        onClose();
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, triggerRef]);

  if (!open) return null;

  const { entries = [], pendingCount = 0, failedCount = 0, isSyncing = false } = outboxState;

  async function handleRetry(entry) {
    setSyncError('');
    setBusyUuid(entry.uuid);
    try {
      const customAmount = retryAmounts[entry.uuid];
      const nextAmt =
        customAmount !== undefined && customAmount !== '' && Number(customAmount) > 0
          ? Number(customAmount)
          : null;
      await retryOutboxEntry(entry.uuid, nextAmt);
    } catch (err) {
      setSyncError(err?.message || 'Retry failed');
    } finally {
      setBusyUuid(null);
    }
  }

  async function handleDiscard(entry) {
    setSyncError('');
    setBusyUuid(entry.uuid);
    try {
      await discardOutboxEntry(entry.uuid);
      setConfirmDiscardId(null);
    } catch (err) {
      setSyncError(err?.message || 'Failed to discard item');
    } finally {
      setBusyUuid(null);
    }
  }

  return (
    <div
      ref={popoverRef}
      className="sync-popover"
      role="dialog"
      aria-label={t('common.syncQueueTitle')}
    >
      <div className="sync-popover-header">
        <div className="sync-popover-title-wrap">
          <strong>{t('common.syncQueueTitle')}</strong>
          <span className="sync-popover-counts">
            {pendingCount > 0 ? `${pendingCount} ${t('common.pendingLabel')}` : ''}
            {pendingCount > 0 && failedCount > 0 ? ' · ' : ''}
            {failedCount > 0 ? `${failedCount} ${t('common.failedLabel')}` : ''}
            {pendingCount === 0 && failedCount === 0 ? t('common.allSynced') : ''}
          </span>
        </div>
        <div className="sync-popover-header-actions">
          {pendingCount > 0 && isOnline && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => syncOutbox()}
              disabled={isSyncing}
            >
              {isSyncing ? t('common.syncing') : t('collections.syncNow')}
            </button>
          )}
          <button
            type="button"
            className="sync-popover-close"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>
      </div>

      {syncError && (
        <div className="banner-error sync-popover-error" role="alert">
          {syncError}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="sync-popover-empty">{t('common.noPendingSync')}</div>
      ) : (
        <div className="sync-popover-list">
          {entries.map((entry) => {
            const isFailed = entry.status === 'failed';
            const isPay = isPaymentEntry(entry);
            const displayAmt = retryAmounts[entry.uuid] ?? String(entry.body?.amount ?? '');
            const kindLabel = KIND_LABELS[entry.kind] || 'Sync Item';
            const subtitle = getEntrySubtitle(entry);
            const isBusy = busyUuid === entry.uuid;

            return (
              <div
                key={entry.uuid}
                className={`sync-popover-item ${isFailed ? 'failed' : 'pending'}`}
              >
                <div className="sync-popover-item-top">
                  <div className="sync-popover-item-main">
                    <span className="sync-popover-kind">{kindLabel}</span>
                    <span className="sync-popover-target">{getEntryTitle(entry)}</span>
                  </div>
                  <div className="sync-popover-item-right">
                    {isPay && !isFailed && (
                      <span className="sync-popover-amount">
                        {formatCurrency(entry.body?.amount)}
                      </span>
                    )}
                    <span className={`badge ${isFailed ? 'badge-danger' : 'badge-neutral'}`}>
                      {isFailed ? t('common.failedSync') : t('common.pendingSync')}
                    </span>
                  </div>
                </div>

                {subtitle && <div className="sync-popover-meta">{subtitle}</div>}

                {isFailed ? (
                  <div className="sync-popover-error-text">
                    {entry.error_message || 'Rejected by server'}
                    {entry.error_status ? ` (HTTP ${entry.error_status})` : ''}
                  </div>
                ) : entry.error_message ? (
                  <div className="sync-popover-meta">
                    Waiting ({entry.error_message})
                  </div>
                ) : null}

                <div className="sync-popover-item-actions">
                  {isPay && (
                    <Link
                      to={`/offline-receipts/${entry.uuid}`}
                      target="_blank"
                      className="sync-popover-receipt-link"
                    >
                      Receipt
                    </Link>
                  )}

                  {isFailed && isPay && (
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="sync-popover-amount-input"
                      value={displayAmt}
                      onChange={(e) =>
                        setRetryAmounts((m) => ({ ...m, [entry.uuid]: e.target.value }))
                      }
                      aria-label="Adjusted retry amount"
                    />
                  )}

                  {isFailed && (
                    <div className="sync-popover-btn-group">
                      {confirmDiscardId === entry.uuid ? (
                        <>
                          <span className="sync-popover-confirm-label">Discard?</span>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger-outline"
                            disabled={isBusy}
                            onClick={() => handleDiscard(entry)}
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isBusy}
                            onClick={() => setConfirmDiscardId(null)}
                          >
                            No
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={isBusy}
                            onClick={() => handleRetry(entry)}
                          >
                            Retry
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isBusy}
                            onClick={() => setConfirmDiscardId(entry.uuid)}
                          >
                            Discard
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
