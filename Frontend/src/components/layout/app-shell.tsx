'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  Clock3,
  Crown,
  LayoutDashboard,
  LockKeyhole,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Radio,
  Settings2,
  ShieldCheck,
  Sun,
  Wallet,
} from 'lucide-react';
import { AccountSwitcher } from '@/components/accounts/account-switcher';
import { useAuth } from '@/components/auth-provider';
import { useAccounts } from '@/components/providers/account-provider';
import { usePageMarketStatus } from '@/hooks/use-page-market-status';
import { executionPolicyLabel, flagLabel } from '@/lib/account-link';
import { useTheme } from '@/components/providers/theme-provider';
import { FeedBadge } from '@/components/ui/badge';
import { BrandMark } from '@/components/ui/brand-mark';
import { Dialog } from '@/components/ui/dialog';
import { HintBanner } from '@/components/ui/state-views';
import { useToast } from '@/components/ui/toast';
import {
  FEED_STATUS_META,
  GOLD_SYMBOL,
  PRIMARY_NAV_ITEMS,
  SECONDARY_ROUTE_HEADINGS,
  type NavItem,
} from '@/lib/constants';
import { formatAgeMs, formatUtcDateTime, getUserInitials } from '@/lib/format';
import css from './app-shell.module.css';

const NAV_ICONS: Record<NavItem['id'], React.ComponentType<{ size?: number; className?: string }>> = {
  dashboard: LayoutDashboard,
  accounts: Wallet,
  calendar: CalendarDays,
  journal: BookOpen,
  analytics: ChartNoAxesCombined,
  signals: Radio,
};

function getPageHeading(pathname: string): string {
  const navMatch = PRIMARY_NAV_ITEMS.find((item) =>
    item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`),
  );
  if (navMatch) return navMatch.heading;
  for (const [prefix, heading] of Object.entries(SECONDARY_ROUTE_HEADINGS)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return heading;
  }
  return 'City Trader';
}

function useUtcClock(): string {
  const [clock, setClock] = useState<string>('—:—:— UTC');

  useEffect(() => {
    const update = () => {
      const now = new Date();
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const mm = String(now.getUTCMinutes()).padStart(2, '0');
      const ss = String(now.getUTCSeconds()).padStart(2, '0');
      setClock(`${hh}:${mm}:${ss} UTC`);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  return clock;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { providersStatus, loadingList, checkingPolicy, refreshAccounts } = useAccounts();
  const { user, loading, logout, isVip } = useAuth();
  const liveMarketStatus = usePageMarketStatus(pathname === '/', user?.id);
  const policyBadgeText = executionPolicyLabel({
    loading: loadingList || checkingPolicy,
    status: providersStatus,
    user,
  });
  const { showToast } = useToast();
  const utcClock = useUtcClock();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [feedDialogOpen, setFeedDialogOpen] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);

  const feedState = liveMarketStatus.connectionState;
  const heading = getPageHeading(pathname);
  const initials = getUserInitials(user?.fullName, user?.email);

  const closeAllDialogs = () => {
    setMobileMenuOpen(false);
    setProfileOpen(false);
    setFeedDialogOpen(false);
    setPolicyOpen(false);
  };

  const handleSignOut = async () => {
    closeAllDialogs();
    await logout();
    showToast('Signed out');
    router.replace('/login');
  };

  const isNavActive = (item: NavItem) =>
    item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="ct-skip">
        Skip to content
      </a>

      <header className={css.header}>
        <div className={`${css.shell} ${css.bar}`}>
          <button
            type="button"
            className={css.hamb}
            aria-label="Open navigation"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(true)}
          >
            <Menu size={23} strokeWidth={1.85} />
          </button>

          <Link href="/" className={css.brand} aria-label="City Trader Dashboard">
            <BrandMark size={34} />
            <span>City Trader</span>
          </Link>

          <nav aria-label="Main" className={css.nav}>
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = NAV_ICONS[item.id];
              const active = isNavActive(item);
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  className={css.navLink}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={18} className={css.navIcon} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className={css.utilities}>
            <button
              type="button"
              className={css.utilBtn}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </button>

            <div className={css.bellWrap}>
              <Link
                href="/notifications"
                className={css.utilBtn}
                aria-label="Notifications"
                title="Notifications"
              >
                <Bell size={20} />
              </Link>
            </div>

            <div className={css.divider} aria-hidden="true" />

            <button
              type="button"
              className={css.userBtn}
              aria-label="Profile and settings"
              aria-expanded={profileOpen}
              onClick={() => setProfileOpen(true)}
            >
              <span className={css.avatar}>{user ? initials : 'CT'}</span>
              <ChevronDown size={15} className={css.userChevron} />
            </button>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className={`${css.shell} ${css.main} flex-1`}>
        <div className={css.toolbar}>
          <div className={css.titleGroup}>
            <h1 className={css.pageTitle}>{heading}</h1>
            <FeedBadge
              state={feedState}
              compact
              onClick={() => setFeedDialogOpen(true)}
              title={pathname === '/' ? 'Market data stream' : 'Market data snapshot'}
            />
          </div>

          <div className={css.tools}>
            <button
              type="button"
              className={css.sourceTime}
              onClick={() => setFeedDialogOpen(true)}
              aria-label={`Current UTC time: ${utcClock}`}
            >
              <Clock3 size={15} />
              <span>{utcClock}</span>
            </button>

            <AccountSwitcher />
          </div>
        </div>

        {children}

        <footer className={css.footer}>
          <button
            type="button"
            className={css.footerBtn}
            onClick={() => setFeedDialogOpen(true)}
          >
            <Activity size={14} />
            <span>{GOLD_SYMBOL} only · {FEED_STATUS_META[feedState].label}</span>
          </button>
          <button
            type="button"
            className={css.footerBtn}
            onClick={() => setPolicyOpen(true)}
          >
            <LockKeyhole size={13} />
            <span>{policyBadgeText}</span>
          </button>
        </footer>
      </main>

      {/* Mobile Navigation Drawer */}
      <Dialog
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="Navigation"
      >
        <nav aria-label="Mobile navigation" className={css.mobileNav}>
          {PRIMARY_NAV_ITEMS.map((item) => {
            const Icon = NAV_ICONS[item.id];
            const active = isNavActive(item);
            return (
              <Link
                key={item.id}
                href={item.href}
                className={css.mobileNavLink}
                aria-current={active ? 'page' : undefined}
                onClick={() => setMobileMenuOpen(false)}
              >
                <Icon size={19} />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <Link
            href="/notifications"
            className={css.mobileNavLink}
            aria-current={pathname.startsWith('/notifications') ? 'page' : undefined}
            onClick={() => setMobileMenuOpen(false)}
          >
            <Bell size={19} />
            <span>Notifications</span>
          </Link>
          <Link
            href="/settings"
            className={css.mobileNavLink}
            aria-current={pathname.startsWith('/settings') ? 'page' : undefined}
            onClick={() => setMobileMenuOpen(false)}
          >
            <Settings2 size={19} />
            <span>Profile &amp; settings</span>
          </Link>
        </nav>
      </Dialog>

      {/* Profile & Preferences Menu */}
      <Dialog
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="Profile"
      >
        <div className={css.profileHead}>
          <span className={css.avatar}>{user ? initials : 'CT'}</span>
          <div className="min-w-0">
            <div className="truncate font-semibold">
              {loading ? 'Checking session…' : user ? user.fullName || user.email : 'Guest session'}
            </div>
            <div className="mt-0.5 truncate text-[0.82rem]" style={{ color: 'var(--muted)' }}>
              {user
                ? `${isVip ? 'VIP Member' : 'Standard Member'} · ${
                    user.emailVerified ? 'Email verified' : 'Email unverified'
                  }`
                : 'Sign in to access private account data'}
            </div>
          </div>
        </div>

        <Link
          href="/signals"
          className={css.menuRow}
          onClick={() => setProfileOpen(false)}
        >
          <Crown size={18} className={css.menuRowIcon} />
          <span>
            Membership &amp; VIP Signals
            <span className={css.menuRowSub}>
              {user ? (isVip ? 'Active VIP entitlement' : 'Standard access') : 'Sign in required'}
            </span>
          </span>
          <ChevronRight size={17} className={css.menuRowChevron} />
        </Link>

        <Link
          href="/settings"
          className={css.menuRow}
          onClick={() => setProfileOpen(false)}
        >
          <Settings2 size={18} className={css.menuRowIcon} />
          <span>Profile &amp; settings</span>
          <ChevronRight size={17} className={css.menuRowChevron} />
        </Link>

        <Link
          href="/notifications"
          className={css.menuRow}
          onClick={() => setProfileOpen(false)}
        >
          <Bell size={18} className={css.menuRowIcon} />
          <span>Notifications &amp; alert rules</span>
          <ChevronRight size={17} className={css.menuRowChevron} />
        </Link>

        <button
          type="button"
          className={css.menuRow}
          onClick={() => {
            setProfileOpen(false);
            setFeedDialogOpen(true);
          }}
        >
          <Activity size={18} className={css.menuRowIcon} />
          <span>Data source</span>
          <ChevronRight size={17} className={css.menuRowChevron} />
        </button>

        <button
          type="button"
          className={css.menuRow}
          onClick={() => {
            setProfileOpen(false);
            setPolicyOpen(true);
          }}
        >
          <ShieldCheck size={18} className={css.menuRowIcon} />
          <span>Execution policy</span>
          <ChevronRight size={17} className={css.menuRowChevron} />
        </button>

        {user ? (
          <button type="button" className={css.menuRow} onClick={handleSignOut}>
            <LogOut size={18} className={css.menuRowIcon} />
            <span>Sign out</span>
          </button>
        ) : (
          <Link
            href="/login"
            className="ct-btn ct-btn-accent mt-2 w-full"
            onClick={() => setProfileOpen(false)}
          >
            <LogIn size={17} />
            <span>Sign in</span>
          </Link>
        )}
      </Dialog>

      {/* Data Source Dialog */}
      <Dialog
        open={feedDialogOpen}
        onClose={() => setFeedDialogOpen(false)}
        title="Market data status"
      >
        <dl className="ct-details">
          <div>
            <dt>Instrument scope</dt>
            <dd>{GOLD_SYMBOL} only</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{pathname === '/' ? 'Dashboard stream' : 'API snapshot · 30s'}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{FEED_STATUS_META[feedState].label}</dd>
          </div>
          <div>
            <dt>Provider</dt>
            <dd>{liveMarketStatus.provider ?? 'N/A'}</dd>
          </div>
          <div>
            <dt>Broker server</dt>
            <dd>{liveMarketStatus.brokerServer ?? 'N/A'}</dd>
          </div>
          <div>
            <dt>Simulated data</dt>
            <dd>
              {liveMarketStatus.isSimulated === null
                ? 'N/A'
                : liveMarketStatus.isSimulated
                  ? 'Yes (MOCK)'
                  : 'No'}
            </dd>
          </div>
          <div>
            <dt>{pathname === '/' ? 'Quote age' : 'Quote age at check'}</dt>
            <dd>{formatAgeMs(liveMarketStatus.quoteAgeMs)}</dd>
          </div>
          <div>
            <dt>Last updated</dt>
            <dd>
              {liveMarketStatus.updatedAt
                ? formatUtcDateTime(liveMarketStatus.updatedAt, { includeSeconds: true })
                : 'N/A'}
            </dd>
          </div>
          <div>
            <dt>24h statistics</dt>
            <dd>N/A (not provided by backend)</dd>
          </div>
        </dl>
        <HintBanner tone={liveMarketStatus.isSimulated ? 'amber' : 'neutral'}>
          {liveMarketStatus.dataWarning ?? FEED_STATUS_META[feedState].description}
        </HintBanner>
        <button
          type="button"
          className="ct-btn ct-btn-accent w-full"
          onClick={() => setFeedDialogOpen(false)}
        >
          Done
        </button>
      </Dialog>

      {/* Execution Policy Dialog */}
      <Dialog
        open={policyOpen}
        onClose={() => setPolicyOpen(false)}
        title="Execution policy"
      >
        <HintBanner tone={providersStatus?.emergencyStopActive === true ? 'danger' : 'amber'} icon={<LockKeyhole size={17} />}>
          {providersStatus?.emergencyStopActive === true
            ? `Emergency stop is active.${
                typeof providersStatus.emergencyStopReason === 'string' &&
                providersStatus.emergencyStopReason.trim()
                  ? ` Reason: ${providersStatus.emergencyStopReason.trim()}`
                  : ''
              }`
            : 'This interface is read-only. You cannot place, modify or close orders.'}
        </HintBanner>
        <dl className="ct-details">
          <div>
            <dt>Global trading</dt>
            <dd>{flagLabel(providersStatus?.globalTradingEnabled)}</dd>
          </div>
          <div>
            <dt>Live trading</dt>
            <dd>{flagLabel(providersStatus?.liveTradingEnabled)}</dd>
          </div>
          <div>
            <dt>Order permission</dt>
            <dd>{flagLabel(user?.entitlements?.tradeExecution)}</dd>
          </div>
          <div>
            <dt>Emergency stop</dt>
            <dd>{flagLabel(providersStatus?.emergencyStopActive)}</dd>
          </div>
          <div>
            <dt>Upstream terminal read-only</dt>
            <dd>NOT_VERIFIED</dd>
          </div>
        </dl>
        <p
          className="m-0 border-t pt-3 text-[0.86rem] leading-[1.55]"
          style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
        >
          The broker has not confirmed read-only access on the terminal. The server flags
          above describe City Trader only.
        </p>
        <button type="button" className="ct-btn w-full" disabled={loadingList || checkingPolicy}
          onClick={() => void refreshAccounts()}>
          {loadingList || checkingPolicy ? 'Checking…' : 'Refresh server flags'}
        </button>
        <button
          type="button"
          className="ct-btn ct-btn-accent w-full"
          onClick={() => setPolicyOpen(false)}
        >
          Done
        </button>
      </Dialog>
    </div>
  );
}
