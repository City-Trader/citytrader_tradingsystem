'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Crown, RefreshCw } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { Badge } from '@/components/ui/badge';
import { HintBanner } from '@/components/ui/state-views';
import { isAbortError } from '@/lib/api';
import { getAuthErrorMessage } from '@/lib/auth-validation';
import { fetchMyMembership } from '@/lib/endpoints/membership';
import { formatUtcDateTime } from '@/lib/format';
import type { MembershipView } from '@/types/domain';

export function AccountInfoCard() {
  const { user, isVip } = useAuth();
  const [membership, setMembership] = useState<MembershipView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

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
        const res = await fetchMyMembership(controller.signal);
        if (!active) return;
        setMembership(res);
        setError(null);
      } catch (err) {
        if (!active || isAbortError(err)) return;
        setError(getAuthErrorMessage(err, 'Unable to load membership details.'));
        setMembership(null);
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

  if (!user) return null;

  const membershipVariant =
    membership?.status === 'ACTIVE'
      ? 'buy'
      : membership?.status === 'REVOKED' || membership?.status === 'EXPIRED'
        ? 'sell'
        : 'neutral';

  return (
    <section className="ct-card" aria-labelledby="settings-account-heading">
      <div className="ct-card-head">
        <div className="flex items-center gap-2">
          <h2 id="settings-account-heading">Account &amp; membership</h2>
        </div>
        <button
          type="button"
          className="ct-icon-btn"
          aria-label="Refresh membership status"
          title="Refresh membership status"
          disabled={loading}
          onClick={handleRefresh}
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
        </button>
      </div>

      <div className="flex flex-col gap-4 p-[var(--inset)]">
        <dl className="ct-details">
          <div>
            <dt>Account status</dt>
            <dd>
              <Badge variant={user.status === 'ACTIVE' || !user.status ? 'buy' : 'sell'}>
                {user.status ?? 'N/A'}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd className="flex flex-wrap justify-end gap-1.5">
              {user.roles.length > 0 ? (
                user.roles.map((role) => (
                  <Badge key={role} variant={role === 'VIP_MEMBER' ? 'lavender' : 'neutral'}>
                    {role}
                  </Badge>
                ))
              ) : (
                'N/A'
              )}
            </dd>
          </div>
          <div>
            <dt>VIP access</dt>
            <dd>
              <Badge variant={isVip ? 'buy' : 'neutral'}>{isVip ? 'Enabled' : 'Locked'}</Badge>
            </dd>
          </div>
          <div>
            <dt>Membership status</dt>
            <dd>
              {loading ? (
                'Loading…'
              ) : membership ? (
                <Badge variant={membershipVariant}>{membership.status}</Badge>
              ) : (
                'N/A'
              )}
            </dd>
          </div>
          <div>
            <dt>Membership expires</dt>
            <dd>{membership?.expiresAt ? formatUtcDateTime(membership.expiresAt) : 'N/A'}</dd>
          </div>
          <div>
            <dt>Telegram sync</dt>
            <dd>{membership?.telegramSyncStatus ?? 'N/A'}</dd>
          </div>
          <div>
            <dt>Last sign-in</dt>
            <dd>{user.lastLoginAt ? formatUtcDateTime(user.lastLoginAt) : 'N/A'}</dd>
          </div>
          <div>
            <dt>Member since</dt>
            <dd>{user.createdAt ? formatUtcDateTime(user.createdAt) : 'N/A'}</dd>
          </div>
        </dl>

        {error ? <HintBanner tone="danger">{error}</HintBanner> : null}

        <HintBanner icon={<Crown size={17} style={{ color: 'var(--lav)' }} />}>
          Membership and VIP entitlements are managed authoritatively by City Trader administrators.
          Standard features do not require IB verification.
        </HintBanner>
      </div>
    </section>
  );
}
