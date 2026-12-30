'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiFetch, setAccessToken, refreshAccessToken } from '@/lib/api';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  emailVerified?: boolean;
  roles: string[];
  entitlements?: {
    memberChartAccess?: boolean;
    riskCalculator?: boolean;
    customSignals?: boolean;
    telegramVip?: boolean;
    tradeExecution?: boolean;
  };
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async () => {
    try {
      const res = await apiFetch<{ success: true; data: UserProfile }>('/auth/me');
      setUser(res.data);
    } catch {
      setUser(null);
      setAccessToken(null);
    }
  }, []);

  // ពេលបើក App ដំបូង ព្យាយាម Refresh Cookie ដើម្បីយក Access Token មកវិញ
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const token = await refreshAccessToken();
        if (token && active) {
          await fetchMe();
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [fetchMe]);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{
      success: true;
      data: { accessToken: string; expiresIn: number; user: UserProfile };
    }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
      false, // មិនបាច់ retry refresh ពេល login ទេ
    );

    setAccessToken(res.data.accessToken);
    setUser(res.data.user);
    // ទាញ /auth/me ម្តងទៀតដើម្បីបាន roles & entitlements ពេញលេញ
    await fetchMe();
  };

  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' }, false);
    } catch {
      // ignore error during logout
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshUser: fetchMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}