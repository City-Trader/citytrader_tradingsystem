import { Suspense } from 'react';
import { AurumTradeView } from '@/components/aurum/aurum-trade-view';
import { LoadingState } from '@/components/ui/state-views';

export default function TradePage() {
  return (
    <Suspense fallback={<LoadingState label="Loading trade ticket…" className="py-16" />}>
      <AurumTradeView />
    </Suspense>
  );
}
