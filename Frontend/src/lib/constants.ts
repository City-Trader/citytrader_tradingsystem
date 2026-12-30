export const GOLD_SYMBOL = 'XAUUSD' as const;
export type GoldSymbol = typeof GOLD_SYMBOL;

export const GOLD_FRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const;
export type GoldFrame = (typeof GOLD_FRAMES)[number];

export const FRAME_LABELS: Record<GoldFrame, string> = {
  M1: '1m',
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  H4: '4h',
  D1: '1D',
};

export const THEME_STORAGE_KEY = 'city-trader-theme';
export type ThemeMode = 'dark' | 'light';

export type ConnectionState =
  | 'MOCK'
  | 'CONNECTING'
  | 'LIVE'
  | 'DELAYED'
  | 'STALE'
  | 'DISCONNECTED'
  | 'UNCONFIGURED'
  | 'MARKET_CLOSED';

export type FeedTone = 'mock' | 'live' | 'warn' | 'danger' | 'neutral';

export const FEED_STATUS_META: Record<
  ConnectionState,
  { label: string; shortLabel: string; tone: FeedTone; description: string }
> = {
  MOCK: {
    label: 'Simulated / Mock',
    shortLabel: 'Mock feed',
    tone: 'mock',
    description: 'Backend is serving simulated development data — not real broker prices.',
  },
  CONNECTING: {
    label: 'Connecting',
    shortLabel: 'Connecting',
    tone: 'neutral',
    description: 'Establishing feed session. Data is not yet confirmed as live.',
  },
  LIVE: {
    label: 'Live feed',
    shortLabel: 'Live feed',
    tone: 'live',
    description: 'Backend confirmed a fresh, non-simulated broker market feed.',
  },
  DELAYED: {
    label: 'Delayed',
    shortLabel: 'Delayed',
    tone: 'warn',
    description: 'Connected, but quote age exceeds the normal freshness window.',
  },
  STALE: {
    label: 'Stale',
    shortLabel: 'Stale',
    tone: 'warn',
    description: 'Quote age exceeds the stale threshold. Treat prices as last known.',
  },
  DISCONNECTED: {
    label: 'Disconnected',
    shortLabel: 'Offline',
    tone: 'danger',
    description: 'No active connection to the market data feed.',
  },
  UNCONFIGURED: {
    label: 'Market status unavailable',
    shortLabel: 'Feed unknown',
    tone: 'neutral',
    description: 'The market data service has not confirmed the current feed status.',
  },
  MARKET_CLOSED: {
    label: 'Market closed',
    shortLabel: 'Market closed',
    tone: 'neutral',
    description: 'Session break or weekend closure. No new ticks expected.',
  },
};

export const ALLOWED_ALERT_OFFSETS_MINUTES = [0, 5, 15, 30, 60, 120, 1440] as const;
export type AlertOffsetMinutes = (typeof ALLOWED_ALERT_OFFSETS_MINUTES)[number];

export interface NavItem {
  id:
    | 'chart'
    | 'trade'
    | 'positions'
    | 'pnl'
    | 'profile'
    | 'accounts'
    | 'calendar'
    | 'journal'
    | 'analytics'
    | 'signals';
  href: string;
  label: string;
  mobileLabel?: string;
  heading: string;
}

export const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  { id: 'chart', href: '/', label: 'Chart', mobileLabel: 'Chart', heading: 'Market overview' },
  { id: 'trade', href: '/trade', label: 'Trade', mobileLabel: 'Trade', heading: 'Trade' },
  { id: 'positions', href: '/positions', label: 'Positions', mobileLabel: 'Positions', heading: 'Positions' },
  { id: 'pnl', href: '/pnl', label: 'P&L calendar', mobileLabel: 'P&L', heading: 'P&L calendar' },
] as const;

export const MOBILE_NAV_ITEMS: readonly NavItem[] = [
  ...PRIMARY_NAV_ITEMS,
  { id: 'profile', href: '/profile', label: 'Profile', mobileLabel: 'Profile', heading: 'Profile' },
] as const;

export const MORE_NAV_ITEMS: readonly NavItem[] = [
  { id: 'accounts', href: '/accounts', label: 'Accounts', heading: 'Accounts' },
  { id: 'calendar', href: '/calendar', label: 'Economic calendar', heading: 'Economic calendar' },
  { id: 'journal', href: '/journal', label: 'Trading journal', heading: 'Trading journal' },
  { id: 'analytics', href: '/analytics', label: 'Analytics', heading: 'Analytics' },
  { id: 'signals', href: '/signals', label: 'VIP signals', heading: 'VIP signals' },
] as const;

export const SECONDARY_ROUTE_HEADINGS: Record<string, string> = {
  '/profile': 'Profile',
  '/accounts': 'Accounts',
  '/calendar': 'Economic calendar',
  '/journal': 'Trading journal',
  '/analytics': 'Analytics',
  '/signals': 'VIP signals',
  '/notifications': 'Notifications',
  '/settings': 'Profile & settings',
  '/login': 'Sign in',
};
