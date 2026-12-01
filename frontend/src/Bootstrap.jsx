import { useEffect, useState } from 'react';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { CompanySettingsProvider } from './context/CompanySettingsContext.jsx';
import LicenseActivation from './pages/LicenseActivation.jsx';
import OwnerSetup from './pages/OwnerSetup.jsx';
import { API_URL } from './config.js';

// Sequential gate, checked once on startup: license activation, then first-run
// owner creation, then (and only then) the normal authenticated application.
export default function Bootstrap() {
  const [stage, setStage] = useState('checking'); // checking | license | owner-setup | ready
  const [error, setError] = useState('');

  async function check() {
    try {
      const statusRes = await fetch(`${API_URL}/license/status`).then((r) => r.json());
      if (!statusRes.data.activated) {
        setStage('license');
        return;
      }
      const setupRes = await fetch(`${API_URL}/setup/status`).then((r) => r.json());
      setStage(setupRes.data.needs_owner_setup ? 'owner-setup' : 'ready');
    } catch {
      setError('Could not reach the local application backend. If this persists, restart the application.');
    }
  }

  useEffect(() => {
    check();
  }, []);

  if (error) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <h1>Connection Problem</h1>
          <div className="banner-error">{error}</div>
        </div>
      </div>
    );
  }

  if (stage === 'checking') {
    return <div className="empty-state" style={{ marginTop: 100 }}>Loading...</div>;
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
