import { ErrorCode, MarketDataProviderType } from '@bui-help/shared-types';
import { HttpStatus } from '@nestjs/common';
import { createHash } from 'crypto';
import { AppException } from '../../common/exceptions/app.exception';
import { MetaRpcAccountInfo } from './metarpc-client.interface';

const CITY_TRADER_METARPC_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

/**
 * Generates a deterministic RFC 4122 UUID v5 derived from server + login so restarts
 * always target the exact same terminal identity instead of spawning duplicate terminals.
 */
export function deriveDeterministicTerminalGuid(
  server: string,
  login: string | number,
  namespaceUuid = CITY_TRADER_METARPC_NAMESPACE,
): string {
  const nsBytes = Buffer.from(namespaceUuid.replace(/-/g, ''), 'hex');
  const nameBytes = Buffer.from(`city-trader:metarpc:${server.trim().toLowerCase()}:${String(login).trim()}`, 'utf8');
  const hash = createHash('sha1').update(nsBytes).update(nameBytes).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Prevents accidental creation of billable cloud terminals unless explicitly approved.
 */
export function assertTerminalCreationAllowed(input: {
  configuredTerminalId: string;
  allowTerminalCreation: boolean;
}): { terminalId: string; reusingConfiguredTerminal: boolean } {
  const trimmed = input.configuredTerminalId.trim();
  if (trimmed.length > 0) {
    return { terminalId: trimmed, reusingConfiguredTerminal: true };
  }
  if (!input.allowTerminalCreation) {
    throw new AppException(
      ErrorCode.FORBIDDEN,
      'MetaRPC terminal creation is disabled (METARPC_ALLOW_TERMINAL_CREATION=false). Supply an existing authorized METARPC_TERMINAL_ID or obtain explicit owner approval.',
      HttpStatus.FORBIDDEN,
      { provider: MarketDataProviderType.METARPC, reason: 'TERMINAL_CREATION_BLOCKED' },
    );
  }
  return { terminalId: '', reusingConfiguredTerminal: false };
}

/**
 * Hard safety guard enforcing DEMO-only, read-only accounts in Phase 6.1.
 * Rejects REAL, CONTEST, UNKNOWN, and mismatched login/server responses.
 */
export function assertDemoReadOnlyAccount(
  info: MetaRpcAccountInfo,
  expected: {
    login?: string | number;
    server?: string;
    demoOnly: boolean;
    readOnly: boolean;
  },
): void {
  if (!expected.demoOnly || !expected.readOnly) {
    throw new AppException(
      ErrorCode.LIVE_TRADING_BLOCKED,
      'MetaRPC must operate strictly in demo-only, read-only mode in Phase 6.1.',
      HttpStatus.FORBIDDEN,
      { provider: MarketDataProviderType.METARPC },
    );
  }

  // Explicitly reject REAL, CONTEST, and UNKNOWN classifications.
  if (info.tradeMode !== 'DEMO') {
    throw new AppException(
      ErrorCode.LIVE_TRADING_BLOCKED,
      `Rejected MetaRPC account classification '${info.tradeMode}'. Only verified 'DEMO' accounts are allowed.`,
      HttpStatus.FORBIDDEN,
      {
        provider: MarketDataProviderType.METARPC,
        tradeMode: info.tradeMode,
        tradeModeCode: info.tradeModeCode,
      },
    );
  }

  if (!info.server?.trim() || !Number.isFinite(info.login) || info.login <= 0) {
    throw new AppException(
      ErrorCode.BROKER_UNAVAILABLE,
      'MetaRPC account summary is missing valid login or broker server identity.',
      HttpStatus.SERVICE_UNAVAILABLE,
      { provider: MarketDataProviderType.METARPC },
    );
  }

  if (expected.login !== undefined && String(info.login) !== String(expected.login).trim()) {
    throw new AppException(
      ErrorCode.FORBIDDEN,
      'Connected MetaRPC account login does not match the configured authorized demo login.',
      HttpStatus.FORBIDDEN,
      { provider: MarketDataProviderType.METARPC },
    );
  }

  if (
    expected.server !== undefined &&
    expected.server.trim().length > 0 &&
    info.server.trim().toLowerCase() !== expected.server.trim().toLowerCase()
  ) {
    throw new AppException(
      ErrorCode.FORBIDDEN,
      `Connected MetaRPC broker server '${info.server}' does not match configured server '${expected.server}'.`,
      HttpStatus.FORBIDDEN,
      { provider: MarketDataProviderType.METARPC },
    );
  }
}
