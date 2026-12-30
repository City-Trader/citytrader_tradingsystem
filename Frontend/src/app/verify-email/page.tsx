import { Suspense } from 'react';
import { VerifyEmailView } from '@/components/auth/verify-email-view';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { LoadingState } from '@/components/ui/state-views';

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <AuthCardLayout title="Verify email" subtitle="Loading verification screen…">
          <LoadingState label="Loading…" className="py-10" />
        </AuthCardLayout>
      }
    >
      <VerifyEmailView />
    </Suspense>
  );
}
