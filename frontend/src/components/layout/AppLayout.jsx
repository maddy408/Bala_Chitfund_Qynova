import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { subscribeOutboxState, syncOutbox } from '../../offline/sync';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/members', label: 'Members' },
  { to: '/groups', label: 'Chit Groups' },
  { to: '/collections', label: 'Collections' },
  { to: '/auctions', label: 'Auctions' },
  { to: '/prize-payments', label: 'Prize Payments' },
  { to: '/reports', label: 'Reports & Settings' },
];

export default function AppLayout() {
  const { user, logout } = useAuth();
  const isOnline = useOnlineStatus();
  const location = useLocation();
  const [outboxState, setOutboxState] = useState({ pendingCount: 0, failedCount: 0 });
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeOutboxState(({ pendingCount, failedCount }) => {
      setOutboxState({ pendingCount, failedCount });
    });
    if (isOnline) syncOutbox();
    return unsubscribe;
  }, [isOnline]);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  return (
    <div className="app-shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">Chit Fund Manager</div>
        <nav>
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="main-content">
        <header className="topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary mobile-menu-btn"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
            >
              ☰ Menu
            </button>
            <span className={`status-pill ${isOnline ? '' : 'offline'}`}>
              {isOnline ? 'Online' : 'Offline'}
            </span>
            {outboxState.pendingCount > 0 && (
              <Link to="/collections" className="status-pill pending">
                {outboxState.pendingCount} Pending Sync
              </Link>
            )}
            {outboxState.failedCount > 0 && (
              <Link to="/collections" className="status-pill offline">
                {outboxState.failedCount} Failed / Needs Attention
              </Link>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span>
              {user?.name} <span className="badge">{user?.role}</span>
            </span>
            <button className="btn btn-secondary" onClick={logout}>
              Logout
            </button>
          </div>
        </header>
        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
