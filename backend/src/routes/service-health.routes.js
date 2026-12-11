import { Router } from 'express';
import { createServiceHealthController } from '../controllers/service-health.controller.js';

export function createServiceHealthRoutes(prisma) {
  const router = Router();
  const controller = createServiceHealthController(prisma);
  router.get('/health', controller.getStatus);
  return router;
}
