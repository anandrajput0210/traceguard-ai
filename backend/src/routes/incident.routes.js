import { Router } from 'express';
import { createIncidentController } from '../controllers/incident.controller.js';
import { validateIncidentIdParam } from '../middleware/validate.js';

/**
 * Incident REST routes mounted under `/api/incidents`.
 */
export function createIncidentRoutes(prisma) {
  const router = Router();
  const controller = createIncidentController(prisma);

  router.get('/', controller.listIncidents);
  router.get('/:id', validateIncidentIdParam, controller.getIncident);

  return router;
}
