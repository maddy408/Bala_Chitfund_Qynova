import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { translations } from '../i18n/translations';

const LANG_STORAGE_KEY = 'chitfund_lang';

function readInitialLang() {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'ta' ? 'ta' : 'en';
  } catch {
    return 'en';
  }
}

export function getCurrentLang() {
  return readInitialLang();
}

function lookupPath(obj, path) {
  if (!obj || !path) return undefined;
  return path.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

export function translate(lang, key, params = {}) {
  const dict = translations[lang] || translations.en;
  let template = lookupPath(dict, key);
  if (template === undefined) {
    template = lookupPath(translations.en, key);
  }
  if (typeof template !== 'string') {
    return key;
  }
  return template.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : `{${k}}`));
}

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(readInitialLang);

  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors in restricted environments
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLang = useCallback((next) => {
    setLangState(next === 'ta' ? 'ta' : 'en');
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => (prev === 'ta' ? 'en' : 'ta'));
  }, []);

  const t = useCallback((key, params) => translate(lang, key, params), [lang]);

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: readInitialLang(),
      setLang: () => {},
      toggleLang: () => {},
      t: (key, params) => translate(readInitialLang(), key, params),
    };
  }
  return ctx;
}

export function LanguageToggle({ className = '' }) {
  const { lang, setLang, t } = useLanguage();
  return (
    <div
      className={`lang-toggle ${className}`.trim()}
      role="group"
      aria-label={t('nav.language')}
    >
      <button
        type="button"
        className={`lang-toggle-btn ${lang === 'en' ? 'active' : ''}`}
        onClick={() => setLang('en')}
        aria-pressed={lang === 'en'}
      >
        EN
      </button>
      <button
        type="button"
        className={`lang-toggle-btn ${lang === 'ta' ? 'active' : ''}`}
        onClick={() => setLang('ta')}
        aria-pressed={lang === 'ta'}
      >
        தமிழ்
      </button>
    </div>
  );
}
