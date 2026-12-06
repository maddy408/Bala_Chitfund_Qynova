import { formatDate } from '../utils/format';
import { useLanguage } from '../context/LanguageContext';

export default function CachedDataBanner({ fromCache, cachedAt }) {
  const { t } = useLanguage();
  if (!fromCache) return null;

  let timeStr = '';
  if (cachedAt) {
    const d = new Date(cachedAt);
    if (!Number.isNaN(d.getTime())) {
      timeStr = `${formatDate(d.toISOString().slice(0, 10))} ${d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })}`;
    }
  }

  return (
    <div className="banner-warning cache-indicator-banner" role="status">
      {timeStr ? t('common.cachedBanner', { time: timeStr }) : t('common.cachedBannerUnknown')}
    </div>
  );
}
