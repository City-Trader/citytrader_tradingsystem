'use client';

import { RefreshCw } from 'lucide-react';
import type { ChartIndicatorToggles } from '@/components/market/xauusd-chart';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { HintBanner } from '@/components/ui/state-views';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import type { BackendIndicatorsResponseDto } from '@/lib/endpoints/market';

export function IndicatorsDialog({
  open,
  onClose,
  toggles,
  onChangeToggles,
  backendIndicators,
  digits,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  toggles: ChartIndicatorToggles;
  onChangeToggles: (next: ChartIndicatorToggles) => void;
  backendIndicators: BackendIndicatorsResponseDto | null;
  digits: number;
  onRefresh: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Indicators">
      <div className="flex flex-col gap-1">
        <ToggleSwitch
          label="EMA 20"
          description="Exponential moving average overlay on chart"
          checked={toggles.ema20}
          onCheckedChange={(checked) => onChangeToggles({ ...toggles, ema20: checked })}
        />
        <ToggleSwitch
          label="SMA 30"
          description="Simple moving average overlay on chart"
          checked={toggles.sma30}
          onCheckedChange={(checked) => onChangeToggles({ ...toggles, sma30: checked })}
        />
        <ToggleSwitch
          label="Volume"
          description="Tick volume histogram"
          checked={toggles.volume}
          onCheckedChange={(checked) => onChangeToggles({ ...toggles, volume: checked })}
        />
      </div>

      <div className="border-t pt-4" style={{ borderColor: 'var(--border)' }}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="m-0 text-[0.94rem] font-semibold">Closed-bar readings</h3>
            {backendIndicators?.isSimulated ? <Badge variant="medium">Simulated</Badge> : null}
          </div>
          <button
            type="button"
            className="ct-icon-btn !h-7 !w-7"
            aria-label="Refresh indicator readings"
            onClick={onRefresh}
          >
            <RefreshCw size={14} />
          </button>
        </div>

        {backendIndicators && backendIndicators.indicators.length > 0 ? (
          <dl className="ct-details">
            {backendIndicators.indicators
              .filter((ind) => ['EMA', 'SMA', 'RSI', 'ATR'].includes(ind.indicator))
              .map((ind) => (
                <div key={`${ind.indicator}-${ind.period}`}>
                  <dt>
                    {ind.indicator} ({ind.period})
                  </dt>
                  <dd>
                    {ind.value !== null && Number.isFinite(ind.value)
                      ? ind.value.toFixed(ind.indicator === 'RSI' ? 2 : digits)
                      : ind.status === 'INSUFFICIENT_DATA'
                        ? 'Warming up'
                        : 'N/A'}
                  </dd>
                </div>
              ))}
          </dl>
        ) : (
          <p className="m-0 text-[0.84rem]" style={{ color: 'var(--muted)' }}>
            Backend closed-bar indicator readings are unavailable right now.
          </p>
        )}
      </div>

      <HintBanner>
        Chart overlays follow live bars for visualization. Readings above come strictly from
        deterministic closed-bar backend calculations (<code>GET /indicators/XAUUSD</code>).
      </HintBanner>

      <button type="button" className="ct-btn ct-btn-accent w-full" onClick={onClose}>
        Done
      </button>
    </Dialog>
  );
}
