import cors from 'cors';
import express from 'express';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { PrismaClient } from '@prisma/client';
import { startIngestion } from './api/ingest/start';
import { createApiRouter, errorHandler, notFoundHandler } from './api/router';
import type { InvestigationEngine } from './api/router';

if (!process.env.DATABASE_URL && existsSync('.env')) loadEnvFile();

// Dharmendra: pass your engine as the second argument (see InvestigationEngine in api/router.ts).
export function createApp(prisma: PrismaClient = new PrismaClient(), engine?: InvestigationEngine) {
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });
  app.use('/api', createApiRouter(prisma, engine));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT) || 4000;
  const prisma = new PrismaClient();
  createApp(prisma).listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });
  // `npm run server:live` (or --ingest): poll the sandbox, store its telemetry as evidence, cluster it into incidents
  if (process.argv.includes('--ingest') || process.env.INGEST_SANDBOX === 'true') startIngestion(prisma);
}
