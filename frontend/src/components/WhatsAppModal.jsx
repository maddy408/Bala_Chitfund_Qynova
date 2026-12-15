import { useEffect, useState } from 'react';
import Modal from './Modal';
import { api, ApiError } from '../services/api';
import { validatePhone } from '../utils/validation';
import {
  buildOfflineReminderPreview,
  findReminderForInstallment,
  getReminderQueue,
  markMatchingReminderSent,
  markReminderOpened,
  markReminderSent,
  queueOfflineReminder,
  updateWaLinkText,
} from '../offline/reminderQueue';
import {
  isOfflineId,
  resolveSyncedInstallmentId,
  resolveSyncedMemberId,
  resolveSyncedTicketId,
} from '../offline/sync';

async function copyToClipboard(value) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const el = document.createElement('textarea');
  el.value = value;
  el.setAttribute('readonly', '');
  el.style.position = 'absolute';
  el.style.left = '-9999px';
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
}

export default function WhatsAppModal({
  templateKey,
  context,
  memberId,
  groupTicketId,
  installment = null,
  queuedReminder = null,
  onClose,
}) {
  const [preview, setPreview] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [logged, setLogged] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeQueued, setActiveQueued] = useState(queuedReminder);
  const [isOnline, setIsOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError('');
    setLogged(false);
    setQueuedNotice('');

    async function loadPreview() {
      if (queuedReminder) {
        if (!cancelled) {
          setActiveQueued(queuedReminder);
          setPreview({
            title: queuedReminder.template_title || 'WhatsApp Reminder',
            text: queuedReminder.message_text || '',
            phone: queuedReminder.phone || '',
            wa_link: queuedReminder.wa_link || null,
            amount_due: queuedReminder.amount_due ?? null,
          });
          setText(queuedReminder.message_text || '');
        }
        return;
      }

      const rawInstId = context?.installment_id ?? installment?.id;
      const queue = await getReminderQueue();
      const existing = findReminderForInstallment(queue, rawInstId, templateKey);
      if (!cancelled && existing && existing.status !== 'sent') {
        setActiveQueued(existing);
      } else if (!cancelled) {
        setActiveQueued(null);
      }

      let resolvedInstId = rawInstId;
      if (isOfflineId(rawInstId)) {
        const mapped = await resolveSyncedInstallmentId(rawInstId);
        if (mapped) resolvedInstId = mapped;
      }

      const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine;
      const mustUseLocal =
        !onlineNow ||
        Boolean(installment?.has_pending_sync) ||
        isOfflineId(resolvedInstId);

      if (mustUseLocal) {
        try {
          const localRes = await buildOfflineReminderPreview({
            templateKey,
            installmentId: rawInstId,
            installment,
          });
          if (!cancelled) {
            setPreview(localRes);
            setText(existing && existing.status !== 'sent' ? existing.message_text : localRes.text);
          }
        } catch (err) {
          if (!cancelled) setError(err?.message || 'Unable to prepare reminder offline.');
        }
        return;
      }

      try {
        const res = await api.post('/message-templates/preview', {
          template_key: templateKey,
          ...context,
          installment_id: resolvedInstId,
        });
        if (!cancelled) {
          setPreview(res);
          setText(existing && existing.status !== 'sent' ? existing.message_text : res.text);
        }
      } catch (err) {
        const isRecoverable =
          err instanceof ApiError &&
          (err.status === 0 || /installment not found/i.test(err.message || ''));
        if (isRecoverable) {
          try {
            const localRes = await buildOfflineReminderPreview({
              templateKey,
              installmentId: rawInstId,
              installment,
            });
            if (!cancelled) {
              setPreview(localRes);
              setText(existing && existing.status !== 'sent' ? existing.message_text : localRes.text);
            }
            return;
          } catch (localErr) {
            if (!cancelled) setError(localErr?.message || err.message);
            return;
          }
        }
        if (!cancelled) setError(err.message);
      }
    }

    loadPreview();
    return () => {
      cancelled = true;
    };
  }, [templateKey, context, installment, queuedReminder]);

  const phoneError = preview
    ? validatePhone(preview.phone, { required: true, label: 'Phone number' })
    : null;

  async function handleCopy() {
    if (!text) return;
    try {
      await copyToClipboard(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Failed to copy message.');
    }
  }

  async function handleSaveOfflineQueue() {
    if (phoneError || !preview || !text.trim()) return;
    setBusy(true);
    setError('');
    try {
      const rawInstId = context?.installment_id ?? installment?.id ?? activeQueued?.installment_id;
      const { entry, updated } = await queueOfflineReminder({
        installmentId: rawInstId,
        memberId: memberId ?? installment?.member_id ?? preview?.installment?.member_id,
        groupTicketId: groupTicketId ?? installment?.group_ticket_id ?? preview?.installment?.group_ticket_id ?? null,
        templateKey,
        templateTitle: preview.title,
        installment: installment || preview.installment || null,
        phone: preview.phone,
        text,
        waLink: preview.wa_link,
        amountDue: preview.amount_due ?? null,
      });
      setActiveQueued(entry);
      setQueuedNotice(
        updated
          ? 'Updated pending reminder in offline queue.'
          : 'Saved to pending reminder queue. Open in WhatsApp once online.'
      );
    } catch (err) {
      setError(err?.message || 'Failed to save offline reminder.');
    } finally {
      setBusy(false);
    }
  }

  async function openWhatsApp() {
    if (phoneError || !preview?.wa_link || !isOnline) return;
    const link = updateWaLinkText(preview.wa_link, text);
    window.open(link, '_blank');

    // If this is a queued offline reminder, transition Pending -> Opened (never auto-Sent!)
    if (activeQueued) {
      const updated = await markReminderOpened(activeQueued.uuid, text);
      if (updated) setActiveQueued(updated);
      setQueuedNotice('Opened in WhatsApp. Click "Mark as Sent" after sending.');
      return;
    }

    const rawMemberId = memberId ?? installment?.member_id ?? preview?.installment?.member_id;
    const rawTicketId = groupTicketId ?? installment?.group_ticket_id ?? preview?.installment?.group_ticket_id ?? null;
    const resolvedMemberId = isOfflineId(rawMemberId) ? await resolveSyncedMemberId(rawMemberId) : rawMemberId;
    const resolvedTicketId = rawTicketId && isOfflineId(rawTicketId) ? await resolveSyncedTicketId(rawTicketId) : rawTicketId;

    if (!resolvedMemberId) {
      // Member itself is still offline-only; queue as Opened instead of failing
      const rawInstId = context?.installment_id ?? installment?.id;
      const { entry } = await queueOfflineReminder({
        installmentId: rawInstId,
        memberId: rawMemberId,
        groupTicketId: rawTicketId,
        templateKey,
        templateTitle: preview.title,
        installment: installment || preview.installment || null,
        phone: preview.phone,
        text,
        waLink: link,
        amountDue: preview.amount_due ?? null,
      });
      const opened = await markReminderOpened(entry.uuid, text);
      setActiveQueued(opened || entry);
      setQueuedNotice('Opened in WhatsApp. Customer is pending sync — mark as Sent after sync.');
      return;
    }

    api
      .post('/message-logs', {
        member_id: resolvedMemberId,
        group_ticket_id: resolvedTicketId || null,
        template_key: templateKey,
        message_text: text,
        phone: preview.phone,
      })
      .then(async () => {
        setLogged(true);
        const rawInstId = context?.installment_id ?? installment?.id;
        if (rawInstId !== undefined && rawInstId !== null) {
          await markMatchingReminderSent({ installmentId: rawInstId, templateKey });
        }
      })
      .catch(() => {});
  }

  async function handleMarkSent() {
    if (!activeQueued || !isOnline) return;
    setBusy(true);
    setError('');
    try {
      const updated = await markReminderSent(activeQueued.uuid);
      if (updated) {
        setActiveQueued(updated);
        setLogged(true);
        setQueuedNotice('');
      }
    } catch (err) {
      setError(err?.message || 'Failed to mark reminder as sent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={preview?.title || 'WhatsApp Reminder'} onClose={onClose} width={520}>
      {error && <div className="banner-error">{error}</div>}
      {!error && !preview && <div className="empty-state">Loading preview...</div>}
      {preview && (
        <div className="modal-form compact-form">
          <div className="form-fields">
            {!isOnline && (
              <div className="banner-warning">
                You are offline. Save this reminder to the pending queue or copy the message. You can open WhatsApp once online.
              </div>
            )}
            {activeQueued && (
              <div className="banner-info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>
                  Queue status:{' '}
                  <strong>
                    {activeQueued.status === 'sent'
                      ? 'Sent'
                      : activeQueued.status === 'opened'
                        ? 'Opened'
                        : 'Pending'}
                  </strong>
                </span>
              </div>
            )}
            <div className="field">
              <label>Message (editable before sending)</label>
              <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            <div className="field">
              <div style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>
                To: {preview.phone || '-'}
              </div>
              {phoneError && <div className="error">{phoneError}</div>}
            </div>
            {queuedNotice && <div className="banner-success">{queuedNotice}</div>}
            {logged && <div className="banner-success">Opened in WhatsApp and logged as Sent.</div>}
          </div>
          <div className="form-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button className="btn btn-secondary" type="button" onClick={onClose}>
              Close
            </button>
            <button className="btn btn-secondary" type="button" onClick={handleCopy} disabled={!text}>
              {copied ? 'Copied!' : 'Copy Message'}
            </button>
            {!isOnline ? (
              <button
                className="btn"
                type="button"
                onClick={handleSaveOfflineQueue}
                disabled={busy || Boolean(phoneError) || !text.trim()}
              >
                {activeQueued ? 'Update Pending Reminder' : 'Save to Pending Queue'}
              </button>
            ) : (
              <>
                <button
                  className="btn"
                  type="button"
                  onClick={openWhatsApp}
                  disabled={busy || !preview.wa_link || Boolean(phoneError)}
                >
                  Open in WhatsApp
                </button>
                {activeQueued && activeQueued.status !== 'sent' && (
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={handleMarkSent}
                    disabled={busy}
                  >
                    Mark as Sent
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
