'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Copy,
  Link2,
  Minus,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Unplug,
} from 'lucide-react';
import { useAuth } from '@/components/auth-provider';
import { useAccounts } from '@/components/providers/account-provider';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import {
  createEaEnrollment,
  fetchEaConnection,
  fetchEaExecutions,
  fetchEaPendingOrders,
  fetchEaRiskLimits,
  reconcileEaExecution,
  revokeEaCredentials,
  submitEaMarketOrder,
  submitEaPendingOrder,
  updateEaRiskLimits,
  type EaConnectionView,
  type EaEnrollmentCreatedView,
  type EaExecutionRequestView,
  type EaPendingOrderType,
  type EaRiskLimitView,
} from '@/lib/endpoints/ea-demo';
import { formatPrice, formatUtcDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { PendingOrderDto } from '@/types/domain';
import css from './aurum.module.css';

export interface AurumOrderTicketProps {
  initialSide?: 'BUY' | 'SELL';
  fallbackBid?: string | null;
  fallbackAsk?: string | null;
  showHistory?: boolean;
  onPendingOrdersLoaded?: (orders: PendingOrderDto[]) => void;
}

export function AurumOrderTicket({
  initialSide = 'BUY',
  fallbackBid = null,
  fallbackAsk = null,
  showHistory = false,
  onPendingOrdersLoaded,
}: AurumOrderTicketProps) {
  const { hasPermission } = useAuth();
  const { selectedAccount, exposureData, refreshAccounts, setAuthorizedBrokerSymbol } = useAccounts();
  const { showToast } = useToast();

  const [conn, setConn] = useState<EaConnectionView | null>(null);
  const [risk, setRisk] = useState<EaRiskLimitView | null>(null);
  const [executions, setExecutions] = useState<EaExecutionRequestView[]>([]);
  const [loading, setLoading] = useState(false);

  const [mode, setMode] = useState<'MARKET' | 'PENDING'>('MARKET');
  const [pendingType, setPendingType] = useState<EaPendingOrderType>('BUY_LIMIT');
  const [side, setSide] = useState<'BUY' | 'SELL'>(initialSide);
  const [volume, setVolume] = useState('0.01');
  const [entryPrice, setEntryPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitGuardRef = useRef(false);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollLabel, setEnrollLabel] = useState('My MT5 Demo EA');
  const [enrollSymbol, setEnrollSymbol] = useState('XAUUSD');
  const [enrollLogin, setEnrollLogin] = useState('');
  const [enrollServer, setEnrollServer] = useState('');
  const [enrollResult, setEnrollResult] = useState<EaEnrollmentCreatedView | null>(null);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [riskOpen, setRiskOpen] = useState(false);

  const isEaAccount = selectedAccount?.provider === 'EA_BRIDGE';
  const hasExecPermission = hasPermission('trading:execute:ea-demo');

  const loadEaData = useCallback(async () => {
    if (!selectedAccount || selectedAccount.provider !== 'EA_BRIDGE') {
      setConn(null);
      setRisk(null);
      setExecutions([]);
      onPendingOrdersLoaded?.([]);
      return;
    }
    setLoading(true);
    try {
      const [c, r, p, e] = await Promise.all([
        fetchEaConnection(selectedAccount.id),
        fetchEaRiskLimits(selectedAccount.id),
        fetchEaPendingOrders(selectedAccount.id),
        fetchEaExecutions(selectedAccount.id),
      ]);
      setConn(c);
      setRisk(r);
      setExecutions(e);
      setAuthorizedBrokerSymbol(selectedAccount.id, c?.brokerSymbol ?? null);
      onPendingOrdersLoaded?.(p);
    } catch {
      // Keep prior state honest; never fabricate connection or quotes
    } finally {
      setLoading(false);
    }
  }, [selectedAccount, setAuthorizedBrokerSymbol, onPendingOrdersLoaded]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadEaData();
    });
    return () => {
      active = false;
    };
  }, [loadEaData]);

  const bidStr = conn?.lastBid ?? fallbackBid ?? null;
  const askStr = conn?.lastAsk ?? fallbackAsk ?? null;
  const bidDisplay = bidStr ? (Number.isFinite(Number(bidStr)) ? formatPrice(bidStr, 2) : bidStr) : 'N/A';
  const askDisplay = askStr ? (Number.isFinite(Number(askStr)) ? formatPrice(askStr, 2) : askStr) : 'N/A';

  const canTrade = Boolean(
    isEaAccount &&
      hasExecPermission &&
      conn &&
      conn.connected &&
      conn.mt5TradeMode === 'DEMO' &&
      conn.demoVerifiedAt &&
      conn.symbolSpec &&
      conn.marketOpen &&
      conn.demoExecutionAuthorized &&
      !risk?.perAccountEmergencyStop,
  );

  const blockReason = !isEaAccount
    ? 'Connect a verified MT5 DEMO account via CityTraderConnector EA to queue XAUUSD Demo orders.'
    : !hasExecPermission
      ? 'Read-only access: trading:execute:ea-demo permission is restricted.'
      : !conn
        ? 'No EA connection record found for this account.'
        : conn.mt5TradeMode !== 'DEMO'
          ? 'Blocked: MT5 account mode is not verified DEMO.'
          : !conn.connected
            ? 'MT5 EA heartbeat is offline or stale.'
            : !conn.symbolSpec
              ? 'Waiting for EA to report XAUUSD broker symbol specification.'
              : !conn.marketOpen
                ? 'XAUUSD market session is closed on the connected MT5 terminal.'
                : risk?.perAccountEmergencyStop
                  ? `Account Emergency Stop active: ${risk.perAccountStopReason ?? 'Paused'}.`
                  : !conn.demoExecutionAuthorized
                    ? 'Connected read-only DEMO. Execution requires explicit admin demo authorization.'
                    : null;

  const estimate = useMemo(() => {
    const volNum = Number(volume);
    const refEntry =
      mode === 'MARKET'
        ? Number(side === 'BUY' ? askStr : bidStr)
        : Number(entryPrice);
    const slNum = Number(stopLoss);
    const tpNum = Number(takeProfit);
    const equityNum = Number(selectedAccount?.lastEquity ?? exposureData?.equity ?? 0);
    if (!Number.isFinite(volNum) || volNum <= 0 || !Number.isFinite(refEntry) || refEntry <= 0) {
      return { riskUsd: null, riskPct: null, rr: null };
    }
    const dir = side === 'BUY' ? 1 : -1;
    const dist = stopLoss.trim() && Number.isFinite(slNum) && slNum > 0 ? (refEntry - slNum) * dir : 0;
    const contractSize = Number(conn?.symbolSpec?.contractSize ?? 100) || 100;
    const riskUsd = dist > 0 ? volNum * dist * contractSize : null;
    const riskPct = riskUsd !== null && equityNum > 0 ? (riskUsd / equityNum) * 100 : null;
    const rewardDist = takeProfit.trim() && Number.isFinite(tpNum) && tpNum > 0 ? (tpNum - refEntry) * dir : 0;
    const rr = dist > 0 && rewardDist > 0 ? rewardDist / dist : null;
    return { riskUsd, riskPct, rr };
  }, [volume, mode, side, askStr, bidStr, entryPrice, stopLoss, takeProfit, selectedAccount, exposureData, conn]);

  const stepVolume = (delta: number) => {
    const curr = Number(volume);
    const base = Number.isFinite(curr) && curr > 0 ? curr : 0.01;
    const maxV = Number(risk?.maxVolume ?? 0.1) || 0.1;
    const next = Math.min(maxV, Math.max(0.01, Math.round((base + delta) * 100) / 100));
    setVolume(next.toFixed(2));
  };

  const handleCreateEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnrollError(null);
    try {
      const created = await createEaEnrollment({
        label: enrollLabel.trim() || undefined,
        expectedBrokerSymbol: enrollSymbol.trim() || 'XAUUSD',
        expectedLogin: enrollLogin.trim() || undefined,
        expectedServer: enrollServer.trim() || undefined,
      });
      setEnrollResult(created);
      showToast('Single-use EA Demo enrollment token created');
    } catch (err) {
      setEnrollError(err instanceof Error ? err.message : 'Unable to create enrollment token.');
    }
  };

  const handleSubmitOrder = async () => {
    if (!selectedAccount || !canTrade || submitGuardRef.current) return;
    submitGuardRef.current = true;
    setSubmitting(true);
    setOrderError(null);
    const idempotencyKey = crypto.randomUUID();
    try {
      if (mode === 'MARKET') {
        const res = await submitEaMarketOrder(selectedAccount.id, {
          side,
          volume,
          stopLoss: stopLoss.trim() || null,
          takeProfit: takeProfit.trim() || null,
          idempotencyKey,
          confirm: true,
        });
        showToast(`Order queued (${res.status}) — awaiting broker result`);
      } else {
        const res = await submitEaPendingOrder(selectedAccount.id, {
          orderType: pendingType,
          price: entryPrice.trim(),
          volume,
          stopLoss: stopLoss.trim() || null,
          takeProfit: takeProfit.trim() || null,
          idempotencyKey,
          confirm: true,
        });
        showToast(`Pending order queued (${res.status})`);
      }
      setReviewOpen(false);
      await loadEaData();
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Order submission rejected.');
      setReviewOpen(false);
    } finally {
      setSubmitting(false);
      submitGuardRef.current = false;
    }
  };

  const handleToggleEmergencyStop = async () => {
    if (!selectedAccount || !risk) return;
    const next = !risk.perAccountEmergencyStop;
    try {
      const updated = await updateEaRiskLimits(selectedAccount.id, {
        perAccountEmergencyStop: next,
        perAccountStopReason: next ? 'Paused by account owner from Trade ticket.' : null,
      });
      setRisk(updated);
      showToast(next ? 'Account Emergency Stop ACTIVATED' : 'Account Emergency Stop cleared');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed updating emergency stop.');
    }
  };

  const handleRevoke = async () => {
    if (!selectedAccount) return;
    try {
      await revokeEaCredentials(selectedAccount.id);
      showToast('EA credentials revoked');
      await refreshAccounts();
      await loadEaData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed revoking EA token.');
    }
  };

  const handleReconcile = async (requestId: string) => {
    if (!selectedAccount) return;
    try {
      const updated = await reconcileEaExecution(selectedAccount.id, requestId);
      showToast(`Reconciled: ${updated.status}`);
      await loadEaData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reconciliation failed.');
    }
  };

  return (
    <>
      <section className={css.ticket} aria-label="XAUUSD Demo order ticket">
        <div className={css.ticketHead}>
          <div className="flex items-center gap-2">
            <h2>Order ticket</h2>
            {isEaAccount && conn?.connected ? (
              <Badge variant="buy">EA Live</Badge>
            ) : (
              <Badge variant="demo">Demo</Badge>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="ct-icon-btn !h-8 !w-8"
              title="Connect MT5 Demo EA"
              aria-label="Connect MT5 Demo EA"
              onClick={() => setEnrollOpen(true)}
            >
              <Link2 size={17} />
            </button>
            {isEaAccount ? (
              <button
                type="button"
                className="ct-icon-btn !h-8 !w-8"
                title="Refresh EA status"
                aria-label="Refresh EA status"
                disabled={loading}
                onClick={() => void loadEaData()}
              >
                <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
              </button>
            ) : null}
            <button
              type="button"
              className="ct-icon-btn !h-8 !w-8"
              title="Risk & EA controls"
              aria-label="Risk & EA controls"
              onClick={() => setRiskOpen(true)}
            >
              <SlidersHorizontal size={17} />
            </button>
          </div>
        </div>

        <div className={css.switcher} role="group" aria-label="Order execution mode">
          <button
            type="button"
            aria-pressed={mode === 'MARKET'}
            onClick={() => setMode('MARKET')}
          >
            Market
          </button>
          <button
            type="button"
            aria-pressed={mode === 'PENDING'}
            onClick={() => setMode('PENDING')}
          >
            Pending
          </button>
        </div>

        <div className={css.quotes}>
          <button
            type="button"
            className={cn(css.quoteBtn, css.quoteSell, side === 'SELL' && css.quoteBtnSelected)}
            aria-pressed={side === 'SELL'}
            onClick={() => setSide('SELL')}
          >
            <span>
              <ArrowDownLeft size={16} />
              Sell
            </span>
            <b>{bidDisplay}</b>
          </button>
          <button
            type="button"
            className={cn(css.quoteBtn, css.quoteBuy, side === 'BUY' && css.quoteBtnSelected)}
            aria-pressed={side === 'BUY'}
            onClick={() => setSide('BUY')}
          >
            <span>
              <ArrowUpRight size={16} />
              Buy
            </span>
            <b>{askDisplay}</b>
          </button>
        </div>

        {mode === 'PENDING' ? (
          <div className={css.twoCol}>
            <label className={css.fieldLabel}>
              <span>Order type</span>
              <div className={css.inputBox}>
                <select
                  value={pendingType}
                  onChange={(e) => {
                    const next = e.target.value as EaPendingOrderType;
                    setPendingType(next);
                    setSide(next.startsWith('BUY') ? 'BUY' : 'SELL');
                  }}
                >
                  <option value="BUY_LIMIT">BUY LIMIT</option>
                  <option value="SELL_LIMIT">SELL LIMIT</option>
                  <option value="BUY_STOP">BUY STOP</option>
                  <option value="SELL_STOP">SELL STOP</option>
                  <option value="BUY_STOP_LIMIT">BUY STOP LIMIT</option>
                  <option value="SELL_STOP_LIMIT">SELL STOP LIMIT</option>
                </select>
              </div>
            </label>
            <label className={css.fieldLabel}>
              <span>Order price</span>
              <div className={css.inputBox}>
                <input
                  inputMode="decimal"
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  placeholder="USD"
                />
              </div>
            </label>
          </div>
        ) : null}

        <div className={css.fieldLabel}>
          <div className={css.fieldHead}>
            <label htmlFor="aurum-volume">Volume (lots)</label>
            <span className="text-[0.8rem]" style={{ color: 'var(--gold)' }}>
              Max {risk?.maxVolume ?? '0.10'}
            </span>
          </div>
          <div className={css.stepper}>
            <button
              type="button"
              className={css.stepperBtn}
              aria-label="Decrease volume"
              onClick={() => stepVolume(-0.01)}
            >
              <Minus size={16} />
            </button>
            <input
              id="aurum-volume"
              className={css.stepperInput}
              inputMode="decimal"
              value={volume}
              onChange={(e) => setVolume(e.target.value)}
              aria-label="Order volume in lots"
            />
            <button
              type="button"
              className={css.stepperBtn}
              aria-label="Increase volume"
              onClick={() => stepVolume(0.01)}
            >
              <Plus size={16} />
            </button>
          </div>
        </div>

        <div className={css.twoCol}>
          <label className={css.fieldLabel}>
            <span>Stop loss {risk?.requireStopLoss !== false ? '*' : ''}</span>
            <div className={css.inputBox}>
              <i className={css.dashRed} aria-hidden="true" />
              <input
                inputMode="decimal"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="Required"
              />
            </div>
          </label>
          <label className={css.fieldLabel}>
            <span>Take profit</span>
            <div className={css.inputBox}>
              <i className={css.dashGreen} aria-hidden="true" />
              <input
                inputMode="decimal"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                placeholder="Optional"
              />
            </div>
          </label>
        </div>

        <div className={css.estimate}>
          <div className={css.estimateRow}>
            <span>Estimated risk</span>
            <strong>
              {estimate.riskUsd !== null
                ? `$${estimate.riskUsd.toFixed(2)}${estimate.riskPct !== null ? ` (${estimate.riskPct.toFixed(2)}%)` : ''}`
                : 'N/A'}
            </strong>
          </div>
          <div className={css.estimateRow}>
            <span>Risk / reward</span>
            <strong>{estimate.rr !== null ? `1 : ${estimate.rr.toFixed(2)}` : '—'}</strong>
          </div>
        </div>

        {blockReason ? (
          <div
            role="status"
            className="rounded-[10px] border px-3 py-2.5 text-[0.79rem] leading-[1.45]"
            style={{
              background: 'var(--field)',
              borderColor: 'var(--border)',
              color: 'var(--muted)',
            }}
          >
            {blockReason}
          </div>
        ) : null}

        {orderError ? (
          <div
            role="alert"
            className="rounded-[10px] border px-3 py-2 text-[0.8rem]"
            style={{
              background: 'var(--red-bg)',
              borderColor: 'var(--red-border)',
              color: 'var(--red)',
            }}
          >
            {orderError}
          </div>
        ) : null}

        <button
          type="button"
          className={css.primaryBtn}
          disabled={!canTrade || submitting || (mode === 'PENDING' && !entryPrice.trim())}
          onClick={() => setReviewOpen(true)}
        >
          {`Review ${side.toLowerCase()} order`}
        </button>

        <div className={css.footnote}>
          <ShieldCheck size={15} />
          <span>Demo only · No live real-money orders</span>
        </div>
      </section>

      {showHistory ? (
        <section className="ct-card" aria-label="EA execution history">
          <div className="ct-card-head flex-wrap gap-2">
            <h2 className="whitespace-nowrap">Execution history ({executions.length})</h2>
            <button type="button" className="ct-btn !min-h-[32px] !px-2.5 !text-[0.78rem] whitespace-nowrap" onClick={() => setEnrollOpen(true)}>
              <Link2 size={14} />
              Connect EA
            </button>
          </div>
          <div className="overflow-x-auto p-[var(--inset)]">
            {executions.length === 0 ? (
              <div className="text-[0.84rem]" style={{ color: 'var(--muted)' }}>
                No EA Demo execution requests yet.
              </div>
            ) : (
              <table className="w-full min-w-[560px] whitespace-nowrap text-left text-[0.8rem]">
                <thead style={{ color: 'var(--muted)' }}>
                  <tr>
                    <th className="py-1.5 pr-3">Time</th>
                    <th className="py-1.5 pr-3">Command</th>
                    <th className="py-1.5 pr-3">Side / Vol</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 pr-3">Retcode</th>
                    <th className="py-1.5">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {executions.slice(0, 15).map((ex) => (
                    <tr key={ex.id} className="border-t" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2 pr-3">{formatUtcDateTime(ex.createdAt, { includeSeconds: true })}</td>
                      <td className="py-2 pr-3">{ex.commandType}</td>
                      <td className="py-2 pr-3">{ex.side ?? '—'} {ex.volume ?? ''}</td>
                      <td className="py-2 pr-3">
                        <Badge
                          variant={
                            ex.status === 'FILLED' || ex.status === 'ACCEPTED' || ex.status === 'CANCELLED'
                              ? 'buy'
                              : ex.status === 'REJECTED' || ex.status === 'FAILED'
                                ? 'sell'
                                : 'medium'
                          }
                        >
                          {ex.status}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3">{ex.brokerRetcode ?? '—'}</td>
                      <td className="py-2">
                        {ex.status === 'UNKNOWN' || ex.status === 'SENT' ? (
                          <button
                            type="button"
                            className="ct-btn !min-h-[28px] !px-2 !text-[0.74rem]"
                            onClick={() => void handleReconcile(ex.id)}
                          >
                            Reconcile
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      ) : null}

      {/* Review & Confirm DEMO Order Dialog */}
      <Dialog
        open={reviewOpen}
        onClose={() => !submitting && setReviewOpen(false)}
        title={`Review ${mode.toLowerCase()} order`}
      >
        <dl className="ct-details">
          <div>
            <dt>Symbol</dt>
            <dd>{conn?.brokerSymbol ? `XAUUSD (${conn.brokerSymbol})` : 'XAUUSD'}</dd>
          </div>
          <div>
            <dt>Side</dt>
            <dd style={{ color: side === 'BUY' ? 'var(--green)' : 'var(--red)' }}>{side}</dd>
          </div>
          <div>
            <dt>Volume</dt>
            <dd>{volume} lots</dd>
          </div>
          {mode === 'PENDING' ? (
            <div>
              <dt>Entry price</dt>
              <dd>{entryPrice || '—'}</dd>
            </div>
          ) : null}
          <div>
            <dt>Stop loss</dt>
            <dd>{stopLoss.trim() || 'None'}</dd>
          </div>
          <div>
            <dt>Take profit</dt>
            <dd>{takeProfit.trim() || 'None'}</dd>
          </div>
          <div>
            <dt>Estimated risk</dt>
            <dd>{estimate.riskUsd !== null ? `$${estimate.riskUsd.toFixed(2)}` : 'N/A'}</dd>
          </div>
        </dl>
        <p className="m-0 text-[0.82rem] leading-[1.5]" style={{ color: 'var(--muted)' }}>
          Queued exclusively for your verified <strong>MT5 DEMO</strong> account via CityTraderConnector EA.
          Live real-money trading remains disabled (LIVE_TRADING_ENABLED=false).
        </p>
        <button
          type="button"
          className={css.primaryBtn}
          disabled={submitting}
          onClick={() => void handleSubmitOrder()}
        >
          {submitting ? 'Submitting…' : `Confirm demo ${side.toLowerCase()}`}
        </button>
        <button
          type="button"
          className="ct-btn w-full"
          disabled={submitting}
          onClick={() => setReviewOpen(false)}
        >
          Edit order
        </button>
      </Dialog>

      {/* Connect MT5 Demo EA Dialog */}
      <Dialog
        open={enrollOpen}
        onClose={() => {
          setEnrollOpen(false);
          setEnrollResult(null);
        }}
        title="Connect MT5 Demo EA"
      >
        {enrollResult ? (
          <div className="flex flex-col gap-3 text-[0.84rem]">
            <p className="m-0">{enrollResult.instructions}</p>
            <div className="break-all rounded-[10px] border p-3 font-mono text-[0.8rem]" style={{ borderColor: 'var(--border)' }}>
              {enrollResult.enrollmentToken}
            </div>
            <button
              type="button"
              className={css.primaryBtn}
              onClick={() => {
                void navigator.clipboard.writeText(enrollResult.enrollmentToken);
                showToast('Enrollment token copied (shown once)');
              }}
            >
              <Copy size={15} /> Copy enrollment token
            </button>
          </div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => void handleCreateEnrollment(e)}>
            {enrollError ? <div className="text-[0.8rem]" style={{ color: 'var(--red)' }}>{enrollError}</div> : null}
            <label className={css.fieldLabel}>
              <span>Account label</span>
              <div className={css.inputBox}>
                <input value={enrollLabel} onChange={(e) => setEnrollLabel(e.target.value)} />
              </div>
            </label>
            <label className={css.fieldLabel}>
              <span>Broker XAUUSD symbol (e.g. XAUUSD, XAUUSDm, GOLD)</span>
              <div className={css.inputBox}>
                <input value={enrollSymbol} onChange={(e) => setEnrollSymbol(e.target.value)} required />
              </div>
            </label>
            <div className={css.twoCol}>
              <label className={css.fieldLabel}>
                <span>Expected login (opt)</span>
                <div className={css.inputBox}>
                  <input value={enrollLogin} onChange={(e) => setEnrollLogin(e.target.value)} />
                </div>
              </label>
              <label className={css.fieldLabel}>
                <span>Expected server (opt)</span>
                <div className={css.inputBox}>
                  <input value={enrollServer} onChange={(e) => setEnrollServer(e.target.value)} />
                </div>
              </label>
            </div>
            <button type="submit" className={css.primaryBtn}>
              Generate single-use token
            </button>
          </form>
        )}
      </Dialog>

      {/* Risk & EA Controls Dialog */}
      <Dialog open={riskOpen} onClose={() => setRiskOpen(false)} title="Risk & EA controls">
        <dl className="ct-details">
          <div>
            <dt>Demo contract</dt>
            <dd>{conn?.symbolSpec?.contractSize ? `${conn.symbolSpec.contractSize} oz / lot` : '100 oz / lot'}</dd>
          </div>
          <div>
            <dt>Max volume</dt>
            <dd>{risk?.maxVolume ?? '0.10'} lots</dd>
          </div>
          <div>
            <dt>Stop Loss required</dt>
            <dd>{risk?.requireStopLoss !== false ? 'Yes' : 'No'}</dd>
          </div>
          <div>
            <dt>Broker symbol mapping</dt>
            <dd>{conn?.brokerSymbol ?? 'Not connected'}</dd>
          </div>
        </dl>
        {isEaAccount ? (
          <div className="flex flex-col gap-2">
            <button type="button" className="ct-btn w-full" onClick={() => void handleToggleEmergencyStop()}>
              {risk?.perAccountEmergencyStop ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
              {risk?.perAccountEmergencyStop ? 'Clear account emergency stop' : 'Activate account emergency stop'}
            </button>
            <button type="button" className="ct-btn w-full" onClick={() => void handleRevoke()}>
              <Unplug size={15} />
              Revoke EA credentials
            </button>
          </div>
        ) : null}
        <button type="button" className={css.primaryBtn} onClick={() => setRiskOpen(false)}>
          Done
        </button>
      </Dialog>
    </>
  );
}
