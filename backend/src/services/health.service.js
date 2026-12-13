import { SCENARIOS } from '../../../microservices/shared/scenarios.js';
import { getSandboxStatus as fetchSandboxStatus } from './sandbox.service.js';
import { fetchServiceStats } from './serviceStats.service.js';

const SERVICE_NAMES = {
  order: 'order-service',
  payment: 'payment-service',
  inventory: 'inventory-service',
};

const HEALTH_WINDOW_MS = 60_000;

function getActiveFaults(serviceKey, config = {}) {
  return Object.entries(SCENARIOS)
    .filter(([, scenario]) =>
      scenario.steps.some(
        (step) => step.service === serviceKey && Object.is(config[step.key], step.value),
      ),
    )
    .map(([name]) => name);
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
 * Service health from measured data only: the last 60 s of request statistics reported by each service,
 * its live sandbox config (a known fault setting is a fact) and the open incidents. No invented minimums:
 * with no traffic in the window the error rate is 0 and p95 is null.
 */
export async function getServiceHealth(
  prisma,
  { getSandboxStatus = fetchSandboxStatus, getStats = fetchServiceStats } = {},
) {
  const [incidents, sandbox, statsList] = await Promise.all([
    prisma.incident.findMany({
      where: { status: { in: ['OPEN', 'INVESTIGATING'] } },
      select: { id: true, blastRadius: true, evidence: { select: { service: true } } },
    }),
    getSandboxStatus(),
    Promise.all(Object.keys(SERVICE_NAMES).map((key) => getStats(key, HEALTH_WINDOW_MS))),
  ]);

  const services = Object.entries(SERVICE_NAMES).map(([serviceKey, id], index) => {
    const live = sandbox[serviceKey] ?? { reachable: false, config: {} };
    const activeFaults = getActiveFaults(serviceKey, live.config ?? {});
    const affectedIncidents = incidents.filter((incident) => incidentServices(incident).has(id));
    const total = statsList[index]?.total;
    const errorRatePercent = total?.errorRatePercent ?? 0;
    const p95LatencyMs = total?.p95Ms ?? null;

    const status =
      !live.reachable || activeFaults.length > 0 || errorRatePercent >= 20 || (p95LatencyMs ?? 0) >= 2000
        ? 'CRITICAL'
        : affectedIncidents.length > 0 || errorRatePercent >= 5 || (p95LatencyMs ?? 0) >= 1000
          ? 'DEGRADED'
          : 'HEALTHY';

    return {
      id,
      name: id.replace('-service', '').replace(/^\w/, (letter) => letter.toUpperCase()) + ' Service',
      status,
      reachable: live.reachable,
      errorRatePercent,
      p95LatencyMs,
      requestsLastMinute: total?.count ?? 0,
      activeIncidentIds: affectedIncidents.map((incident) => incident.id),
      activeFaults,
    };
  });

  return { services };
}
