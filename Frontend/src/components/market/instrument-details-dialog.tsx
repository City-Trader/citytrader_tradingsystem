'use client';

import { Badge } from '@/components/ui/badge';
import { GoldMark } from '@/components/ui/brand-mark';
import { Dialog } from '@/components/ui/dialog';
import { HintBanner } from '@/components/ui/state-views';
import { GOLD_SYMBOL } from '@/lib/constants';
import type {
  BackendQuoteSnapshotDto,
  BackendSymbolSpecDto,
} from '@/lib/endpoints/market';
import { formatAgeMs, formatPrice } from '@/lib/format';

export function InstrumentDetailsDialog({
  open,
  onClose,
  spec,
  quote,
}: {
  open: boolean;
  onClose: () => void;
  spec: BackendSymbolSpecDto | null;
  quote: BackendQuoteSnapshotDto | null;
}) {
  const digits = quote?.digits ?? spec?.digits ?? 2;

  return (
    <Dialog open={open} onClose={onClose} title="Instrument details">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <GoldMark size={32} />
          <div>
            <strong className="block text-[1rem]">{GOLD_SYMBOL}</strong>
            <span className="text-[0.78rem]" style={{ color: 'var(--muted)' }}>
              {spec?.description || 'Gold vs US Dollar'}
            </span>
          </div>
        </div>
        {spec?.isMockSpec || quote?.isSimulated ? (
          <Badge variant="medium">Simulated / Mock</Badge>
        ) : spec ? (
          <Badge variant="demo">{spec.provider}</Badge>
        ) : (
          <Badge variant="neutral">N/A</Badge>
        )}
      </div>

      <dl className="ct-details !gap-[9px] !text-[0.86rem]">
        <div>
          <dt>Bid / Ask</dt>
          <dd>
            {quote
              ? `${formatPrice(quote.bid, digits)} / ${formatPrice(quote.ask, digits)}`
              : 'N/A'}
          </dd>
        </div>
        <div>
          <dt>Spread</dt>
          <dd>{quote ? formatPrice(quote.spread, digits) : 'N/A'}</dd>
        </div>
        <div>
          <dt>Quote age</dt>
          <dd>{quote ? formatAgeMs(quote.ageMs) : 'N/A'}</dd>
        </div>
        <div>
          <dt>Price basis</dt>
          <dd>{spec?.priceBasis ?? 'N/A'}</dd>
        </div>
        <div>
          <dt>Broker symbol / server</dt>
          <dd>
            {spec ? `${spec.brokerSymbol} · ${spec.brokerServer}` : 'N/A'}
          </dd>
        </div>
        <div>
          <dt>Digits / Point</dt>
          <dd>{spec ? `${spec.digits} / ${spec.point}` : 'N/A'}</dd>
        </div>
        <div>
          <dt>Tick size / Tick value</dt>
          <dd>{spec ? `${spec.tickSize} / ${spec.tickValue}` : 'N/A'}</dd>
        </div>
        <div>
          <dt>Contract size</dt>
          <dd>{spec?.contractSize ?? 'N/A'}</dd>
        </div>
        <div>
          <dt>Lot min / max / step</dt>
          <dd>
            {spec ? `${spec.minLot} / ${spec.maxLot} / ${spec.lotStep}` : 'N/A'}
          </dd>
        </div>
        <div>
          <dt>Stops / Freeze level (pts)</dt>
          <dd>
            {spec ? `${spec.stopsLevelPoints} / ${spec.freezeLevelPoints}` : 'N/A'}
          </dd>
        </div>
        <div>
          <dt>24h statistics</dt>
          <dd>N/A (not provided by backend)</dd>
        </div>
      </dl>

      {spec?.isMockSpec ? (
        <HintBanner tone="amber">
          Contract specifications above are simulated mock values — not live broker trading rules.
        </HintBanner>
      ) : null}

      <button type="button" className="ct-btn ct-btn-accent w-full" onClick={onClose}>
        Done
      </button>
    </Dialog>
  );
}
