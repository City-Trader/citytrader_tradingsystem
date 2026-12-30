'use client';

import React from 'react';
import { AccountProvider } from '@/components/providers/account-provider';
import { AuthProvider } from '@/components/auth-provider';
import { MarketStatusProvider } from '@/components/providers/market-status-provider';
import { ThemeProvider } from '@/components/providers/theme-provider';
import { ToastProvider } from '@/components/ui/toast';

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <AccountProvider>
            <MarketStatusProvider>{children}</MarketStatusProvider>
          </AccountProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
