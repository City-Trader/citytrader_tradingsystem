'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LockKeyhole, MailCheck, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { EmptyState, LoadingState } from '@/components/ui/state-views';
import { AUTH_ROUTES, sanitizeNextPath } from '@/lib/auth-validation';

/**
 * Protects private workspace routes.
 * - Waits for session initialization before redirecting.
 * - Prevents private-content flash (never renders children when unauthenticated).
 * - Preserves safe internal return paths and prevents redirect loops.
 */
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, status } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (status !== 'unauthenticated') return;
    if (AUTH_ROUTES.has(pathname)) return;
    const safeNext = sanitizeNextPath(pathname);
    const target =
      safeNext === '/' ? '/login' : `/login?next=${encodeURIComponent(safeNext)}`;
    router.replace(target);
  }, [status, pathname, router]);

  if (status === 'initializing') {
    return (
      <main className="grid min-h-dvh place-items-center p-5">
        <LoadingState label="Checking session…" />
      </main>
    );
  }

  if (!user) {
    return (
      <main className="grid min-h-dvh place-items-center p-5">
        <LoadingState label="Redirecting to sign in…" />
      </main>
    );
  }

  return <>{children}</>;
}

/**
 * Client-side UI gate mirroring authoritative backend entitlements.
 * Note: Backend remains strictly authoritative; never relies on UI gating for security.
 */
export function PermissionGuard({
  children,
  requireEmailVerified = false,
  requireVip = false,
  requireAdmin = false,
  fallback,
}: {
  children: React.ReactNode;
  requireEmailVerified?: boolean;
  requireVip?: boolean;
  requireAdmin?: boolean;
  fallback?: React.ReactNode;
}) {
  const { user, isEmailVerified, isVip, isAdmin } = useAuth();

  if (!user) return null;

  if (requireEmailVerified && !isEmailVerified) {
    return (
      fallback ?? (
        <section className="ct-card">
          <EmptyState
            icon={<MailCheck size={29} strokeWidth={1.8} />}
            title="Email verification required"
            description="Please verify your email address before accessing this feature."
            action={
              <Link href="/verify-email" className="ct-btn ct-btn-accent">
                Verify email
              </Link>
            }
          />
        </section>
      )
    );
  }

  if (requireAdmin && !isAdmin) {
    return (
      fallback ?? (
        <section className="ct-card">
          <EmptyState
            icon={<ShieldAlert size={29} strokeWidth={1.8} />}
            title="Restricted access"
            description="Administrator privileges are required to view this section."
            action={
              <Link href="/" className="ct-btn">
                Back to Dashboard
              </Link>
            }
          />
        </section>
      )
    );
  }

  if (requireVip && !isVip) {
    return (
      fallback ?? (
        <section className="ct-card">
          <EmptyState
            icon={<LockKeyhole size={29} strokeWidth={1.8} />}
            title="VIP membership required"
            description="Active XAUUSD signals and signal history require an authorized VIP_MEMBER role. Standard features remain available without IB verification."
            action={
              <Link href="/settings" className="ct-btn ct-btn-accent">
                View membership status
              </Link>
            }
          />
        </section>
      )
    );
  }

  return <>{children}</>;
}
