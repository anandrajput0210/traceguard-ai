import { Router } from 'express';
import { createTelemetryController } from '../controllers/telemetry.controller.js';

/**
 * Telemetry ingestion routes mounted under `/api/telemetry`.
 */
export function createTelemetryRoutes(prisma) {
  const router = Router();
  const controller = createTelemetryController(prisma);

  router.get('/status', controller.getStatus);
  router.get('/metrics', controller.getMetrics);
  router.post('/ingest', controller.triggerIngest);

  return router;
}
