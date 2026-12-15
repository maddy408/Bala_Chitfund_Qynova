import { useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  BankIcon,
  BarChartIcon,
  BuildingIcon,
  DatabaseIcon,
  MembersIcon,
  MessageSquareIcon,
  SettingsIcon,
  ShieldKeyIcon,
} from '../components/ThemeIcons';
import SectionNav from '../components/settings/SectionNav';
import ReportsSection from '../components/settings/ReportsSection';
import CompanySettingsSection from '../components/settings/CompanySettingsSection';
import BankDetailsSection from '../components/settings/BankDetailsSection';
import StaffSection from '../components/settings/StaffSection';
import WhatsAppTemplatesSection from '../components/settings/WhatsAppTemplatesSection';
import LicenseSection from '../components/settings/LicenseSection';
import BackupSection from '../components/settings/BackupSection';

const ALL_SECTIONS = [
  { key: 'reports', id: 'section-reports', labelKey: 'settings.reports', icon: BarChartIcon, ownerOnly: false },
  { key: 'company', id: 'section-company', labelKey: 'settings.company', icon: BuildingIcon, ownerOnly: true },
  { key: 'bank', id: 'section-bank', labelKey: 'settings.bankDetails', icon: BankIcon, ownerOnly: true },
  { key: 'staff', id: 'section-staff', labelKey: 'settings.staff', icon: MembersIcon, ownerOnly: true },
  { key: 'whatsapp', id: 'section-whatsapp', labelKey: 'settings.whatsappTemplates', icon: MessageSquareIcon, ownerOnly: false },
  { key: 'license', id: 'section-license', labelKey: 'settings.license', icon: ShieldKeyIcon, ownerOnly: true },
  { key: 'backup', id: 'section-backup', labelKey: 'settings.backup', icon: DatabaseIcon, ownerOnly: true },
];

export default function Settings() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const isOwner = user.role === 'owner';
  const [searchParams, setSearchParams] = useSearchParams();
  const { tab: routeTab } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const sections = useMemo(
    () =>
      ALL_SECTIONS.filter((section) => !section.ownerOnly || isOwner).map((section) => ({
        ...section,
        label: t(section.labelKey),
      })),
    [isOwner, t]
  );

  const hashTab = location.hash ? location.hash.slice(1) : '';
  const requestedTab = (searchParams.get('tab') || routeTab || hashTab || '').trim().toLowerCase();

  const activeSection = useMemo(() => {
    if (requestedTab) {
      const matched = sections.find(
        (section) => section.key === requestedTab || section.id === requestedTab
      );
      if (matched) return matched;
    }
    return sections[0];
  }, [requestedTab, sections]);

  const prevKeyRef = useRef(activeSection.key);
  useEffect(() => {
    if (prevKeyRef.current !== activeSection.key) {
      prevKeyRef.current = activeSection.key;
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeSection.key]);

  useEffect(() => {
    if (requestedTab && activeSection.key !== requestedTab && activeSection.id !== requestedTab) {
      navigate(`/reports?tab=${encodeURIComponent(activeSection.key)}`, { replace: true });
    }
  }, [requestedTab, activeSection, navigate]);

  function handleSelectSection(key) {
    if (key === activeSection.key && searchParams.get('tab') === key && !routeTab) {
      return;
    }
    if (routeTab) {
      navigate(`/reports?tab=${encodeURIComponent(key)}`);
      return;
    }
    setSearchParams({ tab: key });
  }

  function renderActiveSection() {
    switch (activeSection.key) {
      case 'reports':
        return <ReportsSection />;
      case 'company':
        return isOwner ? <CompanySettingsSection /> : null;
      case 'bank':
        return isOwner ? <BankDetailsSection /> : null;
      case 'staff':
        return isOwner ? <StaffSection /> : null;
      case 'whatsapp':
        return <WhatsAppTemplatesSection canEdit={isOwner} />;
      case 'license':
        return isOwner ? <LicenseSection /> : null;
      case 'backup':
        return isOwner ? <BackupSection /> : null;
      default:
        return <ReportsSection />;
    }
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-header-title">
          <span className="page-header-icon">
            <SettingsIcon size={18} />
          </span>
          <div>
            <h2>{t('settings.title')}</h2>
            <p className="page-header-subtitle">
              {t('settings.subtitle')}
            </p>
          </div>
        </div>
      </div>

      <SectionNav
        sections={sections}
        activeKey={activeSection.key}
        onSelect={handleSelectSection}
      />

      <div
        className="settings-section-panel"
        role="tabpanel"
        id={`${activeSection.id}-panel`}
        aria-labelledby={`tab-${activeSection.key}`}
      >
        {renderActiveSection()}
      </div>
    </div>
  );
}
