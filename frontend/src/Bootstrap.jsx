import { useEffect, useState } from 'react';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { CompanySettingsProvider } from './context/CompanySettingsContext.jsx';
import LicenseActivation from './pages/LicenseActivation.jsx';
import OwnerSetup from './pages/OwnerSetup.jsx';
import { API_URL } from './config.js';
import { useLanguage } from './context/LanguageContext.jsx';

// Sequential gate, checked once on startup: license activation, then first-run
// owner creation, then (and only then) the normal authenticated application.
export default function Bootstrap() {
  const { t } = useLanguage();
  const [stage, setStage] = useState('checking'); // checking | license | owner-setup | ready
  const [error, setError] = useState(false);

  async function check() {
    try {
      const statusRes = await fetch(`${API_URL}/license/status`).then((r) => r.json());
      if (!statusRes.data.activated) {
        localStorage.removeItem('chitfund_bootstrap_ready');
        setStage('license');
        return;
      }
      const setupRes = await fetch(`${API_URL}/setup/status`).then((r) => r.json());
      if (setupRes.data.needs_owner_setup) {
        localStorage.removeItem('chitfund_bootstrap_ready');
        setStage('owner-setup');
      } else {
        localStorage.setItem('chitfund_bootstrap_ready', '1');
        setStage('ready');
      }
    } catch {
      if (localStorage.getItem('chitfund_bootstrap_ready') === '1') {
        setStage('ready');
      } else {
        setError(true);
      }
    }
  }

  useEffect(() => {
    check();
  }, []);

  if (error) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <h1>{t('auth.connectionProblem')}</h1>
          <div className="banner-error">{t('auth.connectionError')}</div>
        </div>
      </div>
    );
  }

  if (stage === 'checking') {
    return <div className="empty-state" style={{ marginTop: 100 }}>{t('common.loading')}</div>;
  }

  if (stage === 'license') {
    return <LicenseActivation onActivated={check} />;
  }

  if (stage === 'owner-setup') {
    return <OwnerSetup onDone={check} />;
  }

  return (
    <AuthProvider>
      <CompanySettingsProvider>
        <App />
      </CompanySettingsProvider>
    </AuthProvider>
  );
}
