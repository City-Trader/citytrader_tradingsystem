import { Injectable } from '@nestjs/common';

interface HttpCounter {
  count: number;
  durationMsSum: number;
}

export interface MarketMetricsSnapshot {
  quoteAgeMs: number | null;
  lastFeedLatencyMs: number;
  avgFeedLatencyMs: number;
  p95FeedLatencyMs: number;
  acceptedTicks: number;
  duplicateTicks: number;
  outOfOrderAcceptedTicks: number;
  droppedOutOfOrderTicks: number;
  invalidTicks: number;
  lateClosedBarTicks: number;
  reconnectCount: number;
  connected: boolean;
}

export interface MetaRpcOperationalMetrics {
  requestsPerMinute: number;
  requestsByEndpoint: Record<string, number>;
  rateLimitRejectionsLocal: number;
  rateLimitRejectionsProvider: number;
  rateLimitRejectionsRedis: number;
  pendingQueueSize: number;
  lastLatencyMs: number;
  avgLatencyMs: number;
  symbolCacheHits: number;
  symbolCacheMisses: number;
  symbolCacheInFlightCoalesced: number;
  symbolCacheStaleServes: number;
  symbolCacheLastRefreshAtMs: number | null;
}

@Injectable()
export class MetricsService {
  private readonly httpCounters = new Map<string, HttpCounter>();
  private wsConnectedClients = 0;
  private wsActiveSubscriptions = 0;
  private wsSlowClientDrops = 0;
  private dbHealthy = 0;
  private redisHealthy = 0;
  private market: MarketMetricsSnapshot = {
    quoteAgeMs: null,
    lastFeedLatencyMs: 0,
    avgFeedLatencyMs: 0,
    p95FeedLatencyMs: 0,
    acceptedTicks: 0,
    duplicateTicks: 0,
    outOfOrderAcceptedTicks: 0,
    droppedOutOfOrderTicks: 0,
    invalidTicks: 0,
    lateClosedBarTicks: 0,
    reconnectCount: 0,
    connected: false,
  };

  public recordHttpRequest(method: string, route: string, status: number, durationMs: number): void {
    const key = `${method}|${route}|${status}`;
    const existing = this.httpCounters.get(key) ?? { count: 0, durationMsSum: 0 };
    existing.count += 1;
    existing.durationMsSum += durationMs;
    this.httpCounters.set(key, existing);
  }

  public setWsGauge(connectedClients: number, activeSubscriptions: number): void {
    this.wsConnectedClients = connectedClients;
    this.wsActiveSubscriptions = activeSubscriptions;
  }

  public incrementWsSlowClientDrops(): void {
    this.wsSlowClientDrops += 1;
  }

  public getWsStats(): {
    connectedClients: number;
    activeSubscriptions: number;
    slowClientDrops: number;
  } {
    return {
      connectedClients: this.wsConnectedClients,
      activeSubscriptions: this.wsActiveSubscriptions,
      slowClientDrops: this.wsSlowClientDrops,
    };
  }

  public setInfraHealth(dbOk: boolean, redisOk: boolean): void {
    this.dbHealthy = dbOk ? 1 : 0;
    this.redisHealthy = redisOk ? 1 : 0;
  }

  private keyLevelsRecomputeCount = 0;
  private keyLevelsCoalescedCount = 0;
  private metaRpcMetrics: MetaRpcOperationalMetrics = {
    requestsPerMinute: 0,
    requestsByEndpoint: {},
    rateLimitRejectionsLocal: 0,
    rateLimitRejectionsProvider: 0,
    rateLimitRejectionsRedis: 0,
    pendingQueueSize: 0,
    lastLatencyMs: 0,
    avgLatencyMs: 0,
    symbolCacheHits: 0,
    symbolCacheMisses: 0,
    symbolCacheInFlightCoalesced: 0,
    symbolCacheStaleServes: 0,
    symbolCacheLastRefreshAtMs: null,
  };

  public incrementKeyLevelsRecompute(): void {
    this.keyLevelsRecomputeCount += 1;
  }

  public incrementKeyLevelsCoalesced(): void {
    this.keyLevelsCoalescedCount += 1;
  }

  public getKeyLevelsStats(): { recomputeCount: number; coalescedCount: number } {
    return {
      recomputeCount: this.keyLevelsRecomputeCount,
      coalescedCount: this.keyLevelsCoalescedCount,
    };
  }

  public updateMetaRpcMetrics(snapshot: Partial<MetaRpcOperationalMetrics>): void {
    this.metaRpcMetrics = { ...this.metaRpcMetrics, ...snapshot };
  }

  public updateMarketMetrics(snapshot: MarketMetricsSnapshot): void {
    this.market = snapshot;
  }

  public renderPrometheus(): string {
    const lines: string[] = [
      '# HELP buihelp_http_requests_total Total HTTP requests handled.',
      '# TYPE buihelp_http_requests_total counter',
    ];
    for (const [key, counter] of this.httpCounters.entries()) {
      const [method, route, status] = key.split('|');
      lines.push(
        `buihelp_http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${status}"} ${counter.count}`,
      );
    }

    lines.push(
      '# HELP buihelp_http_request_duration_ms_sum Cumulative HTTP request duration in milliseconds.',
      '# TYPE buihelp_http_request_duration_ms_sum counter',
    );
    for (const [key, counter] of this.httpCounters.entries()) {
      const [method, route, status] = key.split('|');
      lines.push(
        `buihelp_http_request_duration_ms_sum{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${status}"} ${counter.durationMsSum.toFixed(2)}`,
      );
    }

    lines.push(
      '# HELP buihelp_ws_connected_clients Current connected Socket.IO clients.',
      '# TYPE buihelp_ws_connected_clients gauge',
      `buihelp_ws_connected_clients ${this.wsConnectedClients}`,
      '# HELP buihelp_ws_active_subscriptions Active market room subscriptions across clients.',
      '# TYPE buihelp_ws_active_subscriptions gauge',
      `buihelp_ws_active_subscriptions ${this.wsActiveSubscriptions}`,
      '# HELP buihelp_ws_slow_client_drops_total Transient quote packets dropped for slow clients.',
      '# TYPE buihelp_ws_slow_client_drops_total counter',
      `buihelp_ws_slow_client_drops_total ${this.wsSlowClientDrops}`,
      '# HELP buihelp_db_up PostgreSQL / persistence driver health (1=up, 0=down).',
      '# TYPE buihelp_db_up gauge',
      `buihelp_db_up ${this.dbHealthy}`,
      '# HELP buihelp_redis_up Redis / event bus health (1=up, 0=down).',
      '# TYPE buihelp_redis_up gauge',
      `buihelp_redis_up ${this.redisHealthy}`,
      '# HELP buihelp_market_feed_connected Market data feed connectivity (1=connected, 0=disconnected).',
      '# TYPE buihelp_market_feed_connected gauge',
      `buihelp_market_feed_connected ${this.market.connected ? 1 : 0}`,
      '# HELP buihelp_market_quote_age_ms Age of most recent accepted quote in milliseconds.',
      '# TYPE buihelp_market_quote_age_ms gauge',
      `buihelp_market_quote_age_ms ${this.market.quoteAgeMs ?? -1}`,
      '# HELP buihelp_market_feed_latency_ms Last measured feed ingestion latency in milliseconds.',
      '# TYPE buihelp_market_feed_latency_ms gauge',
      `buihelp_market_feed_latency_ms ${this.market.lastFeedLatencyMs}`,
      '# HELP buihelp_market_feed_latency_p95_ms P95 measured feed ingestion latency in milliseconds.',
      '# TYPE buihelp_market_feed_latency_p95_ms gauge',
      `buihelp_market_feed_latency_p95_ms ${this.market.p95FeedLatencyMs}`,
      '# HELP buihelp_market_ticks_total Total ticks processed by outcome.',
      '# TYPE buihelp_market_ticks_total counter',
      `buihelp_market_ticks_total{outcome="accepted"} ${this.market.acceptedTicks}`,
      `buihelp_market_ticks_total{outcome="duplicate"} ${this.market.duplicateTicks}`,
      `buihelp_market_ticks_total{outcome="out_of_order_accepted"} ${this.market.outOfOrderAcceptedTicks}`,
      `buihelp_market_ticks_total{outcome="dropped_out_of_order"} ${this.market.droppedOutOfOrderTicks}`,
      `buihelp_market_ticks_total{outcome="invalid"} ${this.market.invalidTicks}`,
      `buihelp_market_ticks_total{outcome="late_closed_bar"} ${this.market.lateClosedBarTicks}`,
      '# HELP buihelp_market_reconnects_total Total upstream market feed reconnect attempts.',
      '# TYPE buihelp_market_reconnects_total counter',
      `buihelp_market_reconnects_total ${this.market.reconnectCount}`,
      '# HELP buihelp_key_levels_recomputations_total Total key-level recomputations executed.',
      '# TYPE buihelp_key_levels_recomputations_total counter',
      `buihelp_key_levels_recomputations_total ${this.keyLevelsRecomputeCount}`,
      '# HELP buihelp_key_levels_coalesced_total Forming candle key-level updates coalesced.',
      '# TYPE buihelp_key_levels_coalesced_total counter',
      `buihelp_key_levels_coalesced_total ${this.keyLevelsCoalescedCount}`,
      '# HELP buihelp_metarpc_rest_requests_per_minute MetaRPC REST requests in trailing 60s window.',
      '# TYPE buihelp_metarpc_rest_requests_per_minute gauge',
      `buihelp_metarpc_rest_requests_per_minute ${this.metaRpcMetrics.requestsPerMinute}`,
      '# HELP buihelp_metarpc_rest_pending_queue_size Pending MetaRPC REST rate-limiter queue depth.',
      '# TYPE buihelp_metarpc_rest_pending_queue_size gauge',
      `buihelp_metarpc_rest_pending_queue_size ${this.metaRpcMetrics.pendingQueueSize}`,
      '# HELP buihelp_metarpc_rest_latency_ms Last MetaRPC REST call duration in milliseconds.',
      '# TYPE buihelp_metarpc_rest_latency_ms gauge',
      `buihelp_metarpc_rest_latency_ms ${this.metaRpcMetrics.lastLatencyMs}`,
      '# HELP buihelp_metarpc_rest_latency_avg_ms Average MetaRPC REST call duration in milliseconds.',
      '# TYPE buihelp_metarpc_rest_latency_avg_ms gauge',
      `buihelp_metarpc_rest_latency_avg_ms ${this.metaRpcMetrics.avgLatencyMs}`,
      '# HELP buihelp_metarpc_rate_limit_rejections_total MetaRPC rate-limit rejections by source.',
      '# TYPE buihelp_metarpc_rate_limit_rejections_total counter',
      `buihelp_metarpc_rate_limit_rejections_total{source="local"} ${this.metaRpcMetrics.rateLimitRejectionsLocal}`,
      `buihelp_metarpc_rate_limit_rejections_total{source="provider"} ${this.metaRpcMetrics.rateLimitRejectionsProvider}`,
      `buihelp_metarpc_rate_limit_rejections_total{source="redis_unavailable"} ${this.metaRpcMetrics.rateLimitRejectionsRedis}`,
      '# HELP buihelp_symbol_cache_hits_total Symbol metadata cache hits.',
      '# TYPE buihelp_symbol_cache_hits_total counter',
      `buihelp_symbol_cache_hits_total ${this.metaRpcMetrics.symbolCacheHits}`,
      '# HELP buihelp_symbol_cache_misses_total Symbol metadata cache misses.',
      '# TYPE buihelp_symbol_cache_misses_total counter',
      `buihelp_symbol_cache_misses_total ${this.metaRpcMetrics.symbolCacheMisses}`,
      '# HELP buihelp_symbol_cache_coalesced_total Concurrent duplicate symbol metadata fetches prevented.',
      '# TYPE buihelp_symbol_cache_coalesced_total counter',
      `buihelp_symbol_cache_coalesced_total ${this.metaRpcMetrics.symbolCacheInFlightCoalesced}`,
      '# HELP buihelp_symbol_cache_stale_serves_total Expired symbol specs served as stale fallback.',
      '# TYPE buihelp_symbol_cache_stale_serves_total counter',
      `buihelp_symbol_cache_stale_serves_total ${this.metaRpcMetrics.symbolCacheStaleServes}`,
      '# HELP buihelp_symbol_cache_last_refresh_timestamp_ms Epoch ms of latest symbol spec refresh.',
      '# TYPE buihelp_symbol_cache_last_refresh_timestamp_ms gauge',
      `buihelp_symbol_cache_last_refresh_timestamp_ms ${this.metaRpcMetrics.symbolCacheLastRefreshAtMs ?? -1}`,
    );

    for (const [endpoint, count] of Object.entries(this.metaRpcMetrics.requestsByEndpoint)) {
      lines.push(
        `buihelp_metarpc_rest_requests_total{endpoint="${escapeLabel(endpoint)}"} ${count}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}
