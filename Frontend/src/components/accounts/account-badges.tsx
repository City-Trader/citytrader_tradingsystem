import React from 'react';
import { Badge } from '@/components/ui/badge';
import type { BrokerAccountDto } from '@/types/domain';
import type { AccountWsState } from '@/components/providers/account-provider';

export function AccountTypeBadge({ accountType }: { accountType: string }) {
  if (accountType === 'CENT_DEMO') return <Badge variant="demo">CENT DEMO</Badge>;
  if (accountType === 'LIVE' || accountType === 'CENT_LIVE') {
    return <Badge variant="sell">{accountType.replace('_', ' ')}</Badge>;
  }
  return <Badge variant="demo">DEMO</Badge>;
}

export function AccountOriginBadge({ account }: { account: Pick<BrokerAccountDto, 'provider' | 'isSimulated'> }) {
  if (account.isSimulated || account.provider === 'MOCK') {
    return <Badge variant="medium">MOCK · SIMULATED</Badge>;
  }
  if (account.provider === 'METARPC') {
    return <Badge variant="lavender">METARPC</Badge>;
  }
  return <Badge variant="neutral">{account.provider}</Badge>;
}

export function AccountConnectionBadge({ status }: { status: string }) {
  switch (status) {
    case 'CONNECTED':
      return <Badge variant="buy">Connected</Badge>;
    case 'PENDING':
      return <Badge variant="medium">Pending</Badge>;
    case 'ERROR':
    case 'DISABLED':
      return <Badge variant="sell">{status.charAt(0) + status.slice(1).toLowerCase()}</Badge>;
    case 'DISCONNECTED':
      return <Badge variant="neutral">Disconnected</Badge>;
    default:
      return <Badge variant="neutral">{status}</Badge>;
  }
}

export function AccountStreamBadge({ wsState }: { wsState: AccountWsState }) {
  switch (wsState) {
    case 'CONNECTED':
      return <Badge variant="buy">Account stream online</Badge>;
    case 'CONNECTING':
      return <Badge variant="neutral">Account stream connecting</Badge>;
    case 'STALE':
      return <Badge variant="medium">Account stream stale</Badge>;
    case 'ERROR':
      return <Badge variant="sell">Account stream error</Badge>;
    case 'DISCONNECTED':
      return <Badge variant="neutral">Account stream offline</Badge>;
    default:
      return null;
  }
}
