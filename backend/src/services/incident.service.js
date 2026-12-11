import { nextIncidentId } from '../utils/id.js';
import {
  affectedServices,
  isAlert,
  isErrorLog,
  isSymptomBreach,
  serializeAction,
  serializeInvestigation,
} from './alert.service.js';

export const DEFAULT_CLUSTER_OPTIONS = {
  windowMs: 5 * 60_000, // rolling window for LOG / METRIC (5 min)
  changeLookbackMs: 60 * 60_000, // CHANGE events can be older (60 min)
  burstWindowMs: 60_000, // ERROR burst window (60 s)
  burstThreshold: 5, // ERROR logs needed in the burst window
};

const weight = (e) => (isErrorLog(e) ? Math.max(1, Number(e.payload?.occurrences) || 1) : 1);
const sumWeights = (rows) => rows.reduce((n, e) => n + weight(e), 0);

/**
 * Pure clustering decision for unassigned evidence rows.
 *  - An incident with evidence in the last 5 minutes is active: new evidence attaches to it.
 *  - Otherwise, a burst of ERROR logs (5+ lines in 60s) creates a new incident.
 */
export function planClustering(unassigned, active, now, options = DEFAULT_CLUSTER_OPTIONS) {
  const t = now.getTime();
  const candidates = unassigned.filter((e) =>
    e.type === 'CHANGE'
      ? e.timestamp.getTime() >= t - options.changeLookbackMs
      : e.timestamp.getTime() >= t - options.windowMs,
  );
  if (candidates.length === 0) return { action: 'none' };

  if (active && t - active.lastEvidenceAt.getTime() <= options.windowMs) {
    const joining = candidates.filter((e) =>
      e.type === 'CHANGE' ? true : e.timestamp.getTime() >= active.startedAt.getTime() - options.windowMs,
    );
    if (joining.length === 0) return { action: 'none' };
    return {
      action: 'attach',
      incidentId: active.id,
      evidenceIds: joining.map((e) => e.id),
      services: affectedServices(joining),
      newAlerts: joining.filter(isAlert).length,
    };
  }

  const errors = candidates.filter(isErrorLog);
  const recentErrors = errors.filter((e) => e.timestamp.getTime() >= t - options.burstWindowMs);
  if (sumWeights(recentErrors) < options.burstThreshold) return { action: 'none' };

  const symptoms = [...errors, ...candidates.filter(isSymptomBreach)];
  const startedAt = new Date(Math.min(...symptoms.map((e) => e.timestamp.getTime())));
  const cluster = candidates.filter((e) =>
    e.type === 'CHANGE'
      ? e.timestamp.getTime() >= startedAt.getTime() - options.changeLookbackMs
      : e.timestamp.getTime() >= startedAt.getTime() - options.windowMs,
  );
  const services = affectedServices(cluster);
  const failedCheckoutPeak = Math.max(
    0,
    ...cluster
      .filter((e) => e.type === 'METRIC' && e.payload?.metric === 'failed_checkout_rate')
      .map((e) => Number(e.payload?.value) || 0),
  );

  return {
    action: 'create',
    draft: {
      title:
        services.length === 1
          ? `Elevated errors in ${services[0]}`
          : `Elevated errors across ${services.join(', ')}`,
      severity: services.length >= 2 || failedCheckoutPeak >= 20 ? 'P1' : 'P2',
      blastRadius: services.join(', '),
      alertCount: cluster.filter(isAlert).length, // distinct alert rows; raw line counts are in payload.occurrences
      startedAt,
      detectedAt: now,
    },
    evidenceIds: cluster.map((e) => e.id),
  };
}

export const RECOVERY_QUIET_MS = 45_000;

/**
 * Pure: an incident is recovered when an action was approved and no error has been seen for a while since.
 */
export function shouldResolve({ decidedAt, lastErrorAt, now, quietMs = RECOVERY_QUIET_MS }) {
  if (!decidedAt) return false;
  const t = now.getTime();
  return t - decidedAt.getTime() >= quietMs && t - (lastErrorAt?.getTime() ?? 0) >= quietMs;
}

/**
 * Marks incidents RESOLVED once their approved action has been applied and the errors have stopped.
 */
export async function resolveRecovered(prisma, now = new Date()) {
  const candidates = await prisma.incident.findMany({
    where: { status: { in: ['OPEN', 'INVESTIGATING'] }, actions: { some: { approvalStatus: 'APPROVED' } } },
    include: { actions: { where: { approvalStatus: 'APPROVED' }, orderBy: { decidedAt: 'desc' }, take: 1 } },
  });
  const resolved = [];
  for (const incident of candidates) {
    const logs = await prisma.evidenceItem.findMany({
      where: { incidentId: incident.id, type: 'LOG' },
      select: { timestamp: true, payload: true },
    });
    let lastErrorAt = null;
    for (const row of logs) {
      if (row.payload?.level !== 'ERROR') continue;
      const seen = new Date(row.payload?.lastSeenAt ?? row.timestamp);
      if (!lastErrorAt || seen > lastErrorAt) lastErrorAt = seen;
    }
    if (shouldResolve({ decidedAt: incident.actions[0]?.decidedAt, lastErrorAt, now })) {
      await prisma.incident.update({ where: { id: incident.id }, data: { status: 'RESOLVED' } });
      console.log(`[cluster] ${incident.id} resolved: action approved and no errors for ${RECOVERY_QUIET_MS / 1000}s`);
      resolved.push(incident.id);
    }
  }
  return resolved;
}

/**
 * Executes one clustering pass against unassigned evidence in PostgreSQL.
 */
export async function runClusterTick(prisma, now = new Date()) {
  const o = DEFAULT_CLUSTER_OPTIONS;
  await resolveRecovered(prisma, now);
  const rows = await prisma.evidenceItem.findMany({
    where: { incidentId: null, timestamp: { gte: new Date(now.getTime() - o.changeLookbackMs) } },
    orderBy: { timestamp: 'asc' },
  });
  if (rows.length === 0) return 'none';

  const unassigned = rows.map((r) => ({
    id: r.id,
    type: r.type,
    service: r.service,
    timestamp: r.timestamp,
    payload: r.payload ?? {},
  }));

  const latest = await prisma.evidenceItem.findFirst({
    where: { incidentId: { not: null }, timestamp: { gte: new Date(now.getTime() - o.windowMs) } },
    orderBy: { timestamp: 'desc' },
    select: { incidentId: true, timestamp: true },
  });
  const incident = latest?.incidentId
    ? await prisma.incident.findUnique({ where: { id: latest.incidentId } })
    : null;
  // a RESOLVED incident is closed: new errors after recovery start a fresh incident
  const active =
    incident && incident.status !== 'RESOLVED' && latest
      ? { id: incident.id, startedAt: incident.startedAt, lastEvidenceAt: latest.timestamp }
      : null;

  const plan = planClustering(unassigned, active, now, o);

  if (plan.action === 'create') {
    const id = nextIncidentId(
      (await prisma.incident.findMany({ select: { id: true } })).map((i) => i.id),
    );
    await prisma.$transaction([
      prisma.incident.create({ data: { id, status: 'OPEN', ...plan.draft } }),
      prisma.evidenceItem.updateMany({
        where: { id: { in: plan.evidenceIds }, incidentId: null },
        data: { incidentId: id },
      }),
    ]);
    console.log(
      `[cluster] created ${id} "${plan.draft.title}" (${plan.draft.severity}, ${plan.evidenceIds.length} evidence, started ${plan.draft.startedAt.toISOString()})`,
    );
    return id;
  }

  if (plan.action === 'attach' && incident) {
    const merged = [
      ...new Set([...(incident.blastRadius ?? '').split(', ').filter(Boolean), ...plan.services]),
    ].sort();
    await prisma.$transaction([
      prisma.evidenceItem.updateMany({
        where: { id: { in: plan.evidenceIds }, incidentId: null },
        data: { incidentId: incident.id },
      }),
      prisma.incident.update({
        where: { id: incident.id },
        data: { alertCount: { increment: plan.newAlerts }, blastRadius: merged.join(', ') },
      }),
    ]);
    console.log(`[cluster] ${incident.id}: +${plan.evidenceIds.length} evidence, +${plan.newAlerts} alerts`);
    return incident.id;
  }

  return 'none';
}

/**
 * Lists all incidents ordered newest first with their latest investigation status.
 */
export async function listIncidents(prisma, { traceId } = {}) {
  const incidents = await prisma.incident.findMany({
    where: traceId
      ? {
          evidence: {
            some: {
              OR: [
                { traceId },
                { payload: { path: ['traceIds'], array_contains: [traceId] } },
              ],
            },
          },
        }
      : undefined,
    orderBy: { startedAt: 'desc' },
    include: {
      investigations: {
        orderBy: { id: 'desc' },
        take: 1,
        select: { status: true },
      },
    },
  });

  return incidents.map(({ investigations, ...incident }) => ({
    ...incident,
    investigationStatus: investigations[0]?.status ?? null,
  }));
}

/**
 * Fetches full detail (incident, evidence, latest investigation + citations, actions) for an incident.
 */
export async function getIncidentDetail(prisma, incidentId) {
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    include: {
      evidence: { orderBy: [{ timestamp: 'asc' }, { id: 'asc' }] },
      investigations: {
        orderBy: { id: 'desc' },
        take: 1,
        include: { citations: { orderBy: { id: 'asc' } } },
      },
      actions: { orderBy: { createdAt: 'asc' } },
    },
  });

  if (!incident) return null;

  const { evidence, investigations, actions, ...incidentFields } = incident;
  const latestInvestigation = investigations[0] ?? null;

  return {
    incident: incidentFields,
    evidence,
    investigation: latestInvestigation ? serializeInvestigation(latestInvestigation) : null,
    actions: actions.map(serializeAction),
  };
}
