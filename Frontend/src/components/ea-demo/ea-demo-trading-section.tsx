'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Link2, RefreshCw, ShieldAlert, ShieldCheck, Unplug } from 'lucide-react';
import { useAccounts } from '@/components/providers/account-provider';
import { isAuthorizedGoldSymbol } from '@/lib/adapters/account.adapter';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import {
  cancelEaPendingOrder,
  closeEaPosition,
  createEaEnrollment,
  fetchEaConnection,
  fetchEaExecutions,
  fetchEaPendingOrders,
  fetchEaRiskLimits,
  modifyEaPosition,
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
import { formatUtcDateTime, maskAccountLogin } from '@/lib/format';
import type { PendingOrderDto } from '@/types/domain';

type ConfirmAction =
  | { kind: 'market'; side: 'BUY' | 'SELL'; volume: string; sl: string; tp: string }
  | { kind: 'pending'; orderType: EaPendingOrderType; price: string; volume: string; sl: string; tp: string }
  | { kind: 'modify-pos'; ticket: string; sl: string; tp: string }
  | { kind: 'close-pos'; ticket: string; partialVolume: string | null }
  | { kind: 'cancel-pending'; ticket: string };

const EXEC_TONE = (status: string): 'buy' | 'medium' | 'sell' | 'neutral' => {
  if (status === 'FILLED' || status === 'ACCEPTED' || status === 'CANCELLED') return 'buy';
  if (status === 'UNKNOWN' || status === 'PARTIALLY_FILLED' || status === 'QUEUED' || status === 'SENT' || status === 'ACKNOWLEDGED') return 'medium';
  if (status === 'REJECTED' || status === 'FAILED') return 'sell';
  return 'neutral';
};

export function EaDemoTradingSection() {
  const { selectedAccount, positionsData, refreshAccounts, setAuthorizedBrokerSymbol } = useAccounts();
  const { showToast } = useToast();

  const [conn, setConn] = useState<EaConnectionView | null>(null);
  const [risk, setRisk] = useState<EaRiskLimitView | null>(null);
  const [pendingOrders, setPendingOrders] = useState<PendingOrderDto[]>([]);
  const [executions, setExecutions] = useState<EaExecutionRequestView[]>([]);
  const [loading, setLoading] = useState(false);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollLabel, setEnrollLabel] = useState('My MT5 Demo EA');
  const [enrollSymbol, setEnrollSymbol] = useState('XAUUSD');
  const [enrollLogin, setEnrollLogin] = useState('');
  const [enrollServer, setEnrollServer] = useState('');
  const [enrollResult, setEnrollResult] = useState<EaEnrollmentCreatedView | null>(null);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  const [mode, setMode] = useState<'MARKET' | 'PENDING'>('MARKET');
  const [pendingType, setPendingType] = useState<EaPendingOrderType>('BUY_LIMIT');
  const [volume, setVolume] = useState('0.01');
  const [entryPrice, setEntryPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitGuardRef = useRef(false);

  const [modifyTicket, setModifyTicket] = useState<string | null>(null);
  const [modifySl, setModifySl] = useState('');
  const [modifyTp, setModifyTp] = useState('');
  const [partialTicket, setPartialTicket] = useState<string | null>(null);
  const [partialVol, setPartialVol] = useState('0.01');

  const isEaAccount = selectedAccount?.provider === 'EA_BRIDGE';

  const loadEaData = useCallback(async () => {
    if (!selectedAccount || selectedAccount.provider !== 'EA_BRIDGE') {
      setConn(null);
      setRisk(null);
      setPendingOrders([]);
      setExecutions([]);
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
      setPendingOrders(p);
      setExecutions(e);
      setAuthorizedBrokerSymbol(selectedAccount.id, c?.brokerSymbol ?? null);
    } catch {
      // Keep prior view honest without fabricating live status
    } finally {
      setLoading(false);
    }
  }, [selectedAccount, setAuthorizedBrokerSymbol]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadEaData();
    });
    return () => {
      active = false;
    };
  }, [loadEaData]);

  const canTrade = Boolean(
    isEaAccount &&
      conn &&
      conn.connected &&
      conn.mt5TradeMode === 'DEMO' &&
      conn.demoVerifiedAt &&
      conn.symbolSpec &&
      conn.marketOpen &&
      conn.demoExecutionAuthorized &&
      !risk?.perAccountEmergencyStop,
  );

  const openReason = !isEaAccount
    ? 'Connect a verified MT5 DEMO account via CityTraderConnector.mq5 to manage XAUUSD Demo orders.'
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
                ? `Account Emergency Stop is active: ${risk.perAccountStopReason ?? 'Paused'}.`
                : !conn.demoExecutionAuthorized
                  ? 'Connected read-only DEMO. Execution requires explicit demo authorization grant.'
                  : null;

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

  const handleConfirm = async () => {
    if (!confirmAction || !selectedAccount || submitGuardRef.current) return;
    submitGuardRef.current = true;
    setSubmitting(true);
    setOrderError(null);
    const idempotencyKey = crypto.randomUUID();
    try {
      if (confirmAction.kind === 'market') {
        const res = await submitEaMarketOrder(selectedAccount.id, {
          side: confirmAction.side,
          volume: confirmAction.volume,
          stopLoss: confirmAction.sl || null,
          takeProfit: confirmAction.tp || null,
          idempotencyKey,
          confirm: true,
        });
        showToast(`Order queued (${res.status}) — awaiting broker result`);
      } else if (confirmAction.kind === 'pending') {
        const res = await submitEaPendingOrder(selectedAccount.id, {
          orderType: confirmAction.orderType,
          price: confirmAction.price,
          volume: confirmAction.volume,
          stopLoss: confirmAction.sl || null,
          takeProfit: confirmAction.tp || null,
          idempotencyKey,
          confirm: true,
        });
        showToast(`Pending order queued (${res.status})`);
      } else if (confirmAction.kind === 'modify-pos') {
        await modifyEaPosition(selectedAccount.id, confirmAction.ticket, {
          stopLoss: confirmAction.sl || null,
          takeProfit: confirmAction.tp || null,
          idempotencyKey,
          confirm: true,
        });
        showToast('SL/TP modification queued');
        setModifyTicket(null);
      } else if (confirmAction.kind === 'close-pos') {
        await closeEaPosition(selectedAccount.id, confirmAction.ticket, confirmAction.partialVolume, idempotencyKey);
        showToast(confirmAction.partialVolume ? 'Partial close queued' : 'Close position queued');
        setPartialTicket(null);
      } else if (confirmAction.kind === 'cancel-pending') {
        await cancelEaPendingOrder(selectedAccount.id, confirmAction.ticket, idempotencyKey);
        showToast('Cancel pending order queued');
      }
      setConfirmAction(null);
      await loadEaData();
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Order submission rejected.');
      setConfirmAction(null);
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
        perAccountStopReason: next ? 'Paused by account owner from homepage.' : null,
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

  const openPositions = (positionsData?.positions ?? []).filter((p) =>
    isAuthorizedGoldSymbol(p.symbol, conn?.brokerSymbol),
  );

  return (
    <section className="ct-card mt-[var(--space)]" aria-label="XAUUSD Demo EA Trading">
      <div className="ct-card-head flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <h2>XAUUSD Demo EA Trading</h2>
          <Badge variant="demo">DEMO ONLY</Badge>
          {isEaAccount && conn?.connected ? (
            <Badge variant="buy">EA Connected</Badge>
          ) : (
            <Badge variant="neutral">EA Offline</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="ct-btn" onClick={() => setEnrollOpen(true)}>
            <Link2 size={14} />
            Connect MT5 Demo EA
          </button>
          {isEaAccount && (
            <>
              <button type="button" className="ct-btn" disabled={loading} onClick={() => void loadEaData()}>
                <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
                Refresh
              </button>
              <button
                type="button"
                className="ct-btn"
                onClick={() => void handleToggleEmergencyStop()}
              >
                {risk?.perAccountEmergencyStop ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
                {risk?.perAccountEmergencyStop ? 'Clear Stop' : 'Emergency Stop'}
              </button>
              <button type="button" className="ct-btn" onClick={() => void handleRevoke()}>
                <Unplug size={14} />
                Revoke EA
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-[var(--space)] p-[var(--inset)] lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        {/* Order & Account Status Column */}
        <div className="flex min-w-0 flex-col gap-3 rounded-[12px] border border-[var(--line)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[0.82rem]">
            <span className="min-w-0 break-all" style={{ color: 'var(--muted)' }}>
              {isEaAccount && selectedAccount
                ? `${maskAccountLogin(selectedAccount.accountLogin)} · ${selectedAccount.brokerServerCode}`
                : 'No EA Demo account selected'}
            </span>
            <span className="shrink-0 font-mono font-semibold">
              {conn?.brokerSymbol ? `XAUUSD (${conn.brokerSymbol})` : 'XAUUSD'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-[10px] border border-[var(--line)] p-2.5 text-center font-mono text-[0.8rem]">
            <div>
              <div style={{ color: 'var(--muted)' }}>Bid</div>
              <strong>{conn?.lastBid ?? 'N/A'}</strong>
            </div>
            <div>
              <div style={{ color: 'var(--muted)' }}>Ask</div>
              <strong>{conn?.lastAsk ?? 'N/A'}</strong>
            </div>
            <div>
              <div style={{ color: 'var(--muted)' }}>Spread</div>
              <strong>{conn?.lastSpreadPoints ?? 'N/A'}</strong>
            </div>
          </div>

          {openReason ? (
            <div
              className="rounded-[10px] border border-[var(--line)] p-3 text-[0.8rem]"
              style={{ color: 'var(--muted)' }}
              role="status"
            >
              {openReason}
            </div>
          ) : null}

          {orderError ? (
            <div className="rounded-[10px] border border-red-500/40 bg-red-500/10 p-2.5 text-[0.8rem] text-red-400" role="alert">
              {orderError}
            </div>
          ) : null}

          <div className="flex gap-2">
            <button
              type="button"
              className="ct-btn flex-1"
              aria-pressed={mode === 'MARKET'}
              onClick={() => setMode('MARKET')}
            >
              Market
            </button>
            <button
              type="button"
              className="ct-btn flex-1"
              aria-pressed={mode === 'PENDING'}
              onClick={() => setMode('PENDING')}
            >
              Pending
            </button>
          </div>

          {mode === 'PENDING' && (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[0.76rem]" style={{ color: 'var(--muted)' }}>
                Order Type
                <select
                  value={pendingType}
                  onChange={(e) => setPendingType(e.target.value as EaPendingOrderType)}
                  className="rounded-[8px] border border-[var(--line)] bg-transparent px-2 py-1.5 text-[0.84rem]"
                  style={{ color: 'var(--text)' }}
                >
                  <option value="BUY_LIMIT">BUY LIMIT</option>
                  <option value="SELL_LIMIT">SELL LIMIT</option>
                  <option value="BUY_STOP">BUY STOP</option>
                  <option value="SELL_STOP">SELL STOP</option>
                  <option value="BUY_STOP_LIMIT">BUY STOP LIMIT</option>
                  <option value="SELL_STOP_LIMIT">SELL STOP LIMIT</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[0.76rem]" style={{ color: 'var(--muted)' }}>
                Entry Price
                <input
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  placeholder="e.g. 2650.00"
                  className="rounded-[8px] border border-[var(--line)] bg-transparent px-2 py-1.5 font-mono text-[0.84rem]"
                  style={{ color: 'var(--text)' }}
                />
              </label>
            </div>
          )}

          <div className="grid grid-cols-3 items-end gap-2">
            <label
              className="flex flex-col gap-1 text-[0.76rem]"
              style={{ color: 'var(--muted)' }}
              title={`Maximum allowed volume: ${risk?.maxVolume ?? '0.10'} lot`}
            >
              <span className="whitespace-nowrap">Volume (≤{risk?.maxVolume ?? '0.10'})</span>
              <input
                value={volume}
                onChange={(e) => setVolume(e.target.value)}
                className="w-full min-w-0 rounded-[8px] border border-[var(--line)] bg-transparent px-2 py-1.5 font-mono text-[0.84rem]"
                style={{ color: 'var(--text)' }}
              />
            </label>
            <label className="flex flex-col gap-1 text-[0.76rem]" style={{ color: 'var(--muted)' }}>
              SL {risk?.requireStopLoss !== false ? '*' : ''}
              <input
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="Required"
                className="w-full min-w-0 rounded-[8px] border border-[var(--line)] bg-transparent px-2 py-1.5 font-mono text-[0.84rem]"
                style={{ color: 'var(--text)' }}
              />
            </label>
            <label className="flex flex-col gap-1 text-[0.76rem]" style={{ color: 'var(--muted)' }}>
              TP (opt)
              <input
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                placeholder="Optional"
                className="w-full min-w-0 rounded-[8px] border border-[var(--line)] bg-transparent px-2 py-1.5 font-mono text-[0.84rem]"
                style={{ color: 'var(--text)' }}
              />
            </label>
          </div>

          {mode === 'MARKET' ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="ct-btn justify-center"
                disabled={!canTrade || submitting}
                onClick={() => setConfirmAction({ kind: 'market', side: 'BUY', volume, sl: stopLoss, tp: takeProfit })}
              >
                DEMO BUY
              </button>
              <button
                type="button"
                className="ct-btn justify-center"
                disabled={!canTrade || submitting}
                onClick={() => setConfirmAction({ kind: 'market', side: 'SELL', volume, sl: stopLoss, tp: takeProfit })}
              >
                DEMO SELL
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ct-btn ct-btn-accent justify-center"
              disabled={!canTrade || submitting || !entryPrice.trim()}
              onClick={() =>
                setConfirmAction({
                  kind: 'pending',
                  orderType: pendingType,
                  price: entryPrice,
                  volume,
                  sl: stopLoss,
                  tp: takeProfit,
                })
              }
            >
              Place DEMO {pendingType.replaceAll('_', ' ')}
            </button>
          )}

          <p className="m-0 text-[0.72rem] leading-[1.45]" style={{ color: 'var(--muted)' }}>
            Live trading is strictly disabled (LIVE_TRADING_ENABLED=false, GLOBAL_TRADING_ENABLED=false).
            Emergency Stop only halts new City Trader commands and cannot block orders placed directly inside MT5.
          </p>
        </div>

        {/* Positions, Pending Orders & Execution History Column */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="min-w-0 overflow-x-auto">
            <h3 className="mb-2 text-[0.88rem] font-semibold">EA XAUUSD Open Positions ({openPositions.length})</h3>
            {openPositions.length === 0 ? (
              <div className="text-[0.8rem]" style={{ color: 'var(--muted)' }}>No synced EA XAUUSD positions.</div>
            ) : (
              <table className="w-full min-w-[540px] whitespace-nowrap text-left font-mono text-[0.78rem]">
                <thead style={{ color: 'var(--muted)' }}>
                  <tr>
                    <th className="py-1 pr-2">Ticket</th>
                    <th className="py-1 pr-2">Side</th>
                    <th className="py-1 pr-2">Vol</th>
                    <th className="py-1 pr-2">Open</th>
                    <th className="py-1 pr-2">SL / TP</th>
                    <th className="py-1 pr-2">P&amp;L</th>
                    <th className="py-1">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {openPositions.map((p) => (
                    <tr key={p.positionTicket} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2">{p.positionTicket}</td>
                      <td className="py-1.5 pr-2">{p.side}</td>
                      <td className="py-1.5 pr-2">{p.volume}</td>
                      <td className="py-1.5 pr-2">{p.openPrice}</td>
                      <td className="py-1.5 pr-2">{p.stopLoss ?? '—'} / {p.takeProfit ?? '—'}</td>
                      <td className="py-1.5 pr-2">{p.profit}</td>
                      <td className="flex flex-wrap gap-1 py-1.5">
                        <button
                          type="button"
                          className="ct-btn !px-2 !py-0.5 !text-[0.72rem]"
                          disabled={!canTrade}
                          onClick={() => {
                            setModifyTicket(p.positionTicket);
                            setModifySl(p.stopLoss ?? '');
                            setModifyTp(p.takeProfit ?? '');
                          }}
                        >
                          SL/TP
                        </button>
                        <button
                          type="button"
                          className="ct-btn !px-2 !py-0.5 !text-[0.72rem]"
                          disabled={!canTrade}
                          onClick={() => {
                            setPartialTicket(p.positionTicket);
                            setPartialVol('0.01');
                          }}
                        >
                          Partial
                        </button>
                        <button
                          type="button"
                          className="ct-btn !px-2 !py-0.5 !text-[0.72rem]"
                          disabled={!canTrade}
                          onClick={() => setConfirmAction({ kind: 'close-pos', ticket: p.positionTicket, partialVolume: null })}
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="min-w-0 overflow-x-auto">
            <h3 className="mb-2 text-[0.88rem] font-semibold">Pending Orders ({pendingOrders.length})</h3>
            {pendingOrders.length === 0 ? (
              <div className="text-[0.8rem]" style={{ color: 'var(--muted)' }}>No pending orders.</div>
            ) : (
              <table className="w-full min-w-[500px] whitespace-nowrap text-left font-mono text-[0.78rem]">
                <thead style={{ color: 'var(--muted)' }}>
                  <tr>
                    <th className="py-1 pr-2">Ticket</th>
                    <th className="py-1 pr-2">Type</th>
                    <th className="py-1 pr-2">Vol</th>
                    <th className="py-1 pr-2">Price</th>
                    <th className="py-1 pr-2">SL / TP</th>
                    <th className="py-1">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingOrders.map((o) => (
                    <tr key={o.orderTicket} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2">{o.orderTicket}</td>
                      <td className="py-1.5 pr-2">{o.orderType}</td>
                      <td className="py-1.5 pr-2">{o.volume}</td>
                      <td className="py-1.5 pr-2">{o.price}</td>
                      <td className="py-1.5 pr-2">{o.stopLoss ?? '—'} / {o.takeProfit ?? '—'}</td>
                      <td className="py-1.5">
                        <button
                          type="button"
                          className="ct-btn !px-2 !py-0.5 !text-[0.72rem]"
                          disabled={!canTrade}
                          onClick={() => setConfirmAction({ kind: 'cancel-pending', ticket: o.orderTicket })}
                        >
                          Cancel
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="min-w-0 overflow-x-auto">
            <h3 className="mb-2 text-[0.88rem] font-semibold">Execution History ({executions.length})</h3>
            {executions.length === 0 ? (
              <div className="text-[0.8rem]" style={{ color: 'var(--muted)' }}>No execution requests yet.</div>
            ) : (
              <table className="w-full min-w-[540px] whitespace-nowrap text-left font-mono text-[0.76rem]">
                <thead style={{ color: 'var(--muted)' }}>
                  <tr>
                    <th className="py-1 pr-2">Time</th>
                    <th className="py-1 pr-2">Command</th>
                    <th className="py-1 pr-2">Side/Vol</th>
                    <th className="py-1 pr-2">Status</th>
                    <th className="py-1 pr-2">Retcode</th>
                    <th className="py-1">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {executions.slice(0, 10).map((ex) => (
                    <tr key={ex.id} className="border-t border-[var(--line)]">
                      <td className="py-1.5 pr-2">{formatUtcDateTime(ex.createdAt, { includeSeconds: true })}</td>
                      <td className="py-1.5 pr-2">{ex.commandType}</td>
                      <td className="py-1.5 pr-2">{ex.side ?? '—'} {ex.volume ?? ''}</td>
                      <td className="py-1.5 pr-2"><Badge variant={EXEC_TONE(ex.status)}>{ex.status}</Badge></td>
                      <td className="py-1.5 pr-2">{ex.brokerRetcode ?? '—'}</td>
                      <td className="py-1.5">
                        {(ex.status === 'UNKNOWN' || ex.status === 'SENT') && (
                          <button
                            type="button"
                            className="ct-btn !px-2 !py-0.5 !text-[0.72rem]"
                            onClick={() => void handleReconcile(ex.id)}
                          >
                            Reconcile
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Enrollment Dialog */}
      <Dialog open={enrollOpen} onClose={() => { setEnrollOpen(false); setEnrollResult(null); }} title="Connect MT5 DEMO EA">
        {enrollResult ? (
          <div className="flex flex-col gap-3 text-[0.84rem]">
            <p className="m-0">{enrollResult.instructions}</p>
            <div className="rounded-[10px] border border-[var(--line)] p-3 font-mono text-[0.8rem] break-all">
              {enrollResult.enrollmentToken}
            </div>
            <button
              type="button"
              className="ct-btn ct-btn-accent justify-center"
              onClick={() => {
                void navigator.clipboard.writeText(enrollResult.enrollmentToken);
                showToast('Enrollment token copied (shown once)');
              }}
            >
              <Copy size={14} /> Copy Enrollment Token
            </button>
          </div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => void handleCreateEnrollment(e)}>
            {enrollError ? <div className="text-[0.8rem] text-red-400">{enrollError}</div> : null}
            <label className="flex flex-col gap-1 text-[0.8rem]">
              Account Label
              <input value={enrollLabel} onChange={(e) => setEnrollLabel(e.target.value)} className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-[0.8rem]">
              Broker XAUUSD Symbol Mapping (e.g. XAUUSD, XAUUSDm, GOLD)
              <input value={enrollSymbol} onChange={(e) => setEnrollSymbol(e.target.value)} required className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2 font-mono" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[0.8rem]">
                Expected Login (optional)
                <input value={enrollLogin} onChange={(e) => setEnrollLogin(e.target.value)} className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2 font-mono" />
              </label>
              <label className="flex flex-col gap-1 text-[0.8rem]">
                Expected Server (optional)
                <input value={enrollServer} onChange={(e) => setEnrollServer(e.target.value)} className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2" />
              </label>
            </div>
            <button type="submit" className="ct-btn ct-btn-accent justify-center">Generate Single-Use Token</button>
          </form>
        )}
      </Dialog>

      {/* Modify SL/TP Dialog */}
      <Dialog open={Boolean(modifyTicket)} onClose={() => setModifyTicket(null)} title={`Modify SL/TP — #${modifyTicket ?? ''}`}>
        <div className="flex flex-col gap-3">
          <input value={modifySl} onChange={(e) => setModifySl(e.target.value)} placeholder="Stop Loss" className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2 font-mono" />
          <input value={modifyTp} onChange={(e) => setModifyTp(e.target.value)} placeholder="Take Profit" className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2 font-mono" />
          <button
            type="button"
            className="ct-btn ct-btn-accent justify-center"
            onClick={() => modifyTicket && setConfirmAction({ kind: 'modify-pos', ticket: modifyTicket, sl: modifySl, tp: modifyTp })}
          >
            Review Modification
          </button>
        </div>
      </Dialog>

      {/* Partial Close Dialog */}
      <Dialog open={Boolean(partialTicket)} onClose={() => setPartialTicket(null)} title={`Partial Close — #${partialTicket ?? ''}`}>
        <div className="flex flex-col gap-3">
          <input value={partialVol} onChange={(e) => setPartialVol(e.target.value)} placeholder="Volume to close (lot)" className="rounded-[8px] border border-[var(--line)] bg-transparent px-3 py-2 font-mono" />
          <button
            type="button"
            className="ct-btn ct-btn-accent justify-center"
            onClick={() => partialTicket && setConfirmAction({ kind: 'close-pos', ticket: partialTicket, partialVolume: partialVol })}
          >
            Review Partial Close
          </button>
        </div>
      </Dialog>

      {/* Explicit Confirmation Dialog */}
      <Dialog open={Boolean(confirmAction)} onClose={() => !submitting && setConfirmAction(null)} title="Confirm DEMO Order Action">
        <div className="flex flex-col gap-3 text-[0.86rem]">
          <p className="m-0">
            This action will be queued for your verified <strong>MT5 DEMO</strong> account (XAUUSD only).
            No live real-money orders are permitted.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="ct-btn" disabled={submitting} onClick={() => setConfirmAction(null)}>Cancel</button>
            <button type="button" className="ct-btn ct-btn-accent" disabled={submitting} onClick={() => void handleConfirm()}>
              {submitting ? 'Submitting…' : 'Confirm DEMO Action'}
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
