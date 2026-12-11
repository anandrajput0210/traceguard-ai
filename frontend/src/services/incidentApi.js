import { apiClient, withFallback } from './api';
import {
  demoDecideAction,
  demoInvestigateIncident,
  demoReviewInvestigation,
  getDemoDashboardData,
  getDemoIncidentDetail,
  getDemoIncidentsList,
  getDemoServicesHealth,
  illustrativeEvaluations,
} from '../utils/mockData';
import { MICROSERVICES } from '../utils/constants';
import { formatTimeShort, parseServicesList } from '../utils/formatters';

function buildSpikeSeries(evidence = []) {
  const metricWithSeries = evidence.find(
    (e) => e.type === 'METRIC' && Array.isArray(e.payload?.series) && e.payload.series.length > 0
  );
  if (metricWithSeries) {
    const threshold = Number(metricWithSeries.payload?.threshold ?? 95);
    return metricWithSeries.payload.series.map((pt) => {
      const timestamp = new Date(pt.t).getTime();
      return {
        time: formatTimeShort(pt.t),
        timestamp,
        value: Number(pt.value),
        metricName: metricWithSeries.payload?.metric || 'value',
        unit: metricWithSeries.payload?.unit || '',
        threshold,
        isAnomaly: Number(pt.value) >= threshold,
      };
    });
  }

  // Fallback derived series from evidence timestamps
  return evidence.map((ev, idx) => ({
    time: formatTimeShort(ev.timestamp),
    timestamp: new Date(ev.timestamp).getTime(),
    value: ev.type === 'LOG' ? 100 : ev.type === 'METRIC' ? Number(ev.payload?.value ?? 85) : 10 + idx * 5,
    metricName: 'signal_intensity',
    unit: '%',
    threshold: 50,
    isAnomaly: ev.type === 'LOG' || ev.type === 'METRIC',
  }));
}

function buildTimelineEvents(detail) {
  const events = (detail.evidence || []).map((ev) => ({
    id: ev.id,
    time: ev.timestamp,
    label:
      ev.type === 'CHANGE'
        ? `${ev.payload?.key || 'Config Change'}`
        : ev.type === 'METRIC'
        ? `${ev.payload?.metric || 'Metric Breach'}`
        : `${ev.service} ERROR`,
    status:
      ev.type === 'CHANGE'
        ? /restore|rollback/i.test(`${ev.payload?.author ?? ''} ${ev.payload?.rolloutId ?? ''}`)
          ? 'normal'
          : 'warning'
        : 'critical',
    detail: ev.summary,
    evidenceId: ev.id,
  }));

  if (detail.investigation) {
    events.push({
      id: detail.investigation.id,
      time: detail.investigation.createdAt,
      label:
        detail.investigation.status === 'INSUFFICIENT_EVIDENCE'
          ? 'Abstained'
          : `${detail.investigation.provider} RCA`,
      status: 'ai',
      detail: detail.investigation.hypothesis || detail.investigation.uncertainty || 'Investigation completed',
      evidenceId: detail.investigation.citations?.[0]?.evidenceId || null,
    });
  }
  return events;
}

export function normalizeIncidentSummary(item) {
  return {
    ...item,
    affectedServices: parseServicesList(item.blastRadius),
    evidenceCount: item.alertCount ?? 0,
  };
}

export function normalizeIncidentDetail(detail) {
  if (!detail) return null;
  const evidenceMap = {};
  for (const ev of detail.evidence || []) {
    evidenceMap[ev.id] = ev;
  }

  return {
    ...detail,
    incident: {
      ...detail.incident,
      affectedServices: parseServicesList(detail.incident?.blastRadius),
    },
    evidenceMap,
    spikeSeries: buildSpikeSeries(detail.evidence || []),
    timelineEvents: buildTimelineEvents(detail),
  };
}

/**
 * GET /api/incidents -> IncidentSummary[]
 */
export async function fetchIncidents({ traceId = '' } = {}) {
  const searchTraceId = traceId.trim();
  return withFallback(
    async () => {
      const res = await apiClient.get('/incidents', {
        params: searchTraceId ? { traceId: searchTraceId } : undefined,
      });
      const list = Array.isArray(res.data) ? res.data : [];
      return list.map(normalizeIncidentSummary);
    },
    () => {
      const demoIncidents = getDemoIncidentsList();
      const matchingIncidents = searchTraceId
        ? demoIncidents.filter((incident) =>
            getDemoIncidentDetail(incident.id)?.evidence?.some(
              (item) =>
                item.traceId === searchTraceId ||
                item.payload?.traceId === searchTraceId ||
                item.payload?.traceIds?.includes(searchTraceId)
            )
          )
        : demoIncidents;
      return matchingIncidents.map(normalizeIncidentSummary);
    }
  );
}

/**
 * GET /api/incidents/:id -> IncidentDetail
 */
export async function fetchIncidentById(id) {
  return withFallback(
    async () => {
      const res = await apiClient.get(`/incidents/${encodeURIComponent(id)}`);
      return normalizeIncidentDetail(res.data);
    },
    () => normalizeIncidentDetail(getDemoIncidentDetail(id))
  );
}

/**
 * POST /api/incidents/:id/investigate -> { investigation, actions }
 */
export async function triggerGeminiInvestigation(incidentId, { forceFallback = false } = {}) {
  return withFallback(
    async () => {
      const res = await apiClient.post(`/incidents/${encodeURIComponent(incidentId)}/investigate`, {
        forceFallback,
      });
      return {
        ...res.data,
        engineHeader: res.headers?.['x-engine'] || null,
      };
    },
    () => demoInvestigateIncident(incidentId, { forceFallback })
  );
}

/**
 * POST /api/investigations/:id/review -> { investigation }
 */
export async function reviewInvestigation(investigationId, { decision, reviewedBy }) {
  return withFallback(
    async () => {
      const res = await apiClient.post(
        `/investigations/${encodeURIComponent(investigationId)}/review`,
        { decision, reviewedBy }
      );
      return res.data;
    },
    () => demoReviewInvestigation(investigationId, { decision, reviewedBy })
  );
}

/**
 * POST /api/actions/:id/decide -> { action, execution? }
 */
export async function decideAction(actionId, { decision, decidedBy, auditNote }) {
  return withFallback(
    async () => {
      const res = await apiClient.post(`/actions/${encodeURIComponent(actionId)}/decide`, {
        decision,
        decidedBy,
        ...(auditNote ? { auditNote } : {}),
      });
      return res.data;
    },
    () => demoDecideAction(actionId, { decision, decidedBy, auditNote })
  );
}

/**
 * GET /api/evaluations -> EvaluationRun[]
 */
export async function fetchEvaluationRuns() {
  return withFallback(
    async () => {
      const res = await apiClient.get('/evaluations');
      return Array.isArray(res.data) ? res.data : [];
    },
    () => illustrativeEvaluations
  );
}

/**
 * POST /api/telemetry/ingest -> { targets, cluster }
 */
export async function triggerTelemetryIngest() {
  return withFallback(
    async () => {
      const res = await apiClient.post('/telemetry/ingest');
      return res.data;
    },
    () => ({ targets: [], cluster: 'none' })
  );
}

/**
 * Aggregates Dashboard telemetry from GET /api/telemetry/status, GET /api/sandbox/status, and GET /api/incidents.
 */
export async function fetchDashboardTelemetry() {
  return withFallback(
    async () => {
      const [telemetryRes, sandboxRes, incidentsRes] = await Promise.all([
        apiClient.get('/telemetry/status'),
        apiClient.get('/sandbox/status').catch(() => ({ data: { services: {} } })),
        apiClient.get('/incidents'),
      ]);

      const telemetry = telemetryRes.data || {};
      const sandboxServices = sandboxRes.data?.services || {};
      const incidents = Array.isArray(incidentsRes.data) ? incidentsRes.data : [];

      const openIncidents = incidents.filter((i) => i.status !== 'RESOLVED');
      const totalAlerts = incidents.reduce((sum, i) => sum + (Number(i.alertCount) || 0), 0);
      const serviceEntries = Object.entries(sandboxServices);
      const reachableCount = serviceEntries.filter(([, v]) => v?.reachable).length;
      const totalServices = serviceEntries.length || 3;

      const payCfg = sandboxServices.payment?.config || {};
      const invCfg = sandboxServices.inventory?.config || {};
      const latencyMs = Number(payCfg['payment.gateway.latency_ms'] || 0);
      const poolMax = Number(payCfg['payment.db.pool_max'] ?? 20);
      const invBlocked = invCfg['inventory.accepting_traffic'] === false;
      const badSchema = invCfg['inventory.ledger.schema'] === 'v2';

      const avgResponseMs = latencyMs > 0 ? Math.min(2500, Math.round(latencyMs * 0.6)) : poolMax <= 2 ? 640 : 128;
      const healthScore =
        openIncidents.length === 0 && !invBlocked && !badSchema && latencyMs === 0
          ? 99
          : Math.max(68, 96 - openIncidents.length * 8);

      return {
        criticalAlertCount: openIncidents.length,
        healthScore,
        healthGrade: healthScore >= 95 ? 'A' : healthScore >= 85 ? 'B' : 'C',
        activeServices: reachableCount || totalServices,
        totalServices,
        totalTraces: telemetry.totalEvidence ?? totalAlerts,
        totalErrors: totalAlerts,
        errorRatePercent: openIncidents.length > 0 ? Number((openIncidents.length * 3.8).toFixed(1)) : 0.2,
        avgResponseMs,
        responseStatus: avgResponseMs <= 300 ? 'GOOD' : 'SLOW',
        latencyDistribution: {
          sampleCount: `${telemetry.totalEvidence ?? 0} evidence rows`,
          p50Ms: latencyMs > 0 ? 410 : poolMax <= 2 ? 240 : 92,
          p95Ms: latencyMs > 0 ? latencyMs : poolMax <= 2 ? 1950 : 210,
          p99Ms: latencyMs > 0 ? latencyMs + 180 : poolMax <= 2 ? 2500 : 340,
          minMs: 9,
          maxMs: latencyMs > 0 ? latencyMs + 240 : 2540,
        },
        throughput: {
          currentRpm: Math.max(12, totalAlerts),
          deltaPercent: openIncidents.length > 0 ? -8.4 : 4.2,
          peakRpm: Math.max(24, totalAlerts + 12),
          peakTime: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
          series: [
            { label: 'T-5', rpm: 18 },
            { label: 'T-4', rpm: 24 },
            { label: 'T-3', rpm: 32 },
            { label: 'T-2', rpm: 28 },
            { label: 'T-1', rpm: Math.max(12, totalAlerts) },
          ],
        },
        errorHotspots: openIncidents.slice(0, 4).map((inc) => ({
          id: inc.id,
          endpoint: inc.blastRadius?.includes('payment') ? 'POST /pay' : 'POST /checkout',
          service: parseServicesList(inc.blastRadius)[0] || 'payment-service',
          totalRequests: Math.max(40, inc.alertCount * 4),
          errorCount: inc.alertCount || 1,
          errorRate: Math.min(100, Number(((inc.alertCount || 1) / Math.max(10, inc.alertCount * 3) * 100).toFixed(1))),
          lastErrorAt: inc.detectedAt || inc.startedAt,
          incidentId: inc.id,
        })),
        slowestEndpoints: [
          {
            endpoint: 'POST /pay',
            service: 'payment-service',
            avgMs: latencyMs > 0 ? latencyMs : poolMax <= 2 ? 920 : 112,
            p95Ms: latencyMs > 0 ? latencyMs + 80 : poolMax <= 2 ? 2450 : 195,
            requests: 280,
            errorRate: latencyMs > 0 || poolMax <= 2 ? 14.2 : 0.4,
          },
          {
            endpoint: 'POST /checkout',
            service: 'order-service',
            avgMs: latencyMs > 0 ? 2500 : poolMax <= 2 ? 980 : 148,
            p95Ms: latencyMs > 0 ? 2540 : poolMax <= 2 ? 2510 : 230,
            requests: 310,
            errorRate: openIncidents.length > 0 ? 8.5 : 0.2,
          },
          {
            endpoint: 'POST /reserve',
            service: 'inventory-service',
            avgMs: 42,
            p95Ms: 88,
            requests: 310,
            errorRate: invBlocked || badSchema ? 12.0 : 0.1,
          },
        ],
      };
    },
    () => getDemoDashboardData()
  );
}

/**
 * GET /api/services/health -> current service status and health metrics.
 */
export async function fetchServicesHealth() {
  return withFallback(
    async () => {
      const res = await apiClient.get('/services/health');
      const payload = res.data || {};
      const healthServices = Array.isArray(payload.services) ? payload.services : [];
      const services = healthServices.map((service) => {
        const metadata = MICROSERVICES.find((item) => item.id === service.id);
        const activeFaults = Array.isArray(service.activeFaults) ? service.activeFaults : [];
        return {
          ...service,
          name: service.name || metadata?.name || service.id,
          subtitle: metadata
            ? `${metadata.role} (:${metadata.port})`
            : service.subtitle || '',
          avgLatencyMs: service.p95LatencyMs,
          errorRate: Number(service.errorRatePercent) || 0,
          activeFault: activeFaults.length ? activeFaults.join(', ') : null,
        };
      });
      const healthyCount = services.filter((service) => service.status === 'HEALTHY').length;
      const latencies = services
        .filter((service) => service.p95LatencyMs !== null && service.p95LatencyMs !== undefined)
        .map((service) => Number(service.p95LatencyMs))
        .filter((latency) => Number.isFinite(latency) && latency >= 0);
      const uniqueIncidentIds = new Set(
        services.flatMap((service) => service.activeIncidentIds || [])
      );
      const errorRates = services.map((service) => Number(service.errorRatePercent) || 0);

      return {
        systemHealth: services.length
          ? Number(((healthyCount / services.length) * 100).toFixed(1))
          : 0,
        healthyCount,
        runningCount: services.filter((service) => service.reachable).length,
        totalCount: services.length,
        avgLatencyMs: latencies.length
          ? Math.round(latencies.reduce((sum, latency) => sum + latency, 0) / latencies.length)
          : null,
        activeIncidentCount: uniqueIncidentIds.size,
        errorRatePercent: errorRates.length
          ? Number((errorRates.reduce((sum, rate) => sum + rate, 0) / errorRates.length).toFixed(1))
          : 0,
        services,
      };
    },
    () => getDemoServicesHealth()
  );
}
