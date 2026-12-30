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
import type { Socket } from 'socket.io-client';
import { useAuth } from '@/components/auth-provider';
import { demoLinkDecision, type LinkDecision } from '@/lib/account-link';
import { getSessionEpoch, isAbortError, isApiError } from '@/lib/api';
import { formatAccountErrorMessage } from '@/lib/adapters/account.adapter';
import {
  connectAccount,
  disconnectAccount,
  fetchAccountById,
  fetchAccountExposure,
  fetchAccountPositions,
  fetchAccountProvidersStatus,
  fetchApiEnvironment,
  fetchAccounts,
  syncAccount,
} from '@/lib/endpoints/accounts';
import { fetchAuthMe } from '@/lib/endpoints/auth';
import { createAppSocket, disconnectSocketByNamespace } from '@/lib/ws';
import type {
  AccountExposureDto,
  AccountPositionsResponseDto,
  BrokerAccountDto,
  ConnectAccountPayload,
  TradingSafetyStatusDto,
} from '@/types/domain';

export type AccountWsState = 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'STALE' | 'ERROR';

interface AccountStreamEventPayload {
  type: 'account:updated' | 'account:positions' | 'account:trade-action' | 'account:deleted';
  accountId: string;
  userId: string;
  sequence: number;
  isSimulated: boolean;
  emittedAt: string;
  account?: BrokerAccountDto;
  positions?: AccountPositionsResponseDto;
}

interface AccountSubscribeAckPayload {
  ok: boolean;
  accountId?: string;
  serverEpoch?: string;
  latestSequence?: number;
  isSimulated?: boolean;
  account?: BrokerAccountDto;
  positions?: AccountPositionsResponseDto;
  error?: { code: string; message: string };
}

interface AccountStatusPayload {
  active: boolean;
  globalTradingEnabled: boolean;
  liveTradingEnabled: boolean;
  isSimulated: boolean;
  serverEpoch: string;
  latestSequence: number;
  updatedAt: string;
}

interface AccountContextValue {
  accounts: BrokerAccountDto[];
  selectedAccountId: string | null;
  selectedAccount: BrokerAccountDto | null;
  providersStatus: TradingSafetyStatusDto | null;
  linkDecision: LinkDecision;
  positionsData: AccountPositionsResponseDto | null;
  exposureData: AccountExposureDto | null;
  authorizedBrokerSymbol: string | null;
  setAuthorizedBrokerSymbol: (accountId: string, brokerSymbol: string | null) => void;
  wsState: AccountWsState;
  wsError: string | null;
  loadingList: boolean;
  checkingPolicy: boolean;
  loadingDetails: boolean;
  syncingAccountId: string | null;
  disconnectingAccountId: string | null;
  listError: string | null;
  detailsError: string | null;
  hideBalances: boolean;
  lastUpdatedAt: string | null;
  toggleHideBalances: () => void;
  selectAccount: (accountId: string | null) => void;
  refreshAccounts: (options?: { background?: boolean }) => Promise<void>;
  refreshSelected: (options?: { silent?: boolean }) => Promise<void>;
  syncSelectedAccount: () => Promise<BrokerAccountDto | null>;
  syncAccountById: (accountId: string) => Promise<BrokerAccountDto | null>;
  connectDemoAccount: (payload: ConnectAccountPayload) => Promise<BrokerAccountDto>;
  disconnectAccountById: (accountId: string) => Promise<void>;
}

const AccountContext = createContext<AccountContextValue | undefined>(undefined);

const HEARTBEAT_INTERVAL_MS = 30_000;

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const { user, status: authStatus, clearSessionLocally, updateUserCache } = useAuth();
  const isAuthenticated = authStatus === 'authenticated' && Boolean(user?.id);
  const currentUserId = user?.id ?? null;

  const [accounts, setAccounts] = useState<BrokerAccountDto[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<{
    owner: string;
    status: TradingSafetyStatusDto | null;
    environment: string | null;
    authVerified: boolean;
  } | null>(null);
  const current = isAuthenticated && snapshot?.owner === currentUserId ? snapshot : null;
  const providersStatus = current?.status ?? null;
  const apiEnvironment = current?.environment ?? null;
  const linkDecision = useMemo<LinkDecision>(
    () =>
      current && !current.authVerified
        ? { provider: null, reason: 'Account status unavailable. Refresh to try again.' }
        : demoLinkDecision(providersStatus, apiEnvironment, user),
    [current, providersStatus, apiEnvironment, user],
  );
  const [positionsData, setPositionsData] = useState<AccountPositionsResponseDto | null>(null);
  const [exposureData, setExposureData] = useState<AccountExposureDto | null>(null);
  const [brokerSymMap, setBrokerSymMap] = useState<{ accountId: string; symbol: string | null } | null>(null);
  const [wsState, setWsState] = useState<AccountWsState>('IDLE');
  const [wsError, setWsError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [checkingPolicy, setCheckingPolicy] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);
  const [disconnectingAccountId, setDisconnectingAccountId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [hideBalances, setHideBalances] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const subscribedAccountIdRef = useRef<string | null>(null);
  const activeAccountIdRef = useRef<string | null>(null);
  const listGenRef = useRef(0);
  const selectionGenRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const connectInFlightRef = useRef(false);
  const policyInFlightRef = useRef(false);
  const detailsAbortRef = useRef<AbortController | null>(null);
  const lastSeqByAccountRef = useRef<Map<string, number>>(new Map());
  const serverEpochRef = useRef<string>('');
  const authUserIdRef = useRef<string | null>(currentUserId);

  useEffect(() => {
    authUserIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    activeAccountIdRef.current = selectedAccountId;
  }, [selectedAccountId]);

  const setAuthorizedBrokerSymbol = useCallback((accountId: string, symbol: string | null) => {
    setBrokerSymMap((prev) =>
      prev?.accountId === accountId && prev.symbol === symbol ? prev : { accountId, symbol },
    );
  }, []);

  const clearPrivateDetails = useCallback(() => {
    detailsAbortRef.current?.abort();
    detailsAbortRef.current = null;
    selectionGenRef.current += 1;
    setPositionsData(null);
    setExposureData(null);
    setBrokerSymMap(null);
    setDetailsError(null);
    setLoadingDetails(false);
    setLastUpdatedAt(null);
  }, []);

  const unsubscribeRoom = useCallback((sock: Socket | null, accountId: string | null) => {
    if (!sock || !accountId) return;
    if (sock.connected) {
      sock.emit('account:unsubscribe', { accountId });
    }
    if (subscribedAccountIdRef.current === accountId) {
      subscribedAccountIdRef.current = null;
    }
  }, []);

  const loadAccountDetails = useCallback(
    async (accountId: string, options?: { silent?: boolean }) => {
      if (!authUserIdRef.current) return;
      detailsAbortRef.current?.abort();
      const controller = new AbortController();
      detailsAbortRef.current = controller;
      const gen = ++selectionGenRef.current;

      if (!options?.silent) {
        setLoadingDetails(true);
      }
      setDetailsError(null);

      try {
        const [accRes, posRes, expRes] = await Promise.allSettled([
          fetchAccountById(accountId, controller.signal),
          fetchAccountPositions(accountId, { signal: controller.signal }),
          fetchAccountExposure(accountId, { signal: controller.signal }),
        ]);

        if (
          gen !== selectionGenRef.current ||
          accountId !== activeAccountIdRef.current ||
          !authUserIdRef.current
        ) {
          return;
        }

        // Strict authorization check: if GET /accounts/:id returns 404/403, drop immediately.
        if (accRes.status === 'rejected') {
          if (isAbortError(accRes.reason)) return;
          if (
            isApiError(accRes.reason) &&
            (accRes.reason.code === 'ACCOUNT_NOT_FOUND' || accRes.reason.status === 404)
          ) {
            setPositionsData(null);
            setExposureData(null);
            setSelectedAccountId(null);
            activeAccountIdRef.current = null;
            setAccounts((prev) => prev.filter((a) => a.id !== accountId));
            setDetailsError('This account is no longer available or authorized.');
            return;
          }
          setDetailsError(
            formatAccountErrorMessage(accRes.reason, 'Failed to load account details.'),
          );
        } else {
          const fresh = accRes.value;
          setAccounts((prev) => prev.map((a) => (a.id === fresh.id ? fresh : a)));
        }

        if (posRes.status === 'fulfilled') {
          setPositionsData(posRes.value);
        } else if (!isAbortError(posRes.reason)) {
          setPositionsData(null);
          setDetailsError((prev) =>
            prev ?? formatAccountErrorMessage(posRes.reason, 'Failed to load open positions.'),
          );
        }

        if (expRes.status === 'fulfilled') {
          setExposureData(expRes.value);
        } else if (!isAbortError(expRes.reason)) {
          setExposureData(null);
          setDetailsError((prev) =>
            prev ?? formatAccountErrorMessage(expRes.reason, 'Failed to load account exposure.'),
          );
        }

        setLastUpdatedAt(new Date().toISOString());
      } finally {
        if (gen === selectionGenRef.current) {
          setLoadingDetails(false);
        }
      }
    },
    [],
  );

  const subscribeRoom = useCallback(
    (sock: Socket | null, accountId: string | null) => {
      if (!sock || !sock.connected || !accountId || !authUserIdRef.current) return;
      const gen = selectionGenRef.current;

      if (subscribedAccountIdRef.current && subscribedAccountIdRef.current !== accountId) {
        unsubscribeRoom(sock, subscribedAccountIdRef.current);
      }

      subscribedAccountIdRef.current = accountId;
      sock.emit('account:subscribe', { accountId }, (ack: AccountSubscribeAckPayload) => {
        if (
          !authUserIdRef.current ||
          accountId !== activeAccountIdRef.current ||
          gen !== selectionGenRef.current
        ) {
          return;
        }
        if (!ack?.ok) {
          if (ack?.error?.code === 'ACCOUNT_NOT_FOUND') {
            setPositionsData(null);
            setExposureData(null);
            setSelectedAccountId(null);
            activeAccountIdRef.current = null;
            setAccounts((prev) => prev.filter((a) => a.id !== accountId));
            setDetailsError('Account authorization revoked or account not found.');
            return;
          }
          setWsError(ack?.error?.message ?? 'Failed to subscribe to account stream.');
          return;
        }

        if (ack.serverEpoch) serverEpochRef.current = ack.serverEpoch;
        if (typeof ack.latestSequence === 'number') {
          const prev = lastSeqByAccountRef.current.get(accountId) ?? 0;
          if (ack.latestSequence > prev) {
            lastSeqByAccountRef.current.set(accountId, ack.latestSequence);
          }
        }
        if (ack.account && ack.account.id === accountId) {
          setAccounts((prev) => prev.map((a) => (a.id === ack.account!.id ? ack.account! : a)));
        }
        if (ack.positions && ack.positions.accountId === accountId) {
          setPositionsData(ack.positions);
        }
        setWsState('CONNECTED');
        setWsError(null);
        setLastUpdatedAt(new Date().toISOString());
      });
    },
    [unsubscribeRoom],
  );

  const refreshAccounts = useCallback(async (options?: { background?: boolean }) => {
    const owner = authUserIdRef.current;
    if (!owner) return;
    if (options?.background && (policyInFlightRef.current || connectInFlightRef.current)) {
      return;
    }
    const background = Boolean(options?.background);
    const startEpoch = getSessionEpoch();
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const gen = ++listGenRef.current;
    policyInFlightRef.current = true;

    setCheckingPolicy(true);
    if (!background) {
      setLoadingList(true);
      setSnapshot(null);
      setListError(null);
    }

    try {
      const [statusRes, environmentRes, meRes, listRes] = await Promise.allSettled([
        fetchAccountProvidersStatus(controller.signal),
        fetchApiEnvironment(controller.signal),
        fetchAuthMe(controller.signal, { timeoutMs: 8_000 }),
        fetchAccounts(controller.signal),
      ]);

      if (
        gen !== listGenRef.current ||
        controller.signal.aborted ||
        authUserIdRef.current !== owner ||
        getSessionEpoch() !== startEpoch
      ) {
        return;
      }

      if (
        meRes.status === 'rejected' &&
        isApiError(meRes.reason) &&
        (meRes.reason.status === 401 ||
          meRes.reason.code === 'SESSION_REVOKED' ||
          meRes.reason.code === 'ACCOUNT_DISABLED')
      ) {
        clearSessionLocally(
          meRes.reason.code === 'ACCOUNT_DISABLED'
            ? 'Your account has been suspended or disabled.'
            : 'Your session expired or was revoked. Please sign in again.',
        );
        return;
      }

      const authVerified = meRes.status === 'fulfilled' && meRes.value.id === owner;
      if (authVerified) {
        updateUserCache(meRes.value);
      }

      setSnapshot({
        owner,
        status: statusRes.status === 'fulfilled' ? statusRes.value : null,
        environment: environmentRes.status === 'fulfilled' ? environmentRes.value : null,
        authVerified,
      });

      if (listRes.status === 'rejected') {
        if (isAbortError(listRes.reason)) return;
        if (!background) {
          setListError(
            formatAccountErrorMessage(listRes.reason, 'Failed to load linked accounts.'),
          );
        }
        return;
      }

      if (background) {
        setListError(null);
      }
      const nextList = listRes.value;
      setAccounts(nextList);

      const currentId = activeAccountIdRef.current;
      const stillValid = currentId ? nextList.some((a) => a.id === currentId) : false;
      const targetId = stillValid ? currentId : (nextList[0]?.id ?? null);

      if (targetId !== currentId) {
        clearPrivateDetails();
        unsubscribeRoom(socketRef.current, currentId);
        activeAccountIdRef.current = targetId;
        setSelectedAccountId(targetId);
      }
    } finally {
      if (gen === listGenRef.current) {
        policyInFlightRef.current = false;
        setCheckingPolicy(false);
        if (!background) {
          setLoadingList(false);
        }
      }
    }
  }, [clearPrivateDetails, clearSessionLocally, unsubscribeRoom, updateUserCache]);

  const selectAccount = useCallback(
    (accountId: string | null) => {
      if (accountId === activeAccountIdRef.current) return;
      const prevId = activeAccountIdRef.current;

      // Immediately clear previous account data & cancel pending requests.
      clearPrivateDetails();
      unsubscribeRoom(socketRef.current, prevId);

      if (accountId) {
        lastSeqByAccountRef.current.set(accountId, 0);
      }
      activeAccountIdRef.current = accountId;
      setSelectedAccountId(accountId);
    },
    [clearPrivateDetails, unsubscribeRoom],
  );

  // Load accounts & providers whenever the authenticated user changes, and wipe cleanly on logout.
  useEffect(() => {
    if (!isAuthenticated || !currentUserId) {
      listAbortRef.current?.abort();
      submitAbortRef.current?.abort();
      submitAbortRef.current = null;
      connectInFlightRef.current = false;
      policyInFlightRef.current = false;
      detailsAbortRef.current?.abort();
      listGenRef.current += 1;
      selectionGenRef.current += 1;
      lastSeqByAccountRef.current.clear();
      subscribedAccountIdRef.current = null;
      activeAccountIdRef.current = null;
      disconnectSocketByNamespace('/account');
      socketRef.current = null;

      let active = true;
      void Promise.resolve().then(() => {
        if (!active) return;
        setAccounts([]);
        setSelectedAccountId(null);
        setSnapshot(null);
        setLoadingList(false);
        setCheckingPolicy(false);
        setPositionsData(null);
        setExposureData(null);
        setListError(null);
        setDetailsError(null);
        setWsState('IDLE');
        setWsError(null);
        setLastUpdatedAt(null);
        setHideBalances(false);
      });
      return () => {
        active = false;
      };
    }

    const onVisibility = () => {
      if (document.hidden) {
        submitAbortRef.current?.abort();
        return;
      }
      void refreshAccounts({ background: true });
    };
    const onFocus = () => {
      if (document.hidden) return;
      void refreshAccounts({ background: true });
    };

    let active = true;
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    void Promise.resolve().then(() => {
      if (active) void refreshAccounts();
    });
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      listAbortRef.current?.abort();
      submitAbortRef.current?.abort();
    };
  }, [isAuthenticated, currentUserId, refreshAccounts]);

  // Fetch REST details whenever selectedAccountId changes.
  useEffect(() => {
    if (!isAuthenticated || !selectedAccountId) return;
    let active = true;
    subscribeRoom(socketRef.current, selectedAccountId);
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadAccountDetails(selectedAccountId);
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated, selectedAccountId, loadAccountDetails, subscribeRoom]);

  // Persistent authenticated /account Socket.IO namespace (independent of /market).
  useEffect(() => {
    if (!isAuthenticated || !currentUserId) return;

    let active = true;
    void Promise.resolve().then(() => {
      if (active) setWsState('CONNECTING');
    });

    const socket = createAppSocket('/account', {
      onDisconnectState: () => {
        if (!active) return;
        subscribedAccountIdRef.current = null;
        setWsState('DISCONNECTED');
      },
      onErrorCode: (err) => {
        if (!active) return;
        if (err.code === 'SESSION_REVOKED' || err.code === 'ACCOUNT_DISABLED') {
          clearSessionLocally(err.message);
          return;
        }
        setWsError(err.message);
        setWsState('ERROR');
      },
      onUnauthorizedExhausted: () => {
        if (!active) return;
        setWsState('DISCONNECTED');
        setWsError('Account stream authentication expired.');
      },
      onReconnect: () => {
        if (!active) return;
        const targetId = activeAccountIdRef.current;
        if (!targetId) {
          void refreshAccounts();
          return;
        }
        subscribedAccountIdRef.current = targetId;
        socket.emit('account:sync', { accountId: targetId }, (ack: AccountSubscribeAckPayload) => {
          if (!active || targetId !== activeAccountIdRef.current) return;
          if (!ack?.ok) {
            if (ack?.error?.code === 'ACCOUNT_NOT_FOUND') {
              clearPrivateDetails();
              setSelectedAccountId(null);
              activeAccountIdRef.current = null;
              void refreshAccounts();
            }
            return;
          }
          if (ack.serverEpoch) serverEpochRef.current = ack.serverEpoch;
          if (typeof ack.latestSequence === 'number') {
            lastSeqByAccountRef.current.set(targetId, ack.latestSequence);
          }
          if (ack.account && ack.account.id === targetId) {
            setAccounts((prev) => prev.map((a) => (a.id === ack.account!.id ? ack.account! : a)));
          }
          if (ack.positions && ack.positions.accountId === targetId) {
            setPositionsData(ack.positions);
          }
          setWsState('CONNECTED');
          setWsError(null);
          // Re-fetch exposure because account:sync ack returns account + positions only.
          void loadAccountDetails(targetId, { silent: true });
        });
      },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      if (!active) return;
      setWsState('CONNECTED');
      setWsError(null);
      if (activeAccountIdRef.current) {
        subscribeRoom(socket, activeAccountIdRef.current);
      }
    });

    socket.on('namespace:status', () => {
      if (!active) return;
      setWsState('CONNECTED');
    });

    socket.on('account:status', (payload: AccountStatusPayload) => {
      if (!active) return;
      if (payload.serverEpoch) serverEpochRef.current = payload.serverEpoch;
      setWsState(payload.active ? 'CONNECTED' : 'DISCONNECTED');
    });

    socket.on('account:updated', (evt: AccountStreamEventPayload) => {
      if (!active || !evt?.accountId) return;
      if (evt.accountId !== activeAccountIdRef.current) return;
      const prevSeq = lastSeqByAccountRef.current.get(evt.accountId) ?? 0;
      if (typeof evt.sequence === 'number' && evt.sequence <= prevSeq) return;
      if (typeof evt.sequence === 'number') {
        lastSeqByAccountRef.current.set(evt.accountId, evt.sequence);
      }
      if (evt.account && evt.account.id === evt.accountId) {
        setAccounts((prev) => prev.map((a) => (a.id === evt.account!.id ? evt.account! : a)));
      }
      setLastUpdatedAt(evt.emittedAt || new Date().toISOString());
      // Refresh positions + exposure so summary stays consistent with synced balance/equity.
      void loadAccountDetails(evt.accountId, { silent: true });
    });

    socket.on('account:positions', (evt: AccountStreamEventPayload) => {
      if (!active || !evt?.accountId) return;
      if (evt.accountId !== activeAccountIdRef.current) return;
      const prevSeq = lastSeqByAccountRef.current.get(evt.accountId) ?? 0;
      if (typeof evt.sequence === 'number' && evt.sequence <= prevSeq) return;
      if (typeof evt.sequence === 'number') {
        lastSeqByAccountRef.current.set(evt.accountId, evt.sequence);
      }
      if (evt.positions && evt.positions.accountId === evt.accountId) {
        setPositionsData(evt.positions);
      }
      setLastUpdatedAt(evt.emittedAt || new Date().toISOString());
    });

    socket.on('account:deleted', (evt: AccountStreamEventPayload) => {
      if (!active || !evt?.accountId) return;
      setAccounts((prev) => {
        const remaining = prev.filter((a) => a.id !== evt.accountId);
        if (evt.accountId === activeAccountIdRef.current) {
          clearPrivateDetails();
          subscribedAccountIdRef.current = null;
          const nextId = remaining[0]?.id ?? null;
          activeAccountIdRef.current = nextId;
          setSelectedAccountId(nextId);
        }
        return remaining;
      });
    });

    socket.on('account:error', (err: { code?: string; message?: string }) => {
      if (!active) return;
      if (err?.code === 'SESSION_REVOKED' || err?.code === 'ACCOUNT_DISABLED') {
        clearSessionLocally(err.message ?? 'Your session was revoked.');
        return;
      }
      setWsError(err?.message ?? 'Account stream error.');
      if (err?.code === 'ACCOUNT_NOT_FOUND') {
        clearPrivateDetails();
        setSelectedAccountId(null);
        activeAccountIdRef.current = null;
        void refreshAccounts();
      }
    });

    const heartbeatTimer = window.setInterval(() => {
      if (!active || !socket.connected) return;
      socket.emit('account:heartbeat', {}, (ack: { ok?: boolean }) => {
        if (!active) return;
        if (!ack?.ok) {
          setWsState('STALE');
        }
      });
    }, HEARTBEAT_INTERVAL_MS);

    return () => {
      active = false;
      window.clearInterval(heartbeatTimer);
      if (socket.connected && subscribedAccountIdRef.current) {
        socket.emit('account:unsubscribe', { accountId: subscribedAccountIdRef.current });
      }
      subscribedAccountIdRef.current = null;
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    isAuthenticated,
    currentUserId,
    subscribeRoom,
    clearPrivateDetails,
    clearSessionLocally,
    loadAccountDetails,
    refreshAccounts,
  ]);

  const refreshSelected = useCallback(
    async (options?: { silent?: boolean }) => {
      const id = activeAccountIdRef.current;
      if (!id) {
        await refreshAccounts();
        return;
      }
      await loadAccountDetails(id, options);
    },
    [loadAccountDetails, refreshAccounts],
  );

  const syncAccountById = useCallback(
    async (accountId: string): Promise<BrokerAccountDto | null> => {
      setSyncingAccountId(accountId);
      try {
        const updated = await syncAccount(accountId);
        if (!authUserIdRef.current) return null;
        setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        if (accountId === activeAccountIdRef.current) {
          await loadAccountDetails(accountId, { silent: true });
        }
        return updated;
      } finally {
        setSyncingAccountId((curr) => (curr === accountId ? null : curr));
      }
    },
    [loadAccountDetails],
  );

  const syncSelectedAccount = useCallback(async () => {
    const id = activeAccountIdRef.current;
    if (!id) return null;
    return syncAccountById(id);
  }, [syncAccountById]);

  const connectDemoAccount = useCallback(
    async (payload: ConnectAccountPayload): Promise<BrokerAccountDto> => {
      if (connectInFlightRef.current) {
        throw new Error('Account connection is already in progress.');
      }
      const expectedUserId = authUserIdRef.current;
      if (!expectedUserId || !user || user.id !== expectedUserId) {
        throw new Error('Sign in before linking a demo account.');
      }
      if (document.hidden) {
        throw new Error('Return to this tab before linking a demo account.');
      }
      const expectedEpoch = getSessionEpoch();
      const expectedProvider = payload.provider;

      connectInFlightRef.current = true;
      submitAbortRef.current?.abort();
      const controller = new AbortController();
      submitAbortRef.current = controller;
      setCheckingPolicy(true);

      try {
        const [statusRes, envRes, meRes] = await Promise.allSettled([
          fetchAccountProvidersStatus(controller.signal, { retryOn401: false }),
          fetchApiEnvironment(controller.signal),
          fetchAuthMe(controller.signal, { retryOn401: false, timeoutMs: 8_000 }),
        ]);

        if (
          controller.signal.aborted ||
          document.hidden ||
          authUserIdRef.current !== expectedUserId ||
          getSessionEpoch() !== expectedEpoch
        ) {
          throw new Error(
            document.hidden
              ? 'Linking cancelled because the tab was hidden.'
              : 'Session changed or request was cancelled. Please try again.',
          );
        }

        if (
          meRes.status === 'rejected' &&
          isApiError(meRes.reason) &&
          (meRes.reason.status === 401 ||
            meRes.reason.code === 'SESSION_REVOKED' ||
            meRes.reason.code === 'ACCOUNT_DISABLED')
        ) {
          clearSessionLocally(
            meRes.reason.code === 'ACCOUNT_DISABLED'
              ? 'Your account has been suspended or disabled.'
              : 'Your session expired or was revoked. Please sign in again.',
          );
          throw new Error('Session expired or revoked. Please sign in again.');
        }

        if (
          statusRes.status === 'rejected' ||
          envRes.status === 'rejected' ||
          meRes.status === 'rejected'
        ) {
          setSnapshot({
            owner: expectedUserId,
            status: statusRes.status === 'fulfilled' ? statusRes.value : null,
            environment: envRes.status === 'fulfilled' ? envRes.value : null,
            authVerified: meRes.status === 'fulfilled' && meRes.value.id === expectedUserId,
          });
          throw new Error('Unable to confirm current account eligibility. Refresh and try again.');
        }

        const freshStatus = statusRes.value;
        const freshEnv = envRes.value;
        const freshUser = meRes.value;

        if (!freshUser || typeof freshUser.id !== 'string' || freshUser.id !== expectedUserId) {
          setSnapshot(null);
          throw new Error('Session identity changed. Please sign in again.');
        }

        updateUserCache(freshUser);
        setSnapshot({
          owner: expectedUserId,
          status: freshStatus,
          environment: freshEnv,
          authVerified: true,
        });

        const freshDecision = demoLinkDecision(freshStatus, freshEnv, freshUser);
        if (!freshDecision.provider || freshDecision.provider !== expectedProvider) {
          throw new Error(
            freshDecision.reason ?? 'Provider or eligibility changed. Refresh and try again.',
          );
        }

        if (
          controller.signal.aborted ||
          document.hidden ||
          authUserIdRef.current !== expectedUserId ||
          getSessionEpoch() !== expectedEpoch
        ) {
          throw new Error('Linking cancelled before submission.');
        }

        const created = await connectAccount(payload, controller.signal);
        if (
          authUserIdRef.current !== expectedUserId ||
          getSessionEpoch() !== expectedEpoch
        ) {
          throw new Error('Session changed.');
        }
        setAccounts((prev) => {
          const filtered = prev.filter((a) => a.id !== created.id);
          return [created, ...filtered];
        });
        clearPrivateDetails();
        unsubscribeRoom(socketRef.current, activeAccountIdRef.current);
        lastSeqByAccountRef.current.set(created.id, 0);
        activeAccountIdRef.current = created.id;
        setSelectedAccountId(created.id);
        return created;
      } finally {
        if (submitAbortRef.current === controller) {
          submitAbortRef.current = null;
        }
        connectInFlightRef.current = false;
        setCheckingPolicy(false);
      }
    },
    [clearPrivateDetails, clearSessionLocally, unsubscribeRoom, updateUserCache, user],
  );

  const disconnectAccountById = useCallback(
    async (accountId: string): Promise<void> => {
      setDisconnectingAccountId(accountId);
      try {
        await disconnectAccount(accountId);
        if (!authUserIdRef.current) return;
        const wasSelected = activeAccountIdRef.current === accountId;
        if (wasSelected) {
          unsubscribeRoom(socketRef.current, accountId);
          clearPrivateDetails();
        }
        lastSeqByAccountRef.current.delete(accountId);
        setAccounts((prev) => {
          const remaining = prev.filter((a) => a.id !== accountId);
          if (wasSelected) {
            const nextId = remaining[0]?.id ?? null;
            activeAccountIdRef.current = nextId;
            setSelectedAccountId(nextId);
          }
          return remaining;
        });
      } finally {
        setDisconnectingAccountId((curr) => (curr === accountId ? null : curr));
      }
    },
    [clearPrivateDetails, unsubscribeRoom],
  );

  const toggleHideBalances = useCallback(() => {
    setHideBalances((prev) => !prev);
  }, []);

  const value = useMemo<AccountContextValue>(() => {
    const safeAccounts = isAuthenticated ? accounts : [];
    const safeSelectedId = isAuthenticated ? selectedAccountId : null;
    const safeSelected =
      safeSelectedId ? (safeAccounts.find((a) => a.id === safeSelectedId) ?? null) : null;

    return {
      accounts: safeAccounts,
      selectedAccountId: safeSelected ? safeSelected.id : null,
      selectedAccount: safeSelected,
      providersStatus,
      linkDecision,
      positionsData: isAuthenticated && safeSelected && positionsData?.accountId === safeSelected.id ? positionsData : null,
      exposureData: isAuthenticated && safeSelected && exposureData?.accountId === safeSelected.id ? exposureData : null,
      authorizedBrokerSymbol:
        isAuthenticated && safeSelected && brokerSymMap?.accountId === safeSelected.id
          ? brokerSymMap.symbol
          : null,
      setAuthorizedBrokerSymbol,
      wsState: isAuthenticated ? wsState : 'IDLE',
      wsError: isAuthenticated ? wsError : null,
      loadingList: isAuthenticated ? loadingList : false,
      checkingPolicy: isAuthenticated ? checkingPolicy : false,
      loadingDetails: isAuthenticated ? loadingDetails : false,
      syncingAccountId: isAuthenticated ? syncingAccountId : null,
      disconnectingAccountId: isAuthenticated ? disconnectingAccountId : null,
      listError: isAuthenticated ? listError : null,
      detailsError: isAuthenticated ? detailsError : null,
      hideBalances,
      lastUpdatedAt: isAuthenticated ? lastUpdatedAt : null,
      toggleHideBalances,
      selectAccount,
      refreshAccounts,
      refreshSelected,
      syncSelectedAccount,
      syncAccountById,
      connectDemoAccount,
      disconnectAccountById,
    };
  }, [
    isAuthenticated,
    accounts,
    selectedAccountId,
    providersStatus,
    linkDecision,
    positionsData,
    exposureData,
    brokerSymMap,
    setAuthorizedBrokerSymbol,
    wsState,
    wsError,
    loadingList,
    checkingPolicy,
    loadingDetails,
    syncingAccountId,
    disconnectingAccountId,
    listError,
    detailsError,
    hideBalances,
    lastUpdatedAt,
    toggleHideBalances,
    selectAccount,
    refreshAccounts,
    refreshSelected,
    syncSelectedAccount,
    syncAccountById,
    connectDemoAccount,
    disconnectAccountById,
  ]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccounts(): AccountContextValue {
  const ctx = useContext(AccountContext);
  if (!ctx) throw new Error('useAccounts must be used inside <AccountProvider>');
  return ctx;
}
