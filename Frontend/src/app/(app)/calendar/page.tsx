import { CalendarDays } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/state-views';

export default function CalendarFoundationPage() {
  return (
    <section className="ct-card">
      <div className="ct-card-head">
        <h2>USD events</h2>
        <Badge variant="neutral">Phase 5</Badge>
      </div>
      <EmptyState
        icon={<CalendarDays size={29} strokeWidth={1.8} />}
        title="Economic calendar scheduled for Phase 5"
        description="USD high-impact events, UTC/local switching, and alert rules will connect to /api/v1/economic-calendar/* in Phase 5."
      />
    </section>
  );
}
