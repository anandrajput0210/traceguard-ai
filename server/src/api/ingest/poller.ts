import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { newNormalizeState, normalizeSnapshot } from './ingestLogic';
import type { SandboxSnapshot } from './ingestLogic';

export interface SandboxTarget {
  name: string;
  url: string;
}

export const defaultTargets = (): SandboxTarget[] => [
  { name: 'order-service', url: process.env.ORDER_URL || 'http://localhost:4001' },
  { name: 'payment-service', url: process.env.PAYMENT_URL || 'http://localhost:4002' },
  { name: 'inventory-service', url: process.env.INVENTORY_URL || 'http://localhost:4003' },
];

/** Resume point = highest sourceSeq already stored for this service (fixtures have none), so a restart never duplicates. */
async function resumeCursor(prisma: PrismaClient, service: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ cursor: number | null }>>(
    Prisma.sql`SELECT MAX((payload->>'sourceSeq')::int) AS cursor FROM evidence_items WHERE service = ${service} AND payload ? 'sourceSeq'`,
  );
  return rows[0]?.cursor ?? 0;
}

export function startPoller(prisma: PrismaClient, targets: SandboxTarget[], intervalMs = 3000): () => void {
  const state = newNormalizeState();
  const cursors = new Map<string, number>();
  const down = new Set<string>();
  let busy = false;

  async function pollOne(target: SandboxTarget): Promise<void> {
    if (!cursors.has(target.name)) cursors.set(target.name, await resumeCursor(prisma, target.name));
    const since = cursors.get(target.name) ?? 0;

    let snap: SandboxSnapshot;
    try {
      const res = await fetch(`${target.url}/telemetry?since=${since}`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      snap = (await res.json()) as SandboxSnapshot;
    } catch (err) {
      if (!down.has(target.name)) console.warn(`[ingest] ${target.name} unreachable (${(err as Error).message}); will keep retrying`);
      down.add(target.name);
      return;
    }
    if (down.delete(target.name)) console.log(`[ingest] ${target.name} is back`);

    // The sandbox service restarted: its sequence numbers start over.
    if (snap.cursor < since) {
      cursors.set(target.name, 0);
      return;
    }

    const drafts = normalizeSnapshot({ ...snap, service: target.name }, state);
    if (drafts.length > 0) {
      await prisma.evidenceItem.createMany({
        data: drafts.map((d) => ({
          // id is left empty on purpose: the database trigger mints LOG-1000+, METRIC-1000+, CHANGE-1000+
          type: d.type,
          service: d.service,
          traceId: d.traceId,
          timestamp: d.timestamp,
          summary: d.summary,
          payload: d.payload as Prisma.InputJsonValue,
        })),
      });
      console.log(`[ingest] ${target.name}: +${drafts.length} evidence (${drafts.map((d) => d.type[0]).join('')})`);
    }
    cursors.set(target.name, snap.cursor);
  }

  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      for (const t of targets) await pollOne(t);
    } catch (err) {
      console.error('[ingest] poll failed', err);
    } finally {
      busy = false;
    }
  }, intervalMs);

  return () => clearInterval(timer);
}
