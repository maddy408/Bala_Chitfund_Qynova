import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useCompanySettings } from '../../context/CompanySettingsContext';
import { LanguageToggle, useLanguage } from '../../context/LanguageContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { subscribeOutboxState, syncOutbox } from '../../offline/sync';
import { warmOfflineCache } from '../../offline/warmup';
import SyncQueuePopover from '../SyncQueuePopover';
import {
  BrandPeopleIcon,
  HomeIcon,
  MembersIcon,
  GroupsIcon,
  RupeeIcon,
  GavelIcon,
  GiftIcon,
  SettingsIcon,
  LogoutIcon,
  SidebarWave,
} from '../ThemeIcons';

const NAV_ITEMS = [
  { to: '/', labelKey: 'nav.dashboard', end: true, Icon: HomeIcon },
  { to: '/members', labelKey: 'nav.members', Icon: MembersIcon },
  { to: '/groups', labelKey: 'nav.groups', Icon: GroupsIcon },
  { to: '/collections', labelKey: 'nav.collections', Icon: RupeeIcon },
  { to: '/auctions', labelKey: 'nav.auctions', Icon: GavelIcon },
  { to: '/prize-payments', labelKey: 'nav.prizePayments', Icon: GiftIcon },
  { to: '/reports', labelKey: 'nav.reportsSettings', Icon: SettingsIcon },
];

export default function AppLayout() {
  const { user, logout } = useAuth();
  const { companyName } = useCompanySettings();
  const { t } = useLanguage();
  const isOnline = useOnlineStatus();
  const location = useLocation();
  const [outboxState, setOutboxState] = useState({ entries: [], pendingCount: 0, failedCount: 0, isSyncing: false });
  const [syncPopoverOpen, setSyncPopoverOpen] = useState(false);
  const [syncToast, setSyncToast] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const shellRef = useRef(null);
  const topbarRef = useRef(null);
  const syncAnchorRef = useRef(null);
  const toastTimerRef = useRef(null);

  useEffect(() => {
    const shellEl = shellRef.current;
    const topbarEl = topbarRef.current;
    if (!shellEl || !topbarEl) return;

    const updateTopbarHeight = () => {
      shellEl.style.setProperty('--topbar-height', `${topbarEl.offsetHeight}px`);
    };

    updateTopbarHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateTopbarHeight);
      observer.observe(topbarEl);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateTopbarHeight);
    return () => window.removeEventListener('resize', updateTopbarHeight);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeOutboxState((state) => {
      setOutboxState(state);
    });
    if (isOnline) {
      syncOutbox().then(() => warmOfflineCache());
    }
    const onSynced = (e) => {
      warmOfflineCache();
      const syncedCount = e?.detail?.syncedCount || 0;
      if (syncedCount > 0) {
        setSyncToast(t('collections.outboxSynced', { count: syncedCount }));
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setSyncToast(''), 4500);
      }
    };
    const onFocusOrVisible = () => {
      if (navigator.onLine && (!document.visibilityState || document.visibilityState === 'visible')) {
        syncOutbox();
      }
    };
    window.addEventListener('chitfund:outbox-synced', onSynced);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      unsubscribe();
      window.removeEventListener('chitfund:outbox-synced', onSynced);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isOnline, t]);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setSyncPopoverOpen(false);
  }, [location.pathname]);

  return (
    <div className="app-shell" ref={shellRef}>
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-icon">
            <BrandPeopleIcon size={22} />
          </span>
          <span>{companyName}</span>
        </div>
        <nav>
          {NAV_ITEMS.map(({ to, labelKey, end, Icon }) => (
            <NavLink key={to} to={to} end={end}>
              <span className="sidebar-nav-icon">
                <Icon size={18} />
              </span>
              <span>{t(labelKey)}</span>
            </NavLink>
          ))}
        </nav>
        <SidebarWave />
      </aside>
      <div className="main-content">
        <header className="topbar" ref={topbarRef}>
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-secondary mobile-menu-btn"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={t('nav.toggleMenu')}
            >
              ☰ {t('common.menu')}
            </button>
            <span className="topbar-company">{companyName}</span>
            <span className={`status-pill ${isOnline ? 'online' : 'offline'}`}>
              <span className="status-dot" />
              {isOnline ? t('common.online') : t('common.offline')}
            </span>
            {(outboxState.pendingCount > 0 || outboxState.failedCount > 0) && (
              <div className="sync-popover-anchor" ref={syncAnchorRef}>
                {outboxState.pendingCount > 0 && (
                  <button
                    type="button"
                    className="status-pill pending sync-trigger-btn"
                    onClick={() => setSyncPopoverOpen((v) => !v)}
                    aria-expanded={syncPopoverOpen}
                    aria-haspopup="dialog"
                  >
                    <span className="status-dot" />
                    {outboxState.isSyncing
                      ? t('common.syncing')
                      : `${outboxState.pendingCount} ${t('common.pendingSync')}`}
                  </button>
                )}
                {outboxState.failedCount > 0 && (
                  <button
                    type="button"
                    className="status-pill failed sync-trigger-btn"
                    onClick={() => setSyncPopoverOpen((v) => !v)}
                    aria-expanded={syncPopoverOpen}
                    aria-haspopup="dialog"
                  >
                    <span className="status-dot" />
                    {outboxState.failedCount} {t('common.failedSync')}
                  </button>
                )}
                <SyncQueuePopover
                  open={syncPopoverOpen}
                  onClose={() => setSyncPopoverOpen(false)}
                  triggerRef={syncAnchorRef}
                  outboxState={outboxState}
                  isOnline={isOnline}
                />
              </div>
            )}
          </div>
          <div className="topbar-right">
            <LanguageToggle />
            <span className="topbar-user">
              {user?.name}{' '}
              <span className="badge">
                {user?.role === 'owner' ? t('common.owner') : user?.role === 'staff' ? t('common.staff') : user?.role}
              </span>
            </span>
            <button className="btn" onClick={logout}>
              <LogoutIcon size={15} />
              {t('common.logout')}
            </button>
          </div>
        </header>
        <main className="page">
          {syncToast && (
            <div className="sync-toast banner-success" role="status">
              <span>{syncToast}</span>
              <button
                type="button"
                className="sync-toast-close"
                onClick={() => setSyncToast('')}
                aria-label={t('common.close')}
              >
                ×
              </button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
