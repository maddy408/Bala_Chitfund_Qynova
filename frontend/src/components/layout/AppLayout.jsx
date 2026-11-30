import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { subscribePendingCount, syncOutbox } from '../../offline/sync';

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
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribePendingCount(setPendingCount);
    if (isOnline) syncOutbox();
    return unsubscribe;
  }, [isOnline]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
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
          <span className={`status-pill ${isOnline ? '' : 'offline'}`}>
            {isOnline ? 'Online' : 'Offline'}
          </span>
          {pendingCount > 0 && (
            <span className="status-pill offline" style={{ marginLeft: 8 }}>
              {pendingCount} Pending Sync
            </span>
          )}
          <div>
            <span style={{ marginRight: 16 }}>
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
