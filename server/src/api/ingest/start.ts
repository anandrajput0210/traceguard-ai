import type { PrismaClient } from '@prisma/client';
import { startClusterer } from './clusterer';
import { defaultTargets, startPoller } from './poller';

/** Start polling the sandbox and clustering its evidence into incidents. Returns a stop function. */
export function startIngestion(prisma: PrismaClient): () => void {
  const pollMs = Number(process.env.INGEST_POLL_MS) || 3000;
  const clusterMs = Number(process.env.CLUSTER_INTERVAL_MS) || 10_000;
  console.log(`[ingest] polling sandbox every ${pollMs} ms, clustering every ${clusterMs} ms`);
  const stopPoller = startPoller(prisma, defaultTargets(), pollMs);
  const stopClusterer = startClusterer(prisma, clusterMs);
  return () => {
    stopPoller();
    stopClusterer();
  };
}
