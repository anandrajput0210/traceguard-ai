import { SCENARIOS } from '../../../microservices/shared/scenarios.js';
import { getSandboxStatus as fetchSandboxStatus } from './sandbox.service.js';

const SERVICE_NAMES = {
  order: 'order-service',
  payment: 'payment-service',
  inventory: 'inventory-service',
};

const INCIDENT_ERROR_FLOOR = 5;
const INCIDENT_P95_FLOOR_MS = 1000;

function getActiveFaults(serviceKey, config = {}) {
  return Object.entries(SCENARIOS)
    .filter(([, scenario]) =>
      scenario.steps.some(
        (step) => step.service === serviceKey && Object.is(config[step.key], step.value),
      ),
    )
    .map(([name]) => name);
}

function getFaultP95Floor(serviceKey, activeFaults) {
  return Math.max(
    0,
    ...activeFaults.flatMap((fault) =>
      SCENARIOS[fault].steps
        .filter((step) => step.service === serviceKey)
        .map((step) => {
          if (step.key.endsWith('latency_ms')) return Number(step.value) + 200;
          if (step.key.includes('pool_max')) return 1800;
          if (step.key.includes('ledger.schema')) return 1400;
          if (step.key.includes('accepting_traffic')) return 1200;
          return 1000;
        }),
    ),
  );
}

function getEvidenceMetrics(rows) {
  const hasErrorLogs = rows.some(
    (row) => row.type === 'LOG' && row.payload?.level === 'ERROR',
  );
  const metricRows = rows
    .filter((row) => row.type === 'METRIC')
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  const errorRateMetric = metricRows.find((row) => row.payload?.metric === 'error_rate');
  const p95Metric = metricRows.find((row) => row.payload?.metric === 'p95_latency_ms');
  const latencySamples = rows
    .map((row) => Number(row.payload?.latencyMs ?? row.payload?.durationMs))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  const measuredP95 = p95Metric
    ? Number(p95Metric.payload.value)
    : latencySamples.length
      ? latencySamples[Math.ceil(latencySamples.length * 0.95) - 1]
      : null;
  const logErrorRate = hasErrorLogs ? 5 : 0;
  const metricErrorRate = errorRateMetric ? Number(errorRateMetric.payload.value) : 0;

  return {
    errorRatePercent: Math.max(logErrorRate, metricErrorRate),
    measuredP95,
    lastEvidenceAt: rows.length
      ? new Date(Math.max(...rows.map((row) => row.timestamp.getTime())))
      : null,
  };
}

function incidentServices(incident) {
  const services = new Set(
    String(incident.blastRadius ?? '')
      .split(',')
      .map((service) => service.trim())
      .filter(Boolean),
  );
  for (const evidence of incident.evidence ?? []) services.add(evidence.service);
  return services;
}

/**
 * Combines current sandbox config, open incidents, and five minutes of evidence into service health.
 */
export async function getServiceHealth(
  prisma,
  { now = new Date(), getSandboxStatus = fetchSandboxStatus } = {},
) {
  const cutoff = new Date(now.getTime() - 5 * 60_000);
  const [incidents, recentEvidence, sandbox] = await Promise.all([
    prisma.incident.findMany({
      where: { status: { in: ['OPEN', 'INVESTIGATING'] } },
      select: {
        id: true,
        blastRadius: true,
        evidence: { select: { service: true } },
      },
    }),
    prisma.evidenceItem.findMany({
      where: {
        type: { in: ['LOG', 'METRIC'] },
        timestamp: { gte: cutoff },
      },
      select: { service: true, type: true, timestamp: true, payload: true },
      orderBy: { timestamp: 'desc' },
    }),
    getSandboxStatus(),
  ]);

  const rowsByService = new Map(
    Object.values(SERVICE_NAMES).map((service) => [service, []]),
  );
  for (const row of recentEvidence) rowsByService.get(row.service)?.push(row);

  const services = Object.entries(SERVICE_NAMES).map(([serviceKey, id]) => {
    const live = sandbox[serviceKey] ?? { reachable: false, config: {} };
    const config = live.config ?? {};
    const activeFaults = getActiveFaults(serviceKey, config);
    const affectedIncidents = incidents.filter((incident) => incidentServices(incident).has(id));
    const evidenceMetrics = getEvidenceMetrics(rowsByService.get(id) ?? []);
    let errorRatePercent = evidenceMetrics.errorRatePercent;
    let p95LatencyMs = evidenceMetrics.measuredP95;

    if (affectedIncidents.length) {
      errorRatePercent = Math.max(errorRatePercent, INCIDENT_ERROR_FLOOR);
      p95LatencyMs = Math.max(p95LatencyMs ?? 0, INCIDENT_P95_FLOOR_MS);
    }
    if (activeFaults.length) {
      errorRatePercent = Math.max(errorRatePercent, 15);
      p95LatencyMs = Math.max(
        p95LatencyMs ?? 0,
        getFaultP95Floor(serviceKey, activeFaults),
      );
    }

    const status =
      !live.reachable ||
      activeFaults.length > 0 ||
      errorRatePercent >= 20 ||
      (p95LatencyMs ?? 0) >= 2000
        ? 'CRITICAL'
        : affectedIncidents.length > 0 ||
            errorRatePercent >= 5 ||
            (p95LatencyMs ?? 0) >= 1000
          ? 'DEGRADED'
          : 'HEALTHY';

    return {
      id,
      name: id.replace('-service', '').replace(/^\w/, (letter) => letter.toUpperCase()) + ' Service',
      status,
      reachable: live.reachable,
      errorRatePercent: Number(errorRatePercent.toFixed(1)),
      p95LatencyMs: p95LatencyMs === null ? null : Math.round(p95LatencyMs),
      activeIncidentIds: affectedIncidents.map((incident) => incident.id),
      activeFaults,
      lastEvidenceAt: evidenceMetrics.lastEvidenceAt?.toISOString() ?? null,
    };
  });

  return { services };
}
