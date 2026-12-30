import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';
import { AuthCardLayout } from '@/components/auth/auth-card-layout';
import { LoadingState } from '@/components/ui/state-views';

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthCardLayout title="Sign in" subtitle="Loading sign-in form…">
          <LoadingState label="Loading…" className="py-10" />
        </AuthCardLayout>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
