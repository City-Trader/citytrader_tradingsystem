import { ChartNoAxesCombined } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/state-views';

export default function AnalyticsFoundationPage() {
  return (
    <section className="ct-card">
      <div className="ct-card-head">
        <h2>XAUUSD performance</h2>
        <Badge variant="neutral">Phase 6</Badge>
      </div>
      <EmptyState
        icon={<ChartNoAxesCombined size={29} strokeWidth={1.8} />}
        title="Analytics scheduled for Phase 6"
        description="Server-computed XAUUSD closed-trade metrics, cumulative P&L curves, and honest empty/N/A states (including null equity drawdown) will connect to /api/v1/analytics/* in Phase 6."
      />
    </section>
  );
}
