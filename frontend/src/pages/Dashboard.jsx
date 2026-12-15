import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCompanySettings } from '../context/CompanySettingsContext';
import { useLanguage } from '../context/LanguageContext';
import { api, ApiError } from '../services/api';
import { formatCurrency, formatDate, formatPaymentMode } from '../utils/format';
import { applyOutboxToDashboard, getActiveOutboxEntries } from '../offline/overlay';
import { ChevronRightIcon } from '../components/ActionIcons';
import CollectionSummarySection from '../components/CollectionSummarySection';
import {
  BarChartIcon,
  GavelIcon,
  GiftIcon,
  GroupsIcon,
  MembersIcon,
  RefreshIcon,
  RupeeIcon,
  TicketIcon,
} from '../components/ThemeIcons';

export default function Dashboard() {
  const { companyName } = useCompanySettings();
  const { t } = useLanguage();
  const navigate = useNavigate();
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
      .catch((err) => setError(err instanceof ApiError ? err.message : t('dashboard.loadFailed')));
  }, [t]);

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
    return <div className="empty-state">{t('dashboard.loading')}</div>;
  }

  const totalChitAmount = summary.total_chit_amount ?? 0;
  const distributedAmount = summary.distributed_amount ?? 0;
  const collectedAmount = summary.collected_amount ?? 0;
  const pendingAmount = summary.pending_amount ?? summary.outstanding_dues ?? 0;
  const upcomingAuctions = (summary.upcoming_auctions || []).slice(0, 3);
  const recentTransactions = (summary.recent_transactions || []).slice(0, 3);

  return (
    <div className="dashboard-page">
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <BarChartIcon size={18} />
          </span>
          <h2>
            {t('dashboard.title')} <span className="badge">{companyName}</span>
          </h2>
        </div>
      </div>

      <div className="dashboard-finance-grid">
        <FinanceCard
          variant="chit"
          label={t('dashboard.totalChitAmount')}
          value={formatCurrency(totalChitAmount)}
          sub={t('dashboard.totalChitSub', { count: summary.groups.active })}
          Icon={GroupsIcon}
          to="/groups"
        />
        <FinanceCard
          variant="distributed"
          label={t('dashboard.distributedAmount')}
          value={formatCurrency(distributedAmount)}
          sub={t('dashboard.distributedSub')}
          Icon={GiftIcon}
          to="/prize-payments"
        />
        <FinanceCard
          variant="collected"
          label={t('dashboard.collectedAmount')}
          value={formatCurrency(collectedAmount)}
          sub={t('dashboard.collectedSub', { today: formatCurrency(summary.collections?.today || 0) })}
          Icon={RupeeIcon}
          to="/collections?tab=installments&due_status=collected"
        />
        <FinanceCard
          variant="pending"
          label={t('dashboard.pendingAmount')}
          value={formatCurrency(pendingAmount)}
          sub={t('dashboard.pendingSub')}
          Icon={RupeeIcon}
          to="/collections?tab=unpaid&due_status=unpaid"
        />
      </div>

      <CollectionSummarySection />

      <div className="stat-grid dashboard-overview-grid">
        <StatCard
          label={t('dashboard.chitGroups')}
          value={summary.groups.total}
          sub={
            summary.groups.completed > 0
              ? `${t('dashboard.chitGroupsSub', { count: summary.groups.active })} · ${summary.groups.completed} completed`
              : t('dashboard.chitGroupsSub', { count: summary.groups.active })
          }
          accent="sky"
          Icon={GroupsIcon}
          to="/groups"
        />
        <StatCard
          label={t('dashboard.members')}
          value={summary.members.total}
          sub={t('dashboard.membersSub')}
          accent="mint"
          Icon={MembersIcon}
          to="/members"
        />
        <StatCard
          label={t('dashboard.tickets')}
          value={summary.tickets.total}
          sub={t('dashboard.ticketsSub', { active: summary.tickets.active, won: summary.tickets.won })}
          accent="amber"
          Icon={TicketIcon}
          to="/groups"
        />
      </div>

      <div className="grid-2 dashboard-tables-grid">
        <div className={upcomingAuctions.length === 0 ? 'card card-section upcoming-auctions-empty' : 'card card-section'}>
          <div className="card-header-bar">
            <div className="card-header-bar-title">
              <GavelIcon size={17} />
              <h3>{t('dashboard.upcomingAuctions')}</h3>
            </div>
            <Link to="/auctions" className="card-header-view-all">
              <span>{t('dashboard.viewAll')}</span>
              <ChevronRightIcon size={14} />
            </Link>
          </div>
          <div className="card-section-body">
            {upcomingAuctions.length === 0 ? (
              <div className="empty-state">{t('dashboard.noAuctions')}</div>
            ) : (
              <div className="table-wrap dashboard-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('common.sno')}</th>
                      <th>{t('dashboard.group')}</th>
                      <th>{t('common.date')}</th>
                      <th>{t('dashboard.type')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {upcomingAuctions.map((a, idx) => (
                      <tr
                        key={a.id}
                        className="clickable-row"
                        tabIndex={0}
                        onClick={() => navigate(`/auctions/${a.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            navigate(`/auctions/${a.id}`);
                          }
                        }}
                      >
                        <td>{idx + 1}</td>
                        <td>{a.group_name} ({a.group_code})</td>
                        <td>{formatDate(a.auction_date)}</td>
                        <td>
                          {a.auction_type === 'physical'
                            ? t('dashboard.physical')
                            : a.auction_type === 'online'
                              ? t('dashboard.onlineAuction')
                              : a.auction_type}
                        </td>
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
              <RefreshIcon size={17} />
              <h3>{t('dashboard.recentTransactions')}</h3>
            </div>
            <Link to="/collections?view=history" className="card-header-view-all">
              <span>{t('dashboard.viewAll')}</span>
              <ChevronRightIcon size={14} />
            </Link>
          </div>
          <div className="card-section-body">
            {recentTransactions.length === 0 ? (
              <div className="empty-state">{t('dashboard.noTransactions')}</div>
            ) : (
              <div className="table-wrap dashboard-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('common.sno')}</th>
                      <th>{t('dashboard.member')}</th>
                      <th>{t('common.amount')}</th>
                      <th>{t('common.mode')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentTransactions.map((tx, idx) => (
                      <tr key={tx.id}>
                        <td>{idx + 1}</td>
                        <td>
                          {tx.member_name}{' '}
                          {tx.is_offline && (
                            <span className="badge badge-warning">{t('dashboard.pendingSyncTag')}</span>
                          )}
                        </td>
                        <td>
                          {tx.payment_type === 'refund'
                            ? `-${formatCurrency(tx.amount)}`
                            : formatCurrency(tx.amount)}
                        </td>
                        <td>{formatPaymentMode(tx.payment_mode, t)}</td>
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

function FinanceCard({ variant, label, value, sub, Icon, to }) {
  return (
    <Link to={to} className={`finance-card finance-card-${variant}`}>
      {Icon && (
        <span className="finance-card-icon">
          <Icon size={22} />
        </span>
      )}
      <div className="finance-card-body">
        <div className="finance-card-label-row">
          <span className="finance-card-label">{label}</span>
          <span className="finance-card-arrow" aria-hidden="true">
            <ChevronRightIcon size={14} />
          </span>
        </div>
        <div className="finance-card-value">{value}</div>
        {sub && <div className="finance-card-sub">{sub}</div>}
      </div>
    </Link>
  );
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
