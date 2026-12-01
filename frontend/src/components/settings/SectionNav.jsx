export default function SectionNav({ sections, activeKey, onSelect }) {
  function handleKeyDown(e, index) {
    if (sections.length <= 1) return;
    let nextIndex = null;
    if (e.key === 'ArrowRight') {
      nextIndex = (index + 1) % sections.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + sections.length) % sections.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = sections.length - 1;
    }
    if (nextIndex === null) return;
    e.preventDefault();
    const nextSection = sections[nextIndex];
    onSelect(nextSection.key);
    const nextBtn = document.getElementById(`tab-${nextSection.key}`);
    if (nextBtn) nextBtn.focus();
  }

  return (
    <nav className="section-nav-bar" aria-label="Reports and settings sections">
      <div className="section-nav-list" role="tablist" aria-label="Reports and settings topics">
        {sections.map(({ key, id, label, icon: Icon }, index) => {
          const isActive = activeKey === key;
          return (
            <button
              key={key}
              id={`tab-${key}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`${id}-panel`}
              className={`section-nav-pill${isActive ? ' active' : ''}`}
              onClick={() => onSelect(key)}
              onKeyDown={(e) => handleKeyDown(e, index)}
            >
              {Icon && <Icon size={15} aria-hidden="true" />}
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
