export default function SectionCard({ id, title, ariaLabel, children }) {
  return (
    <section
      id={id}
      className="card card-section settings-section"
      aria-label={ariaLabel || title}
    >
      <div className="card-section-body">{children}</div>
    </section>
  );
}
