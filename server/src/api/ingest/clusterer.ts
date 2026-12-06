import type { PrismaClient } from '@prisma/client';
import { planClustering, nextIncidentId, DEFAULT_CLUSTER_OPTIONS } from './ingestLogic';
import type { EvidenceRow } from './ingestLogic';

/** One clustering pass (Blueprint 4.2). Safe to call repeatedly; returns what it did. */
export async function runClusterTick(prisma: PrismaClient, now: Date = new Date()): Promise<string> {
  const o = DEFAULT_CLUSTER_OPTIONS;
  const rows = await prisma.evidenceItem.findMany({
    where: { incidentId: null, timestamp: { gte: new Date(now.getTime() - o.changeLookbackMs) } },
    orderBy: { timestamp: 'asc' },
  });
  if (rows.length === 0) return 'none';
  const unassigned: EvidenceRow[] = rows.map((r) => ({
    id: r.id,
    type: r.type,
    service: r.service,
    timestamp: r.timestamp,
    payload: (r.payload ?? {}) as Record<string, unknown>,
  }));

  // active incident = one that received evidence in the last 5 minutes
  const latest = await prisma.evidenceItem.findFirst({
    where: { incidentId: { not: null }, timestamp: { gte: new Date(now.getTime() - o.windowMs) } },
    orderBy: { timestamp: 'desc' },
    select: { incidentId: true, timestamp: true },
  });
  const incident = latest?.incidentId ? await prisma.incident.findUnique({ where: { id: latest.incidentId } }) : null;
  const active = incident && latest ? { id: incident.id, startedAt: incident.startedAt, lastEvidenceAt: latest.timestamp } : null;

  const plan = planClustering(unassigned, active, now, o);

  if (plan.action === 'create') {
    const id = nextIncidentId((await prisma.incident.findMany({ select: { id: true } })).map((i) => i.id));
    await prisma.$transaction([
      prisma.incident.create({ data: { id, status: 'OPEN', ...plan.draft } }),
      prisma.evidenceItem.updateMany({ where: { id: { in: plan.evidenceIds }, incidentId: null }, data: { incidentId: id } }),
    ]);
    console.log(`[cluster] created ${id} "${plan.draft.title}" (${plan.draft.severity}, ${plan.evidenceIds.length} evidence, started ${plan.draft.startedAt.toISOString()})`);
    return id;
  }

  if (plan.action === 'attach' && incident) {
    const merged = [...new Set([...(incident.blastRadius ?? '').split(', ').filter(Boolean), ...plan.services])].sort();
    await prisma.$transaction([
      prisma.evidenceItem.updateMany({ where: { id: { in: plan.evidenceIds }, incidentId: null }, data: { incidentId: incident.id } }),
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

export function startClusterer(prisma: PrismaClient, intervalMs = 10_000): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runClusterTick(prisma);
    } catch (err) {
      console.error('[cluster] tick failed', err);
    } finally {
      busy = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
