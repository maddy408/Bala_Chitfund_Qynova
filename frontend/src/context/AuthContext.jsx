import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, ApiError, getToken, setToken } from '../services/api';
import { cacheClear } from '../offline/db';

const AuthContext = createContext(null);
const USER_STORAGE_KEY = 'chitfund_user';

function readStoredUser() {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStoredUser(user) {
  try {
    if (user) {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(USER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      writeStoredUser(null);
      setLoading(false);
      return;
    }
    api
      .get('/auth/me')
      .then((u) => {
        setUser(u);
        writeStoredUser(u);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          setToken(null);
          writeStoredUser(null);
          return;
        }
        const stored = readStoredUser();
        if (stored) {
          setUser(stored);
        } else {
          setToken(null);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username, password) => {
    const result = await api.post('/auth/login', { username, password });
    setToken(result.token);
    setUser(result.user);
    writeStoredUser(result.user);
    return result.user;
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    writeStoredUser(null);
    cacheClear();
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
