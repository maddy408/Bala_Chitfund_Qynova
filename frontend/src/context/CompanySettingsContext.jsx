import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
import { cachePut } from '../offline/db';
import { useAuth } from './AuthContext';

export const DEFAULT_COMPANY_NAME = 'Chit Fund Manager';
const COMPANY_NAME_STORAGE_KEY = 'chitfund_company_name';

export function resolveCompanyName(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return DEFAULT_COMPANY_NAME;
}

function readStoredCompanyName() {
  try {
    return resolveCompanyName(localStorage.getItem(COMPANY_NAME_STORAGE_KEY));
  } catch {
    return DEFAULT_COMPANY_NAME;
  }
}

function writeStoredCompanyName(name) {
  try {
    localStorage.setItem(COMPANY_NAME_STORAGE_KEY, name);
  } catch {
    // Ignore storage errors (e.g. restricted contexts).
  }
}

const CompanySettingsContext = createContext(null);

export function CompanySettingsProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const [settings, setSettings] = useState(null);
  const [companyName, setCompanyName] = useState(readStoredCompanyName);
  const [loading, setLoading] = useState(true);

  const applyCompanyName = useCallback((rawName) => {
    const resolved = resolveCompanyName(rawName);
    setCompanyName(resolved);
    writeStoredCompanyName(resolved);
    return resolved;
  }, []);

  const refreshSettings = useCallback(async () => {
    setLoading(true);
    try {
      if (user) {
        const data = await api.get('/settings');
        setSettings(data || {});
        applyCompanyName(data?.company_name);
        return data;
      }
      setSettings(null);
      const data = await api.get('/settings/public');
      applyCompanyName(data?.company_name);
      return data;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, [user, applyCompanyName]);

  useEffect(() => {
    if (authLoading) return;
    refreshSettings();
  }, [authLoading, refreshSettings]);

  useEffect(() => {
    document.title = companyName;
  }, [companyName]);

  const updateSettings = useCallback(
    async (payload) => {
      const saved = await api.put('/settings', payload);
      const nextSettings = { ...(settings || {}), ...payload, ...(saved || {}) };
      setSettings(nextSettings);
      const resolvedName = applyCompanyName(nextSettings.company_name);
      await Promise.all([
        cachePut('/settings', nextSettings),
        cachePut('/settings/public', { company_name: resolvedName }),
      ]);
      return nextSettings;
    },
    [settings, applyCompanyName]
  );

  return (
    <CompanySettingsContext.Provider
      value={{
        settings,
        companyName,
        loading,
        refreshSettings,
        updateSettings,
      }}
    >
      {children}
    </CompanySettingsContext.Provider>
  );
}

export function useCompanySettings() {
  const ctx = useContext(CompanySettingsContext);
  if (!ctx) {
    throw new Error('useCompanySettings must be used within CompanySettingsProvider');
  }
  return ctx;
}
