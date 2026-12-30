'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { LockKeyhole, RefreshCw } from 'lucide-react';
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

type DialogProps = { open: boolean; onClose: () => void };

export function ConnectAccountDialog({ open, onClose }: DialogProps) {
  const { user } = useAuth();
  const { linkDecision: decision, loadingList, checkingPolicy, refreshAccounts } = useAccounts();
  const [submitting, setSubmitting] = useState(false);

  return (
    <Dialog open={open} onClose={() => { if (!submitting) onClose(); }} title="Connect demo account">
      {open && !loadingList && decision.provider ? (
        <DemoForm
          key={decision.provider}
          provider={decision.provider}
          checking={checkingPolicy}
          submitting={submitting}
          setSubmitting={setSubmitting}
          onClose={onClose}
        />
      ) : (
        <>
          <HintBanner tone={loadingList ? 'neutral' : 'amber'} icon={<LockKeyhole size={17} />}>
            <span role="status">{loadingList ? 'Checking account provider…' : decision.reason}</span>
          </HintBanner>
          {!loadingList && user && user.emailVerified !== true && (
            <Link href="/verify-email" className="font-semibold underline" onClick={onClose}>
              Verify email address
            </Link>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="ct-btn" onClick={onClose}>Close</button>
            <button
              type="button" className="ct-btn ct-btn-accent" disabled={loadingList || checkingPolicy}
              onClick={() => void refreshAccounts()}
            >
              <RefreshCw size={15} className={loadingList || checkingPolicy ? 'animate-spin' : undefined} />
              <span>{loadingList || checkingPolicy ? 'Checking…' : 'Refresh status'}</span>
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

function DemoForm({ provider, checking, submitting, setSubmitting, onClose }: {
  provider: 'MOCK' | 'METARPC';
  checking: boolean;
  submitting: boolean;
  setSubmitting: (value: boolean) => void;
  onClose: () => void;
}) {
  const { connectDemoAccount } = useAccounts();
  const { showToast } = useToast();
  const [accountLogin, setAccountLogin] = useState('');
  const [brokerServerCode, setBrokerServerCode] = useState(provider === 'MOCK' ? 'MOCK-DEMO-01' : '');
  const [accountLabel, setAccountLabel] = useState('');
  const [accountType, setAccountType] = useState<'DEMO' | 'CENT_DEMO'>('DEMO');
  const [currency, setCurrency] = useState<'USD' | 'USC'>('USD');
  const [formError, setFormError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const handleTypeChange = (next: 'DEMO' | 'CENT_DEMO') => {
    setAccountType(next);
    setCurrency(next === 'CENT_DEMO' ? 'USC' : 'USD');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || checking) return;

    const lErr = formatAccountLoginValidationError(accountLogin);
    const sErr = formatServerCodeValidationError(brokerServerCode);
    setLoginError(lErr);
    setServerError(sErr);
    if (lErr || sErr) return;

    setSubmitting(true);
    setFormError(null);
    try {
      const created = await connectDemoAccount({
        provider,
        accountLogin: accountLogin.trim(),
        brokerServerCode: brokerServerCode.trim() || undefined,
        accountLabel: accountLabel.trim() || undefined,
        accountType,
        currency,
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
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{provider}</span>
        <Badge variant={provider === 'MOCK' ? 'medium' : 'lavender'}>
          {provider === 'MOCK' ? 'Simulated' : 'Read-only demo'}
        </Badge>
      </div>
      <HintBanner tone="neutral" icon={<LockKeyhole size={17} />}>
        {checking && !submitting
          ? 'Checking eligibility before allowing account linking…'
          : provider === 'MOCK'
            ? 'Use a test login only. This account uses simulated data.'
            : 'Use the demo login authorized on the server. City Trader cannot place or change orders.'}
      </HintBanner>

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
            Server code (optional)
          </label>
          <input
            id="connect-server"
            name="brokerServerCode"
            type="text"
            autoComplete="off"
            placeholder={provider === 'MOCK' ? 'MOCK-DEMO-01' : 'Server default'}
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

      <div className="flex flex-wrap justify-end gap-2 border-t pt-3.5" style={{ borderColor: 'var(--border)' }}>
        <button type="button" className="ct-btn" onClick={onClose} disabled={submitting}>
          Cancel
        </button>
        <button
          type="submit"
          className="ct-btn ct-btn-accent"
          disabled={submitting || checking || !accountLogin.trim()}
        >
          {submitting
            ? 'Verifying & connecting…'
            : checking
              ? 'Checking eligibility…'
              : 'Connect demo account'}
        </button>
      </div>
    </form>
  );
}
