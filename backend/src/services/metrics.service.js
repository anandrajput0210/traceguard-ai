import { getServiceHealth } from './health.service.js';
import { fetchServiceStats } from './serviceStats.service.js';

const SERVICE_IDS = { order: 'order-service', payment: 'payment-service', inventory: 'inventory-service' };
const EMPTY = { count: 0, errors: 0, errorRatePercent: 0, avgMs: null, p50Ms: null, p95Ms: null, p99Ms: null, minMs: null, maxMs: null, lastErrorAt: null };

function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Builds the dashboard payload from measured data only (pure).
 * stats: { order, payment, inventory } each a /stats response or null.
 * health: result of getServiceHealth. openIncidents: [{ id, blastRadius }].
 * Latency, error rate and throughput describe the user-facing checkout (order-service POST /checkout).
 */
export function buildDashboardMetrics({ stats, health, openIncidents = [], windowMinutes = 5 }) {
  const checkout = stats.order?.routes?.['POST /checkout'] ?? EMPTY;
  const services = health.services;
  const healthy = services.filter((s) => s.status === 'HEALTHY').length;
  const healthScore = services.length ? Math.round((healthy / services.length) * 100) : 0;

  const buckets = stats.order?.perMinute ?? [];
  const series = buckets.map((b, i) => ({ label: i === buckets.length - 1 ? 'now' : `T-${buckets.length - 1 - i}`, rpm: b.count }));
  const current = buckets.at(-1)?.count ?? 0;
  const previous = buckets.at(-2)?.count ?? 0;
  const peak = buckets.reduce((best, b) => (b.count > (best?.count ?? -1) ? b : best), null);

  const rows = [];
  for (const [key, id] of Object.entries(SERVICE_IDS)) {
    for (const [route, r] of Object.entries(stats[key]?.routes ?? {})) rows.push({ endpoint: route, service: id, ...r });
  }
  const incidentFor = (service) => openIncidents.find((i) => String(i.blastRadius ?? '').includes(service))?.id ?? null;

  return {
    source: 'live-services',
    windowMinutes,
    criticalAlertCount: openIncidents.length,
    healthScore,
    healthGrade: healthScore >= 95 ? 'A' : healthScore >= 80 ? 'B' : 'C',
    activeServices: services.filter((s) => s.reachable).length,
    totalServices: services.length,
    totalTraces: checkout.count,
    totalErrors: checkout.errors,
    errorRatePercent: checkout.errorRatePercent,
    avgResponseMs: checkout.avgMs ?? 0,
    responseStatus: (checkout.avgMs ?? 0) <= 300 ? 'GOOD' : 'SLOW',
    latencyDistribution: {
      sampleCount: `${checkout.count} checkouts`,
      p50Ms: checkout.p50Ms ?? 0,
      p95Ms: checkout.p95Ms ?? 0,
      p99Ms: checkout.p99Ms ?? 0,
      minMs: checkout.minMs ?? 0,
      maxMs: checkout.maxMs ?? 0,
    },
    throughput: {
      currentRpm: current,
      deltaPercent: previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : 0,
      peakRpm: peak?.count ?? 0,
      peakTime: peak ? timeLabel(peak.endsAt) : '--:--',
      series,
    },
    errorHotspots: rows
      .filter((r) => r.errors > 0)
      .sort((a, b) => b.errors - a.errors)
      .slice(0, 4)
      .map((r) => ({
        id: `${r.service}:${r.endpoint}`,
        endpoint: r.endpoint,
        service: r.service,
        totalRequests: r.count,
        errorCount: r.errors,
        errorRate: r.errorRatePercent,
        lastErrorAt: r.lastErrorAt,
        incidentId: incidentFor(r.service),
      })),
    slowestEndpoints: rows
      .filter((r) => r.count >= 5 && r.p95Ms !== null)
      .sort((a, b) => b.p95Ms - a.p95Ms)
      .slice(0, 5)
      .map((r) => ({ endpoint: r.endpoint, service: r.service, avgMs: r.avgMs, p95Ms: r.p95Ms, requests: r.count, errorRate: r.errorRatePercent })),
  };
}

/**
 * Live dashboard metrics: measured request stats from the microservices plus service health and open incidents.
 */
export async function getDashboardMetrics(prisma, { getStats = fetchServiceStats, windowMinutes = 5 } = {}) {
  const windowMs = windowMinutes * 60_000;
  const [order, payment, inventory, health, openIncidents] = await Promise.all([
    getStats('order', windowMs),
    getStats('payment', windowMs),
    getStats('inventory', windowMs),
    getServiceHealth(prisma, { getStats }),
    prisma.incident.findMany({ where: { status: { in: ['OPEN', 'INVESTIGATING'] } }, select: { id: true, blastRadius: true } }),
  ]);
  return buildDashboardMetrics({ stats: { order, payment, inventory }, health, openIncidents, windowMinutes });
}
