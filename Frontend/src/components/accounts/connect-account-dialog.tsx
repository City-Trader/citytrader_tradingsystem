'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, LockKeyhole, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { useAccounts } from '@/components/providers/account-provider';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { HintBanner } from '@/components/ui/state-views';
import { useToast } from '@/components/ui/toast';
import {
  formatAccountErrorMessage,
  formatAccountLoginValidationError,
  formatServerCodeValidationError,
} from '@/lib/adapters/account.adapter';
import type { BrokerProviderType, TradingProviderHealthDto } from '@/types/domain';

const FALLBACK_PROVIDERS: TradingProviderHealthDto[] = [
  {
    provider: 'MOCK',
    configured: true,
    isSimulated: true,
    supportsLiveTrading: false,
    message: 'Simulated MOCK demo provider (non-production only).',
  },
  {
    provider: 'METARPC',
    configured: false,
    isSimulated: false,
    supportsLiveTrading: false,
    message: 'Not configured on this backend instance.',
  },
  {
    provider: 'LIRUNEX_OFFICIAL',
    configured: false,
    isSimulated: false,
    supportsLiveTrading: false,
    message: 'Provider not configured.',
  },
  {
    provider: 'METAAPI',
    configured: false,
    isSimulated: false,
    supportsLiveTrading: false,
    message: 'Provider not configured.',
  },
  {
    provider: 'MT5_BRIDGE',
    configured: false,
    isSimulated: false,
    supportsLiveTrading: false,
    message: 'Provider not configured.',
  },
];

export function ConnectAccountDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { isEmailVerified } = useAuth();
  const { providersStatus, connectDemoAccount } = useAccounts();
  const { showToast } = useToast();

  const providers = useMemo(
    () => providersStatus?.providers ?? FALLBACK_PROVIDERS,
    [providersStatus],
  );

  const defaultProvider = useMemo<BrokerProviderType>(() => {
    const active = providersStatus?.activeTradingAccountProvider;
    if (active && providers.some((p) => p.provider === active && p.configured)) return active;
    const configured = providers.find((p) => p.configured);
    return configured?.provider ?? 'MOCK';
  }, [providers, providersStatus]);

  const [provider, setProvider] = useState<BrokerProviderType>(defaultProvider);
  const [accountLogin, setAccountLogin] = useState('');
  const [brokerServerCode, setBrokerServerCode] = useState('MOCK-DEMO-01');
  const [accountLabel, setAccountLabel] = useState('');
  const [accountType, setAccountType] = useState<'DEMO' | 'CENT_DEMO'>('DEMO');
  const [currency, setCurrency] = useState<'USD' | 'USC'>('USD');
  const [credentialSecret, setCredentialSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const activeProvider = providersStatus?.activeTradingAccountProvider ?? 'MOCK';
  const selectedProviderMeta = providers.find((p) => p.provider === provider) ?? providers[0];
  const isProviderConfigured = Boolean(selectedProviderMeta?.configured);
  const isProviderActive = isProviderConfigured && selectedProviderMeta?.provider === activeProvider;

  const resetSensitiveFields = () => {
    setCredentialSecret('');
    setShowSecret(false);
    setFormError(null);
    setLoginError(null);
    setServerError(null);
  };

  const handleClose = () => {
    if (submitting) return;
    resetSensitiveFields();
    onClose();
  };

  const handleTypeChange = (next: 'DEMO' | 'CENT_DEMO') => {
    setAccountType(next);
    setCurrency(next === 'CENT_DEMO' ? 'USC' : 'USD');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (!isEmailVerified) {
      setFormError('Verify your email address before linking a demo account.');
      return;
    }

    const lErr = formatAccountLoginValidationError(accountLogin);
    const sErr = formatServerCodeValidationError(brokerServerCode);
    setLoginError(lErr);
    setServerError(sErr);
    if (lErr || sErr) return;

    if (!isProviderActive) {
      setFormError(
        `Provider '${provider}' is not active on this backend (currently running '${activeProvider}'). Switch TRADING_ACCOUNT_PROVIDER=${provider} and restart backend to use it.`,
      );
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      const secretToSend = credentialSecret.trim() || undefined;
      // Clear secret from component state as early as possible before awaiting network response.
      setCredentialSecret('');
      setShowSecret(false);

      const created = await connectDemoAccount({
        provider,
        accountLogin: accountLogin.trim(),
        brokerServerCode: brokerServerCode.trim() || undefined,
        accountLabel: accountLabel.trim() || undefined,
        accountType,
        currency,
        credentialSecret: secretToSend,
        enableDemoSimulation: false,
      });

      setAccountLogin('');
      setAccountLabel('');
      showToast(
        created.isSimulated
          ? 'Connected simulated MOCK demo account'
          : 'Connected read-only DEMO account',
      );
      onClose();
    } catch (err) {
      setFormError(formatAccountErrorMessage(err, 'Failed to connect demo account.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} title="Connect demo account">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {!isEmailVerified ? (
          <HintBanner tone="amber" icon={<ShieldAlert size={17} />}>
            <div className="flex flex-col gap-1.5">
              <span>
                Email verification is required by the backend (<code>EmailVerifiedGuard</code>)
                before connecting broker accounts.
              </span>
              <Link href="/verify-email" className="font-semibold underline" onClick={handleClose}>
                Verify email address
              </Link>
            </div>
          </HintBanner>
        ) : (
          <HintBanner tone="amber" icon={<LockKeyhole size={17} />}>
            Only <strong>DEMO</strong> and <strong>CENT_DEMO</strong> accounts are permitted. LIVE
            accounts and order execution are strictly blocked.
          </HintBanner>
        )}

        {formError ? (
          <div
            role="alert"
            className="rounded-[10px] border px-3.5 py-2.5 text-[0.84rem] leading-[1.45]"
            style={{
              background: 'var(--red-bg)',
              borderColor: 'var(--red-border)',
              color: 'var(--red)',
            }}
          >
            {formError}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="connect-provider" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
            Provider
          </label>
          <select
            id="connect-provider"
            name="provider"
            value={provider}
            onChange={(e) => {
              const next = e.target.value as BrokerProviderType;
              setProvider(next);
              if (next === 'MOCK' && !brokerServerCode.trim()) {
                setBrokerServerCode('MOCK-DEMO-01');
              } else if (next !== 'MOCK' && brokerServerCode.trim() === 'MOCK-DEMO-01') {
                setBrokerServerCode('');
              }
              setFormError(null);
            }}
            disabled={submitting}
            className="min-h-[42px] w-full rounded-[9px] border px-3 text-[0.9rem]"
            style={{
              background: 'var(--subtle)',
              borderColor: 'var(--border)',
              color: 'var(--text)',
            }}
          >
            {providers.map((p) => {
              const pActive = p.configured && p.provider === activeProvider;
              const statusText = pActive
                ? p.isSimulated
                  ? '(Simulated · Active)'
                  : '(Active)'
                : p.configured
                  ? '(Configured · Inactive)'
                  : '(Not configured)';
              return (
                <option key={p.provider} value={p.provider}>
                  {p.provider} {statusText}
                </option>
              );
            })}
          </select>
          <div className="flex flex-wrap items-center gap-2 text-[0.78rem]" style={{ color: 'var(--muted)' }}>
            {isProviderActive ? (
              <Badge variant={selectedProviderMeta?.isSimulated ? 'medium' : 'buy'}>
                {selectedProviderMeta?.isSimulated ? 'Simulated · Active' : 'Active'}
              </Badge>
            ) : isProviderConfigured ? (
              <Badge variant="medium">Standby · Inactive</Badge>
            ) : (
              <Badge variant="neutral">Not configured</Badge>
            )}
            <span>
              {isProviderConfigured && !isProviderActive
                ? `Backend is currently running '${activeProvider}'. Set TRADING_ACCOUNT_PROVIDER=${provider} (and METARPC_ENABLED=true for MetaRPC) and restart backend to enable.`
                : selectedProviderMeta?.message}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 max-[520px]:grid-cols-1">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="connect-account-type" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
              Account type
            </label>
            <select
              id="connect-account-type"
              name="accountType"
              value={accountType}
              onChange={(e) => handleTypeChange(e.target.value as 'DEMO' | 'CENT_DEMO')}
              disabled={submitting}
              className="min-h-[42px] w-full rounded-[9px] border px-3 text-[0.9rem]"
              style={{
                background: 'var(--subtle)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            >
              <option value="DEMO">DEMO (Standard)</option>
              <option value="CENT_DEMO">CENT_DEMO (Cent)</option>
              <option value="LIVE" disabled>
                LIVE — Blocked
              </option>
              <option value="CENT_LIVE" disabled>
                CENT_LIVE — Blocked
              </option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="connect-currency" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
              Currency
            </label>
            <select
              id="connect-currency"
              name="currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as 'USD' | 'USC')}
              disabled={submitting}
              className="min-h-[42px] w-full rounded-[9px] border px-3 text-[0.9rem]"
              style={{
                background: 'var(--subtle)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            >
              <option value="USD">USD (US Dollar)</option>
              <option value="USC">USC (US Cent)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="connect-login" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
            MT5 account login <span style={{ color: 'var(--red)' }}>*</span>
          </label>
          <input
            id="connect-login"
            name="accountLogin"
            type="text"
            autoComplete="off"
            inputMode="text"
            placeholder="e.g. 500123456"
            value={accountLogin}
            onChange={(e) => {
              setAccountLogin(e.target.value);
              if (loginError) setLoginError(null);
            }}
            disabled={submitting}
            aria-invalid={Boolean(loginError)}
            aria-describedby={loginError ? 'connect-login-err' : undefined}
            className="min-h-[42px] w-full rounded-[9px] border px-3 text-[0.9rem]"
            style={{
              background: 'var(--subtle)',
              borderColor: loginError ? 'var(--red)' : 'var(--border)',
              color: 'var(--text)',
            }}
          />
          {loginError ? (
            <span id="connect-login-err" className="text-[0.78rem]" style={{ color: 'var(--red)' }}>
              {loginError}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3 max-[520px]:grid-cols-1">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="connect-server" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
              Server code
            </label>
            <input
              id="connect-server"
              name="brokerServerCode"
              type="text"
              autoComplete="off"
              placeholder={provider === 'MOCK' ? 'MOCK-DEMO-01' : 'e.g. MetaQuotes-Demo'}
              value={brokerServerCode}
              onChange={(e) => {
                setBrokerServerCode(e.target.value);
                if (serverError) setServerError(null);
              }}
              disabled={submitting}
              aria-invalid={Boolean(serverError)}
              className="min-h-[42px] w-full rounded-[9px] border px-3 text-[0.9rem]"
              style={{
                background: 'var(--subtle)',
                borderColor: serverError ? 'var(--red)' : 'var(--border)',
                color: 'var(--text)',
              }}
            />
            {serverError ? (
              <span className="text-[0.78rem]" style={{ color: 'var(--red)' }}>
                {serverError}
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="connect-label" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
              Label (optional)
            </label>
            <input
              id="connect-label"
              name="accountLabel"
              type="text"
              autoComplete="off"
              maxLength={120}
              placeholder="Demo Gold Read-Only"
              value={accountLabel}
              onChange={(e) => setAccountLabel(e.target.value)}
              disabled={submitting}
              className="min-h-[42px] w-full rounded-[9px] border px-3 text-[0.9rem]"
              style={{
                background: 'var(--subtle)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="connect-secret" className="text-[0.84rem] font-medium" style={{ color: 'var(--label)' }}>
            Investor password / secret (optional for MOCK)
          </label>
          <div className="relative flex items-center">
            <input
              id="connect-secret"
              name="credentialSecret"
              type={showSecret ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder={provider === 'MOCK' ? 'Not required for MOCK accounts' : 'Encrypted server-side'}
              value={credentialSecret}
              onChange={(e) => setCredentialSecret(e.target.value)}
              disabled={submitting}
              className="min-h-[42px] w-full rounded-[9px] border pl-3 pr-10 text-[0.9rem]"
              style={{
                background: 'var(--subtle)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            />
            <button
              type="button"
              onClick={() => setShowSecret((prev) => !prev)}
              aria-label={showSecret ? 'Hide secret' : 'Show secret'}
              className="ct-icon-btn absolute right-1 !h-8 !w-8"
              tabIndex={-1}
            >
              {showSecret ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          <span className="text-[0.76rem]" style={{ color: 'var(--hint)' }}>
            Never stored in browser storage or logs. MetaRPC API keys are managed server-side only.
          </span>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t pt-3.5" style={{ borderColor: 'var(--border)' }}>
          <button type="button" className="ct-btn" onClick={handleClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="submit"
            className="ct-btn ct-btn-accent"
            disabled={submitting || !isEmailVerified || !isProviderActive}
          >
            {submitting ? 'Connecting…' : 'Connect demo account'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
