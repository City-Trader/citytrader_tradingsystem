'use client';

import React, { useEffect } from 'react';
import { PositionsExposurePanel } from '@/components/accounts/positions-exposure-panel';
import { AurumAccountBanner } from '@/components/aurum/aurum-account-banner';
import { useAccounts } from '@/components/providers/account-provider';
import { fetchEaConnection } from '@/lib/endpoints/ea-demo';
import { formatCurrency } from '@/lib/format';
import css from './aurum.module.css';

export function AurumPositionsView() {
  const { selectedAccount, exposureData, hideBalances, setAuthorizedBrokerSymbol } = useAccounts();

  // Ensure exact per-account XAUUSD broker symbol mapping is loaded even on direct /positions entry.
  useEffect(() => {
    if (!selectedAccount || selectedAccount.provider !== 'EA_BRIDGE') return;
    let active = true;
    fetchEaConnection(selectedAccount.id)
      .then((conn) => {
        if (active) {
          setAuthorizedBrokerSymbol(selectedAccount.id, conn?.brokerSymbol ?? null);
        }
      })
      .catch(() => {
        // Leave existing mapping untouched on transient failure.
      });
    return () => {
      active = false;
    };
  }, [selectedAccount, setAuthorizedBrokerSymbol]);

  const currency = selectedAccount?.currency ?? 'USD';
  const usedMargin = selectedAccount?.lastMargin ?? exposureData?.marginUsed ?? null;
  const freeMargin = selectedAccount?.lastFreeMargin ?? exposureData?.freeMargin ?? null;
  const marginLevel = selectedAccount?.lastMarginLevel ?? exposureData?.marginLevelPercent ?? null;
  const leverage = selectedAccount?.leverage ?? null;

  const showMoney = (val: string | null | undefined) =>
    hideBalances ? '••••••' : formatCurrency(val, currency);

  return (
    <div className={css.pageStack}>
      <div className={css.positionsOverview}>
        <AurumAccountBanner />

        <section className={css.statGrid} aria-label="Account margin metrics">
          <div className={css.statBox}>
            <span>Used margin</span>
            <strong>{selectedAccount ? showMoney(usedMargin) : 'N/A'}</strong>
          </div>
          <div className={css.statBox}>
            <span>Free margin</span>
            <strong>{selectedAccount ? showMoney(freeMargin) : 'N/A'}</strong>
          </div>
          <div className={css.statBox}>
            <span>Margin level</span>
            <strong>
              {selectedAccount
                ? hideBalances
                  ? '•••••'
                  : marginLevel
                    ? Number.isFinite(Number(marginLevel))
                      ? `${Number(marginLevel).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
                      : `${marginLevel}%`
                    : 'N/A'
                : 'N/A'}
            </strong>
          </div>
          <div className={css.statBox}>
            <span>Leverage</span>
            <strong>
              {selectedAccount && typeof leverage === 'number' && leverage > 0
                ? `1:${leverage}`
                : 'N/A'}
            </strong>
          </div>
        </section>
      </div>

      <PositionsExposurePanel />
    </div>
  );
}
