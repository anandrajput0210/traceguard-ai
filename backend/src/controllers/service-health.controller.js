import { getServiceHealth as fetchServiceHealth } from '../services/health.service.js';

export function createServiceHealthController(prisma) {
  return {
    async getStatus(_request, response) {
      const status = await fetchServiceHealth(prisma);
      return response.json(status);
    },
  };
}
