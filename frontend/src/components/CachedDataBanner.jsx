import { formatDate } from '../utils/format';

export default function CachedDataBanner({ fromCache, cachedAt }) {
  if (!fromCache) return null;

  let syncedLabel = '';
  if (cachedAt) {
    const d = new Date(cachedAt);
    if (!Number.isNaN(d.getTime())) {
      syncedLabel = ` (cached ${formatDate(d.toISOString().slice(0, 10))} ${d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })})`;
    }
  }

  return (
    <div className="banner-warning cache-indicator-banner" role="status">
      <strong>Offline Cached View{syncedLabel}:</strong> Showing previously synced records stored on this device. Uncached pages, searches, or filters require an internet connection.
    </div>
  );
}
