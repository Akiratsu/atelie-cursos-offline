import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setCsrfToken } from '../api/client';
import type { AccountStats, PlatformPreferences, SessionInfo, User } from '../types';
import { isDarkTheme, THEME_PRESETS, type ThemeId } from '../utils/themes';

export interface ToastItem {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface AuthContextValue {
  loading: boolean;
  user: User | null;
  firstRun: boolean;
  stats: AccountStats;
  preferences: PlatformPreferences;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  toggleTheme: () => void;
  refreshSession: () => Promise<void>;
  login: (name: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  updateStats: (stats: AccountStats) => void;
  toasts: ToastItem[];
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  dismissToast: (id: number) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [firstRun, setFirstRun] = useState(false);
  const [stats, setStats] = useState<AccountStats>({ xp: 0, level: 1, level_progress: 0, streak: 0 });
  const [preferences, setPreferences] = useState<PlatformPreferences>({
    transcript_copy_format: 'txt',
    auto_captions: true,
    show_student_transcript: false,
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [theme, setThemeState] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('atelie-theme-preset') as ThemeId | null;
    if (saved && THEME_PRESETS.some((t) => t.id === saved)) return saved;
    const legacy = localStorage.getItem('atelie-theme');
    if (legacy === 'light') return 'light';
    return 'indigo-dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (isDarkTheme(theme)) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('atelie-theme-preset', theme);
  }, [theme]);

  const setTheme = useCallback((next: ThemeId) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      if (prev === 'light') {
        const lastDark = (localStorage.getItem('atelie-last-dark') as ThemeId | null) || 'indigo-dark';
        return lastDark !== 'light' ? lastDark : 'indigo-dark';
      }
      localStorage.setItem('atelie-last-dark', prev);
      return 'light';
    });
  }, []);

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiFetch<SessionInfo>('/api/auth/session');
      setCsrfToken(data.csrf);
      setUser(data.user);
      setFirstRun(data.first_run);
      setStats(data.stats);
      if (data.preferences) setPreferences(data.preferences);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = useCallback(async (name: string, password: string) => {
    const data = await apiFetch<{ user: User; csrf: string; stats: AccountStats }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ name, password }),
    });
    setCsrfToken(data.csrf);
    setUser(data.user);
    setFirstRun(false);
    setStats(data.stats);
  }, []);

  const logout = useCallback(async () => {
    const data = await apiFetch<{ csrf: string }>('/api/auth/logout', { method: 'POST' });
    setCsrfToken(data.csrf);
    setUser(null);
    setStats({ xp: 0, level: 1, level_progress: 0, streak: 0 });
  }, []);

  const updateStats = useCallback((next: AccountStats) => {
    setStats(next);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        firstRun,
        stats,
        preferences,
        theme,
        setTheme,
        toggleTheme,
        refreshSession,
        login,
        logout,
        updateStats,
        toasts,
        notify,
        dismissToast,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
