import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EyeIcon, EyeOffIcon } from '../components/ActionIcons';
import { useAuth } from '../context/AuthContext';
import { useCompanySettings } from '../context/CompanySettingsContext';
import { LanguageToggle, useLanguage } from '../context/LanguageContext';

export default function Login() {
  const { login } = useAuth();
  const { companyName } = useCompanySettings();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const passwordInputRef = useRef(null);
  const [form, setForm] = useState({ username: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function handleUsernameKeyDown(e) {
    if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
      e.preventDefault();
      passwordInputRef.current?.focus();
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(form.username, form.password);
      navigate('/');
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card login-form" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <h1 style={{ margin: 0 }}>{companyName}</h1>
          <LanguageToggle />
        </div>
        <p className="subtitle">{t('auth.loginSubtitle')}</p>

        {error && <div className="banner-error">{error}</div>}

        <div className="field">
          <label htmlFor="username">{t('auth.username')}</label>
          <input
            id="username"
            autoFocus
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            onKeyDown={handleUsernameKeyDown}
          />
        </div>

        <div className="field">
          <label htmlFor="password">{t('auth.password')}</label>
          <div className="password-input-wrap">
            <input
              id="password"
              ref={passwordInputRef}
              type={showPassword ? 'text' : 'password'}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <button
              type="button"
              className="password-toggle-btn"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
            </button>
          </div>
        </div>

        <button className="btn btn-block" type="submit" disabled={submitting}>
          {submitting ? t('auth.signingIn') : t('auth.signIn')}
        </button>
      </form>
    </div>
  );
}
