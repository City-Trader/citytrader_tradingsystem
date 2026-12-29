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
    );

    return `${lines.join('\n')}\n`;
  }
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}
