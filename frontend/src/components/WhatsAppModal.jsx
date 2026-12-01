import { useEffect, useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';
import { validatePhone } from '../utils/validation';

export default function WhatsAppModal({ templateKey, context, memberId, groupTicketId, onClose }) {
  const [preview, setPreview] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [logged, setLogged] = useState(false);

  useEffect(() => {
    api
      .post('/message-templates/preview', { template_key: templateKey, ...context })
      .then((res) => {
        setPreview(res);
        setText(res.text);
      })
      .catch((err) => setError(err.message));
  }, [templateKey, context]);

  const phoneError = preview ? validatePhone(preview.phone, { required: true, label: 'Phone number' }) : null;

  function openWhatsApp() {
    if (phoneError || !preview?.wa_link) return;
    const link = preview.wa_link.replace(/text=.*/, `text=${encodeURIComponent(text)}`);
    window.open(link, '_blank');
    api
      .post('/message-logs', {
        member_id: memberId,
        group_ticket_id: groupTicketId || null,
        template_key: templateKey,
        message_text: text,
        phone: preview.phone,
      })
      .then(() => setLogged(true))
      .catch(() => {});
  }

  return (
    <Modal title={preview?.title || 'WhatsApp Reminder'} onClose={onClose} width={500}>
      {error && <div className="banner-error">{error}</div>}
      {!error && !preview && <div className="empty-state">Loading preview...</div>}
      {preview && (
        <div className="modal-form compact-form">
          <div className="form-fields">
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
            {logged && <div className="banner-success">Opened in WhatsApp and logged.</div>}
          </div>
          <div className="form-actions">
            <button className="btn btn-secondary" type="button" onClick={onClose}>
              Cancel
            </button>
            <button className="btn" type="button" onClick={openWhatsApp} disabled={!preview.wa_link || Boolean(phoneError)}>
              Open in WhatsApp
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
