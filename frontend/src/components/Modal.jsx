export default function Modal({ title, onClose, children, width = 520, className = '' }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`card modal-card ${className}`.trim()}
        style={{ width }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3>{title}</h3>
          <button className="modal-close-btn" onClick={onClose} type="button">
            Close
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
