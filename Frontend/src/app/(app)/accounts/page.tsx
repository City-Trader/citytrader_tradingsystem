import React, { Suspense } from 'react';
import { AccountsView } from '@/components/accounts/accounts-view';
import { LoadingState } from '@/components/ui/state-views';

export default function AccountsPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading accounts…" />}>
      <AccountsView />
    </Suspense>
  );
}
