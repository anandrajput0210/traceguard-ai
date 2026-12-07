import { Router } from 'express';
import { createInvestigationController } from '../controllers/investigation.controller.js';
import { validateDisplayIdParam, validateIncidentIdParam } from '../middleware/validate.js';

/**
 * Investigation and evaluation routes mounted under `/api`.
 */
export function createInvestigationRoutes(prisma, investigationEngine) {
  const router = Router();
  const controller = createInvestigationController(prisma, investigationEngine);

  router.post('/incidents/:id/investigate', validateIncidentIdParam, controller.investigateIncident);
  router.post(
    '/investigations/:id/review',
    validateDisplayIdParam('INV', 'investigation'),
    controller.reviewInvestigation,
  );
  router.get('/evaluations', controller.listEvaluations);

  return router;
}
