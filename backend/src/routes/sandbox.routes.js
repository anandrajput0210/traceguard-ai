import { Router } from 'express';
import { createSandboxController } from '../controllers/sandbox.controller.js';

/**
 * Fault-injection sandbox control routes mounted under `/api/sandbox`.
 */
export function createSandboxRoutes() {
  const router = Router();
  const controller = createSandboxController();

  router.get('/status', controller.getStatus);
  router.post('/fault', controller.triggerFault);
  router.post('/reset', controller.reset);

  return router;
}
