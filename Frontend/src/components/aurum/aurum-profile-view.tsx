'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  EyeOff,
  Landmark,
  LogOut,
  Moon,
  Radio,
  Settings2,
} from 'lucide-react';
import { AurumAccountBanner } from '@/components/aurum/aurum-account-banner';
import { useAuth } from '@/components/auth-provider';
import { useAccounts } from '@/components/providers/account-provider';
import { useTheme } from '@/components/providers/theme-provider';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/toast';
import { getUserInitials } from '@/lib/format';
import { cn } from '@/lib/utils';
import css from './aurum.module.css';

const WORKSPACE_LINKS = [
  { href: '/accounts', label: 'MT5 accounts', Icon: Landmark },
  { href: '/pnl', label: 'P&L calendar', Icon: CalendarDays },
  { href: '/calendar', label: 'Economic calendar', Icon: CalendarDays },
  { href: '/journal', label: 'Trading journal', Icon: BookOpen },
  { href: '/analytics', label: 'Analytics', Icon: ChartNoAxesCombined },
  { href: '/signals', label: 'VIP signals', Icon: Radio },
  { href: '/notifications', label: 'Notifications', Icon: Bell },
  { href: '/settings', label: 'Settings & security', Icon: Settings2 },
] as const;

export function AurumProfileView() {
  const router = useRouter();
  const { user, isVip, logout } = useAuth();
  const { hideBalances, toggleHideBalances } = useAccounts();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const initials = getUserInitials(user?.fullName, user?.email);

  const handleSignOut = async () => {
    await logout();
    showToast('Signed out');
    router.replace('/login');
  };

  return (
    <div className={css.profileGrid}>
      <div className={css.mainCol}>
        <section className={css.profileUserCard} aria-label="Account profile">
          <div className={css.avatarLg}>{user ? initials : 'CT'}</div>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-[1.16rem] font-semibold">
              {user?.fullName || user?.email || 'Trader'}
            </h2>
            <p className="m-0 mt-0.5 truncate text-[0.84rem]" style={{ color: 'var(--muted)' }}>
              {user?.email ?? 'Not signed in'}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge variant={isVip ? 'demo' : 'neutral'}>
                {isVip ? 'VIP Member' : 'Standard'}
              </Badge>
              <Badge variant={user?.emailVerified ? 'buy' : 'medium'}>
                {user?.emailVerified ? 'Email verified' : 'Unverified'}
              </Badge>
            </div>
          </div>
        </section>

        <AurumAccountBanner />
      </div>

      <div className={css.sideCol}>
        <section className={css.groupCard} aria-label="Workspace links">
          <h2>Workspace</h2>
          {WORKSPACE_LINKS.map(({ href, label, Icon }) => (
            <Link key={href} href={href} className={css.linkRow}>
              <Icon size={18} className={css.linkRowIcon} />
              <span>{label}</span>
              <ChevronRight size={17} className="ml-auto" style={{ color: 'var(--muted)' }} />
            </Link>
          ))}
        </section>

        <section className={css.groupCard} aria-label="Preferences">
          <h2>Preferences</h2>

          <button
            type="button"
            className={css.linkRow}
            role="switch"
            aria-checked={theme === 'dark'}
            onClick={toggleTheme}
          >
            <Moon size={18} className={css.linkRowIcon} />
            <span>Dark mode</span>
            <span className={cn(css.toggle, 'ml-auto', theme === 'dark' && css.toggleOn)} aria-hidden="true">
              <i />
            </span>
          </button>

          <button
            type="button"
            className={css.linkRow}
            role="switch"
            aria-checked={hideBalances}
            onClick={toggleHideBalances}
          >
            <EyeOff size={18} className={css.linkRowIcon} />
            <span>Hide amounts</span>
            <span className={cn(css.toggle, 'ml-auto', hideBalances && css.toggleOn)} aria-hidden="true">
              <i />
            </span>
          </button>

          <button type="button" className={css.linkRow} onClick={() => void handleSignOut()}>
            <LogOut size={18} className={css.linkRowIcon} />
            <span style={{ color: 'var(--red)' }}>Sign out</span>
          </button>
        </section>
      </div>
    </div>
  );
}
