'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Laptop, LoaderCircle, LogOut, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, HintBanner, LoadingState } from '@/components/ui/state-views';
import { useToast } from '@/components/ui/toast';
import { isAbortError } from '@/lib/api';
import { describeUserAgent, getAuthErrorMessage } from '@/lib/auth-validation';
import { fetchMySessions, revokeMySession } from '@/lib/endpoints/users';
import { formatUtcDateTime } from '@/lib/format';
import type { UserSessionDto } from '@/types/domain';

export function ActiveSessionsCard() {
  const router = useRouter();
  const { logout, logoutAll } = useAuth();
  const { showToast } = useToast();

  const [sessions, setSessions] = useState<UserSessionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pendingRevoke, setPendingRevoke] = useState<UserSessionDto | null>(null);
  const [confirmLogoutAllOpen, setConfirmLogoutAllOpen] = useState(false);
  const [working, setWorking] = useState(false);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function run() {
      try {
        const list = await fetchMySessions(controller.signal);
        if (!active) return;
        setSessions(list);
        setError(null);
      } catch (err) {
        if (!active || isAbortError(err)) return;
        setError(getAuthErrorMessage(err, 'Unable to load active sessions.'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void run();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadKey]);

  const handleConfirmRevoke = async () => {
    if (!pendingRevoke || working) return;
    const target = pendingRevoke;
    setWorking(true);
    try {
      await revokeMySession(target.id);
      setPendingRevoke(null);
      if (target.isCurrent) {
        await logout();
        router.replace('/login');
        return;
      }
      setSessions((prev) => prev.filter((item) => item.id !== target.id));
      showToast('Session revoked');
    } catch (err) {
      showToast(getAuthErrorMessage(err, 'Unable to revoke session.'));
      setPendingRevoke(null);
    } finally {
      setWorking(false);
    }
  };

  const handleConfirmLogoutAll = async () => {
    if (working) return;
    setWorking(true);
    try {
      await logoutAll();
      setConfirmLogoutAllOpen(false);
      router.replace('/login?notice=sessions-revoked');
    } catch (err) {
      showToast(getAuthErrorMessage(err, 'Unable to sign out all devices.'));
      setConfirmLogoutAllOpen(false);
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="ct-card" aria-labelledby="settings-sessions-heading">
      <div className="ct-card-head flex-wrap py-3">
        <div className="flex items-center gap-2">
          <h2 id="settings-sessions-heading">Active sessions</h2>
          {!loading && !error ? <Badge variant="neutral">{sessions.length}</Badge> : null}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="ct-icon-btn"
            aria-label="Refresh sessions"
            title="Refresh sessions"
            disabled={loading}
            onClick={handleRefresh}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
          </button>
          <button
            type="button"
            className="ct-btn !min-h-[34px] !px-3 !text-[0.82rem]"
            disabled={sessions.length === 0 || working}
            onClick={() => setConfirmLogoutAllOpen(true)}
          >
            <LogOut size={14} aria-hidden="true" />
            <span>Log out all devices</span>
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading active sessions…" className="py-10" />
      ) : error ? (
        <ErrorState
          title="Could not load sessions"
          description={error}
          onRetry={handleRefresh}
          className="py-10"
        />
      ) : sessions.length === 0 ? (
        <EmptyState
          icon={<Shield size={26} strokeWidth={1.8} />}
          title="No active sessions"
          description="No active refresh sessions were returned for this account."
          className="py-10"
        />
      ) : (
        <ul className="m-0 list-none divide-y p-0" style={{ borderColor: 'var(--border)' }}>
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex flex-wrap items-center justify-between gap-4 px-[var(--inset)] py-4"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex min-w-0 items-start gap-3.5">
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px]"
                  style={{ background: 'var(--lavfill)', color: 'var(--lav)' }}
                  aria-hidden="true"
                >
                  <Laptop size={19} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[0.92rem] font-medium">
                      {describeUserAgent(session.userAgent)}
                    </strong>
                    {session.isCurrent ? <Badge variant="buy">Current</Badge> : null}
                  </div>
                  <div
                    className="mt-1 text-[0.8rem] leading-[1.5]"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span>IP: {session.ipAddress || 'Unknown'}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Signed in: {formatUtcDateTime(session.createdAt)}</span>
                    {session.lastUsedAt ? (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>Last active: {formatUtcDateTime(session.lastUsedAt)}</span>
                      </>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[0.76rem]" style={{ color: 'var(--hint)' }}>
                    Expires {formatUtcDateTime(session.expiresAt)}
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="ct-btn !min-h-[34px] !px-3 !text-[0.82rem]"
                disabled={working}
                onClick={() => setPendingRevoke(session)}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{session.isCurrent ? 'Sign out' : 'Revoke'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Revoke Single Session Confirmation Dialog */}
      <Dialog
        open={Boolean(pendingRevoke)}
        onClose={() => {
          if (!working) setPendingRevoke(null);
        }}
        title={pendingRevoke?.isCurrent ? 'Sign out current session?' : 'Revoke session?'}
      >
        <HintBanner tone="amber">
          {pendingRevoke?.isCurrent
            ? 'This will end your current session and redirect you to sign in.'
            : 'The selected device will be signed out immediately and any open WebSocket connections will close.'}
        </HintBanner>
        {pendingRevoke ? (
          <dl className="ct-details">
            <div>
              <dt>Device</dt>
              <dd>{describeUserAgent(pendingRevoke.userAgent)}</dd>
            </div>
            <div>
              <dt>IP address</dt>
              <dd>{pendingRevoke.ipAddress || 'Unknown'}</dd>
            </div>
          </dl>
        ) : null}
        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            className="ct-btn"
            disabled={working}
            onClick={() => setPendingRevoke(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ct-btn ct-btn-accent"
            disabled={working}
            onClick={handleConfirmRevoke}
          >
            {working ? (
              <>
                <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                <span>Working…</span>
              </>
            ) : pendingRevoke?.isCurrent ? (
              'Sign out'
            ) : (
              'Revoke session'
            )}
          </button>
        </div>
      </Dialog>

      {/* Log Out All Devices Confirmation Dialog */}
      <Dialog
        open={confirmLogoutAllOpen}
        onClose={() => {
          if (!working) setConfirmLogoutAllOpen(false);
        }}
        title="Log out all devices?"
      >
        <HintBanner tone="amber">
          Every active session on all devices (including this one) will be revoked immediately.
        </HintBanner>
        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            className="ct-btn"
            disabled={working}
            onClick={() => setConfirmLogoutAllOpen(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="ct-btn ct-btn-accent"
            disabled={working}
            onClick={handleConfirmLogoutAll}
          >
            {working ? (
              <>
                <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                <span>Signing out…</span>
              </>
            ) : (
              'Log out all devices'
            )}
          </button>
        </div>
      </Dialog>
    </section>
  );
}
