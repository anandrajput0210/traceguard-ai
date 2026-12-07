import { getTelemetrySummary, runIngestCycle } from '../services/telemetry.service.js';

/**
 * Creates Express handlers for telemetry ingestion status and manual poll/cluster triggers.
 */
export function createTelemetryController(prisma) {
  return {
    async getStatus(_request, response) {
      const summary = await getTelemetrySummary(prisma);
      return response.json(summary);
    },

    async triggerIngest(_request, response) {
      const result = await runIngestCycle(prisma);
      return response.json(result);
    },
  };
}
