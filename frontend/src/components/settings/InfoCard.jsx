export default function InfoCard({ label, value, sub, mono = false, badge }) {
  return (
    <div className="info-tile">
      <div className="info-tile-label">{label}</div>
      <div className={`info-tile-value${mono ? ' mono' : ''}`}>
        {badge || value}
      </div>
      {sub && <div className="info-tile-sub">{sub}</div>}
    </div>
  );
}
