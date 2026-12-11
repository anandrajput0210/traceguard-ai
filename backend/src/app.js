import cors from 'cors';
import express from 'express';
import { getPrismaClient } from './config/database.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createApprovalRoutes } from './routes/approval.routes.js';
import { createEvidenceRoutes } from './routes/evidence.routes.js';
import { createServiceHealthRoutes } from './routes/service-health.routes.js';
import { createIncidentRoutes } from './routes/incident.routes.js';
import { createInvestigationRoutes } from './routes/investigation.routes.js';
import { createSandboxRoutes } from './routes/sandbox.routes.js';
import { createTelemetryRoutes } from './routes/telemetry.routes.js';

/**
 * Builds and configures the TraceGuard Express application.
 * `options.dryRun(action)` reports the preview for an approved action without applying it.
 * `investigationEngine` is injected by Member 3 (`backend/src/ai/`) once integrated.
 */
export function createApp(prisma = getPrismaClient(), investigationEngine, options = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  app.use('/api/incidents', createIncidentRoutes(prisma));
  app.use('/api/evidence', createEvidenceRoutes(prisma));
  app.use('/api/services', createServiceHealthRoutes(prisma));
  app.use('/api', createInvestigationRoutes(prisma, investigationEngine));
  app.use('/api/actions', createApprovalRoutes(prisma, { dryRun: options.dryRun }));
  app.use('/api/telemetry', createTelemetryRoutes(prisma));
  app.use('/api/sandbox', createSandboxRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
