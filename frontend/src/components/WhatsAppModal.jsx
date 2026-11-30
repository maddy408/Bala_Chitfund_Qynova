import { useEffect, useState } from 'react';
import Modal from './Modal';
import { api } from '../services/api';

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

  function openWhatsApp() {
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
    <Modal title="WhatsApp Reminder" onClose={onClose} width={480}>
      {error && <div className="banner-error">{error}</div>}
      {!error && !preview && <div className="empty-state">Loading preview...</div>}
      {preview && (
        <>
          <div className="field">
            <label>Message (editable before sending)</label>
            <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div style={{ fontSize: 13, color: 'var(--color-muted)', marginBottom: 12 }}>
            To: {preview.phone}
          </div>
          {logged && <div className="banner-error" style={{ background: '#e8f5e9', color: 'var(--color-success)' }}>Opened in WhatsApp and logged.</div>}
          <button className="btn btn-block" onClick={openWhatsApp} disabled={!preview.wa_link}>
            Open in WhatsApp
          </button>
        </>
      )}
    </Modal>
  );
}
