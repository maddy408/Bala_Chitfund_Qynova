import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useCompanySettings } from '../context/CompanySettingsContext';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate } from '../utils/format';
import { applyOutboxToDashboard, getActiveOutboxEntries } from '../offline/overlay';
import { ChevronRightIcon } from '../components/ActionIcons';
import {
  BarChartIcon,
  CalendarIcon,
  GavelIcon,
  GroupsIcon,
  MembersIcon,
  RefreshIcon,
  RupeeIcon,
  TicketIcon,
} from '../components/ThemeIcons';

export default function Dashboard() {
  const { companyName } = useCompanySettings();
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');

  const loadSummary = useCallback(() => {
    api
      .get('/dashboard/summary')
      .then(async (res) => {
        const activeOutbox = await getActiveOutboxEntries();
        setSummary(applyOutboxToDashboard(res, activeOutbox));
        setError('');
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Failed to load dashboard'));
  }, []);

  useEffect(() => {
    loadSummary();
    const onChanged = () => loadSummary();
    window.addEventListener('chitfund:data-changed', onChanged);
    window.addEventListener('chitfund:outbox-synced', onChanged);
    return () => {
      window.removeEventListener('chitfund:data-changed', onChanged);
      window.removeEventListener('chitfund:outbox-synced', onChanged);
    };
  }, [loadSummary]);

  if (error) {
    return <div className="banner-error">{error}</div>;
  }

  if (!summary) {
    return <div className="empty-state">Loading dashboard...</div>;
  }

  const now = new Date();
  const todayStr = toLocalDateStr(now);
  const monthStartStr = toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEndStr = toLocalDateStr(new Date(now.getFullYear(), now.getMonth() + 1, 0));

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <BarChartIcon size={18} />
          </span>
          <h2>
            Dashboard <span className="badge">{companyName}</span>
          </h2>
        </div>
      </div>

      <div className="stat-grid dashboard-stat-grid">
        <StatCard
          label="Chit Groups"
          value={summary.groups.total}
          sub={`${summary.groups.active} active`}
          accent="sky"
          Icon={GroupsIcon}
          to="/groups"
        />
        <StatCard
          label="Members"
          value={summary.members.total}
          accent="mint"
          Icon={MembersIcon}
          to="/members"
        />
        <StatCard
          label="Tickets"
          value={summary.tickets.total}
          sub={`${summary.tickets.active} active · ${summary.tickets.won} won`}
          accent="amber"
          Icon={TicketIcon}
          to="/groups"
        />
        <StatCard
          label="Collected Today"
          value={formatCurrency(summary.collections.today)}
          accent="purple"
          Icon={RupeeIcon}
          to={`/collections?tab=history&pay_payment_type=collection&pay_from_date=${todayStr}&pay_to_date=${todayStr}`}
        />
        <StatCard
          label="Collected This Month"
          value={formatCurrency(summary.collections.this_month)}
          accent="lime"
          Icon={RupeeIcon}
          to={`/collections?tab=history&pay_payment_type=collection&pay_from_date=${monthStartStr}&pay_to_date=${monthEndStr}`}
        />
        <StatCard
          label="Outstanding Dues"
          value={formatCurrency(summary.outstanding_dues)}
          accent="purple"
          Icon={RupeeIcon}
          to="/collections?tab=unpaid&due_status=unpaid"
        />
      </div>

      <div className="grid-2">
        <div className="card card-section">
          <div className="card-header-bar">
            <div className="card-header-bar-title">
              <GavelIcon size={18} />
              <h3>Upcoming Auctions</h3>
            </div>
            <span className="card-header-bar-badge" aria-hidden="true">
              <CalendarIcon size={15} />
            </span>
          </div>
          <div className="card-section-body">
            {summary.upcoming_auctions.length === 0 ? (
              <div className="empty-state">No auctions scheduled.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Group</th>
                      <th>Date</th>
                      <th>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.upcoming_auctions.map((a) => (
                      <tr key={a.id}>
                        <td>{a.group_name} ({a.group_code})</td>
                        <td>{formatDate(a.auction_date)}</td>
                        <td>{a.auction_type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="card card-section">
          <div className="card-header-bar">
            <div className="card-header-bar-title">
              <RefreshIcon size={18} />
              <h3>Recent Transactions</h3>
            </div>
          </div>
          <div className="card-section-body">
            {summary.recent_transactions.length === 0 ? (
              <div className="empty-state">No transactions yet.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Amount</th>
                      <th>Mode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.recent_transactions.map((t) => (
                      <tr key={t.id}>
                        <td>{t.member_name}</td>
                        <td>{t.payment_type === 'refund' ? `-${formatCurrency(t.amount)}` : formatCurrency(t.amount)}</td>
                        <td>{t.payment_mode}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function toLocalDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function StatCard({ label, value, sub, accent = 'purple', Icon, to }) {
  const content = (
    <>
      {Icon && (
        <span className={`stat-icon accent-${accent}`}>
          <Icon size={22} />
        </span>
      )}
      <div className="stat-body">
        <div className="stat-label-row">
          <div className="stat-label">{label}</div>
          {to && (
            <span className="stat-card-arrow" aria-hidden="true">
              <ChevronRightIcon size={13} />
            </span>
          )}
        </div>
        <div className="stat-value">{value}</div>
        {sub && <div className="stat-sub">{sub}</div>}
      </div>
    </>
  );

  if (to) {
    return (
      <Link
        to={to}
        className={`card stat-card stat-card-link has-icon accent-${accent}`}
        onClick={(e) => {
          const interactive = e.target.closest('button, a');
          if (interactive && interactive !== e.currentTarget) {
            e.preventDefault();
          }
        }}
      >
        {content}
      </Link>
    );
  }

  return (
    <div className={`card stat-card has-icon accent-${accent}`}>
      {content}
    </div>
  );
}
