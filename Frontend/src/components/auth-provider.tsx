'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getSessionEpoch,
  invalidateAccessToken,
  isApiError,
  refreshAccessToken,
  setAccessToken,
} from '@/lib/api';
import {
  fetchAuthMe,
  loginAccount,
  logoutAccount,
  logoutAllAccounts,
  registerAccount,
} from '@/lib/endpoints/auth';
import { disconnectAllSockets, disconnectSocketByNamespace } from '@/lib/ws';
import type { RegisterResponse, UserProfile } from '@/types/domain';

export type { UserProfile };

export type SessionStatus = 'initializing' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  user: UserProfile | null;
  status: SessionStatus;
  loading: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  login: (email: string, password: string, turnstileToken?: string | null) => Promise<UserProfile>;
  register: (payload: {
    fullName: string;
    email: string;
    password: string;
    turnstileToken?: string | null;
  }) => Promise<RegisterResponse>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<number>;
  refreshUser: () => Promise<UserProfile | null>;
  updateUserCache: (nextUser: UserProfile) => void;
  clearSessionLocally: (notice?: string) => void;
  handleVipRevoked: () => Promise<void>;
  hasRole: (role: string) => boolean;
  hasPermission: (permission: string) => boolean;
  isEmailVerified: boolean;
  isVip: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<SessionStatus>('initializing');
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  // Generation counter ensures stale async responses (e.g. /auth/me finishing
  // after logout or session revocation) can never repopulate user state.
  const authGenRef = useRef(0);

  const clearSessionLocally = useCallback((notice?: string) => {
    authGenRef.current += 1;
    disconnectAllSockets();
    invalidateAccessToken();
    setUser(null);
    setStatus('unauthenticated');
    if (notice) {
      setSessionNotice(notice);
    }
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const fetchMe = useCallback(async (): Promise<UserProfile | null> => {
    const startGen = authGenRef.current;
    const startEpoch = getSessionEpoch();
    try {
      const profile = await fetchAuthMe();
      if (startGen !== authGenRef.current || startEpoch !== getSessionEpoch()) {
        return null;
      }
      setUser(profile);
      setStatus('authenticated');
      return profile;
    } catch (err) {
      if (startGen !== authGenRef.current || startEpoch !== getSessionEpoch()) {
        return null;
      }
      const notice =
        isApiError(err) && err.code === 'ACCOUNT_DISABLED'
          ? 'Your account has been suspended or disabled.'
          : isApiError(err) && err.code === 'SESSION_REVOKED'
            ? 'Your session was revoked or expired. Please sign in again.'
            : undefined;
      clearSessionLocally(notice);
      return null;
    }
  }, [clearSessionLocally]);

  // Silent cookie refresh on initial mount to restore memory-only access token.
  useEffect(() => {
    let active = true;
    const startGen = authGenRef.current;

    async function init() {
      try {
        const token = await refreshAccessToken();
        if (!active || startGen !== authGenRef.current) return;
        if (token) {
          await fetchMe();
        } else {
          setUser(null);
          setStatus('unauthenticated');
        }
      } catch {
        if (!active || startGen !== authGenRef.current) return;
        setUser(null);
        setStatus('unauthenticated');
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, [fetchMe]);

  const login = useCallback(
    async (
      email: string,
      password: string,
      turnstileToken?: string | null,
    ): Promise<UserProfile> => {
      authGenRef.current += 1;
      const loginGen = authGenRef.current;
      const data = await loginAccount({ email, password, turnstileToken });

      if (loginGen !== authGenRef.current) {
        throw new Error('Authentication was superseded by another action.');
      }

      setSessionNotice(null);
      setAccessToken(data.accessToken);
      setUser(data.user);
      setStatus('authenticated');

      // Re-fetch /auth/me to load authoritative roles, permissions, and entitlements.
      const authoritative = await fetchMe();
      return authoritative ?? data.user;
    },
    [fetchMe],
  );

  const register = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      turnstileToken?: string | null;
    }) => {
      return registerAccount(payload);
    },
    [],
  );

  const logout = useCallback(async () => {
    // Invalidate local session immediately so UI clears and stale responses drop.
    clearSessionLocally();
    try {
      await logoutAccount();
    } catch {
      // Best-effort server revocation; local state and sockets are already cleared.
    }
  }, [clearSessionLocally]);

  const logoutAll = useCallback(async (): Promise<number> => {
    let revokedCount = 0;
    try {
      const res = await logoutAllAccounts();
      revokedCount = res.revokedCount;
    } finally {
      clearSessionLocally();
    }
    return revokedCount;
  }, [clearSessionLocally]);

  const updateUserCache = useCallback((nextUser: UserProfile) => {
    setUser(nextUser);
    setStatus('authenticated');
  }, []);

  /**
   * VIP revocation clears premium access immediately (/signals socket + refreshed
   * server entitlements) without terminating the user's entire session.
   */
  const handleVipRevoked = useCallback(async () => {
    disconnectSocketByNamespace('/signals');
    await fetchMe();
  }, [fetchMe]);

  const value = useMemo<AuthContextValue>(() => {
    const roles = user?.roles ?? [];
    const permissions = user?.permissions ?? [];
    const hasRole = (role: string) => roles.includes(role);
    const hasPermission = (permission: string) => permissions.includes(permission);
    const isSuperAdmin = hasRole('SUPER_ADMIN');
    const isAdmin = isSuperAdmin || hasRole('ADMIN');
    const isEmailVerified = Boolean(user?.emailVerified);
    // VIP access requires verified email + VIP_MEMBER (or ADMIN/SUPER_ADMIN);
    // IB_VERIFIED_MEMBER is deprecated and never grants VIP.
    const isVip =
      Boolean(user) &&
      (isAdmin || (isEmailVerified && (hasRole('VIP_MEMBER') || Boolean(user?.entitlements?.customSignals))));

    return {
      user,
      status,
      loading: status === 'initializing',
      sessionNotice,
      clearSessionNotice,
      login,
      register,
      logout,
      logoutAll,
      refreshUser: fetchMe,
      updateUserCache,
      clearSessionLocally,
      handleVipRevoked,
      hasRole,
      hasPermission,
      isEmailVerified,
      isVip,
      isAdmin,
      isSuperAdmin,
    };
  }, [
    user,
    status,
    sessionNotice,
    clearSessionNotice,
    login,
    register,
    logout,
    logoutAll,
    fetchMe,
    updateUserCache,
    clearSessionLocally,
    handleVipRevoked,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
