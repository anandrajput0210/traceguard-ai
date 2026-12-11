import { createApp } from './app.js';
import { getPrismaClient } from './config/database.js';
import { env } from './config/env.js';
import { engineModeFromArgs, resolveEngine } from './engine.js';
import { dryRunApprovedAction } from './services/executor.service.js';
import { startIngestion } from './services/telemetry.service.js';

if (process.env.NODE_ENV !== 'test') {
  const prisma = getPrismaClient();
  // --engine=heuristic | auto (ai/investigator.js if present, else rule-based) | omitted (replay stored investigation)
  const engine = await resolveEngine(prisma, engineModeFromArgs());
  const app = createApp(prisma, engine, {
    dryRun: dryRunApprovedAction,
  });

  app.listen(env.port, () => {
    console.log(`Server listening on port ${env.port}`);
  });

  if (process.argv.includes('--ingest') || env.ingestSandbox) {
    startIngestion(prisma);
  }
}
