import { getIncidentDetail, listIncidents as fetchIncidents } from '../services/incident.service.js';
import { notFound } from '../utils/httpErrors.js';

/**
 * Creates Express handlers for incident listing and detail retrieval.
 */
export function createIncidentController(prisma) {
  return {
    async listIncidents(_request, response) {
      const incidents = await fetchIncidents(prisma);
      return response.json(incidents);
    },

    async getIncident(request, response) {
      const detail = await getIncidentDetail(prisma, request.params.id);
      if (!detail) {
        return notFound(response, `Incident ${request.params.id} not found`);
      }
      return response.json(detail);
    },
  };
}
