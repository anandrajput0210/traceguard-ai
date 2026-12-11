import { listEvidence as fetchEvidence } from '../services/evidence.service.js';
import { parseTraceIdQuery } from '../middleware/validate.js';

/**
 * Creates handlers for evidence search and trace correlation.
 */
export function createEvidenceController(prisma) {
  return {
    async listEvidence(request, response) {
      const traceId = parseTraceIdQuery(request, response);
      if (traceId === undefined) return response;
      const evidence = await fetchEvidence(prisma, { traceId });
      return response.json(evidence);
    },
  };
}
