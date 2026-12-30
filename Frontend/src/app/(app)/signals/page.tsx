import { Radio } from 'lucide-react';
import { PermissionGuard } from '@/components/auth/auth-guard';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/state-views';

export default function SignalsFoundationPage() {
  return (
    <PermissionGuard requireVip>
      <section className="ct-card">
        <div className="ct-card-head">
          <h2>VIP signals</h2>
          <Badge variant="neutral">Phase 7</Badge>
        </div>
        <EmptyState
          icon={<Radio size={29} strokeWidth={1.8} />}
          title="Live XAUUSD signals scheduled for Phase 7"
          description="Your account has VIP access. Real-time signals and lifecycle history will connect to /api/v1/signals and Socket.IO /signals in Phase 7."
        />
      </section>
    </PermissionGuard>
  );
}
