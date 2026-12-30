import { Suspense } from 'react';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { LoadingState } from '@/components/ui/state-views';

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <AuthCardLayout title="Reset password" subtitle="Loading reset form…">
          <LoadingState label="Loading…" className="py-10" />
        </AuthCardLayout>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
