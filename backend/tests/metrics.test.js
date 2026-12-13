import { describe, expect, it } from 'vitest';
import { percentile, summarize, summarizeSamples } from '../../microservices/shared/stats.js';
import { buildDashboardMetrics } from '../src/services/metrics.service.js';

const now = Date.parse('2026-12-12T10:00:00.000Z');
const sample = (agoMs, ms, status = 200, route = 'POST /checkout') => ({ t: now - agoMs, route, ms, status });

describe('stats', () => {
  it('computes percentiles from measured samples', () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(sorted, 0.5)).toBe(50);
    expect(percentile(sorted, 0.95)).toBe(95);
    expect(percentile([], 0.95)).toBeNull();
  });

  it('summarises counts, errors (5xx) and latency', () => {
    const s = summarize([{ t: now, ms: 100, status: 200 }, { t: now, ms: 300, status: 503 }]);
    expect(s).toMatchObject({ count: 2, errors: 1, errorRatePercent: 50, avgMs: 200, minMs: 100, maxMs: 300 });
    expect(summarize([]).p95Ms).toBeNull();
  });

  it('groups by route, ignores old samples and buckets per minute (newest last)', () => {
    const out = summarizeSamples('order-service', [
      sample(10_000, 120), sample(20_000, 140, 500), sample(90_000, 100), sample(400_000, 999), sample(5_000, 50, 200, 'POST /pay'),
    ], 5 * 60_000, now);
    expect(out.routes['POST /checkout']).toMatchObject({ count: 3, errors: 1 });
    expect(out.routes['POST /pay'].count).toBe(1);
    expect(out.total.count).toBe(4);
    expect(out.perMinute).toHaveLength(5);
    expect(out.perMinute.at(-1).count).toBe(3);
    expect(out.perMinute.at(-2).count).toBe(1);
  });
});

describe('buildDashboardMetrics', () => {
  const orderStats = summarizeSamples('order-service', [sample(5_000, 200), sample(15_000, 2400, 503), sample(70_000, 180), sample(80_000, 190)], 5 * 60_000, now);
  const paymentStats = summarizeSamples('payment-service', [sample(5_000, 900, 503, 'POST /pay'), sample(6_000, 100, 200, 'POST /pay')], 5 * 60_000, now);
  const health = { services: [
    { id: 'order-service', status: 'DEGRADED', reachable: true },
    { id: 'payment-service', status: 'CRITICAL', reachable: true },
    { id: 'inventory-service', status: 'HEALTHY', reachable: true },
  ] };

  it('uses only measured values', () => {
    const m = buildDashboardMetrics({ stats: { order: orderStats, payment: paymentStats, inventory: null }, health, openIncidents: [{ id: 'INC-002', blastRadius: 'payment-service' }] });
    expect(m.errorRatePercent).toBe(25);
    expect(m.totalTraces).toBe(4);
    expect(m.latencyDistribution.maxMs).toBe(2400);
    expect(m.throughput.currentRpm).toBe(2);
    expect(m.throughput.series).toHaveLength(5);
    expect(m.healthScore).toBe(33);
    expect(m.errorHotspots[0]).toMatchObject({ endpoint: 'POST /checkout', errorCount: 1 });
    expect(m.errorHotspots.find((h) => h.service === 'payment-service').incidentId).toBe('INC-002');
    expect(m.slowestEndpoints.every((e) => e.requests >= 5)).toBe(true);
  });

  it('returns zeros, not made-up numbers, when there is no traffic', () => {
    const m = buildDashboardMetrics({ stats: { order: null, payment: null, inventory: null }, health });
    expect(m).toMatchObject({ errorRatePercent: 0, totalTraces: 0, avgResponseMs: 0 });
    expect(m.latencyDistribution.p95Ms).toBe(0);
    expect(m.throughput.series).toEqual([]);
    expect(m.errorHotspots).toEqual([]);
  });
});
