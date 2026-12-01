export default function SectionCard({ id, title, description, icon: Icon, action, children }) {
  return (
    <section id={id} className="card card-section settings-section" aria-labelledby={`${id}-heading`}>
      <div className="card-header-bar">
        <div className="card-header-bar-title">
          {Icon && (
            <span className="card-header-bar-badge" aria-hidden="true">
              <Icon size={16} />
            </span>
          )}
          <div className="card-header-bar-text">
            <h3 id={`${id}-heading`}>{title}</h3>
            {description && <p className="card-header-subtitle">{description}</p>}
          </div>
        </div>
        {action && <div>{action}</div>}
      </div>
      <div className="card-section-body">{children}</div>
    </section>
  );
}
