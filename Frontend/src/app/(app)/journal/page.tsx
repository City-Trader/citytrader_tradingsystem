import { BookOpen } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { EmptyState, HintBanner } from '@/components/ui/state-views';

export default function JournalFoundationPage() {
  return (
    <div className="flex flex-col gap-[var(--space)]">
      <HintBanner>
        Scope notice: XAUUSD-only filtering will be enforced on journal entries. Unfiltered
        account-wide CSV exports are intentionally withheld until backend symbol filtering is
        available.
      </HintBanner>
      <section className="ct-card">
        <div className="ct-card-head">
          <h2>XAUUSD trades</h2>
          <Badge variant="neutral">Phase 6</Badge>
        </div>
        <EmptyState
          icon={<BookOpen size={29} strokeWidth={1.8} />}
          title="Trading journal scheduled for Phase 6"
          description="Manual notes, CSV preview-and-confirm import, and authorized broker history import will connect to /api/v1/journal/* in Phase 6."
        />
      </section>
    </div>
  );
}
