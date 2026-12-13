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
 * GET /api/telemetry/metrics -> measured dashboard metrics (request stats reported by the services).
 * Falls back to labelled demo data only when the backend is unreachable.
 */
export async function fetchDashboardTelemetry() {
  return withFallback(
    async () => (await apiClient.get('/telemetry/metrics')).data,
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
