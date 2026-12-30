import { Bell } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/state-views';

export default function NotificationsFoundationPage() {
  return (
    <section className="ct-card">
      <div className="ct-card-head">
        <h2>Notifications &amp; alert rules</h2>
        <Badge variant="neutral">Phase 5</Badge>
      </div>
      <EmptyState
        icon={<Bell size={29} strokeWidth={1.8} />}
        title="Notifications scheduled for Phase 5"
        description="In-app notifications, /notifications WebSocket replay, preferences, and custom NewsAlertRule CRUD (/api/v1/news-alerts/rules) will connect in Phase 5."
      />
    </section>
  );
}
