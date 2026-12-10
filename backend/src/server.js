import { createApp } from './app.js';
import { getPrismaClient } from './config/database.js';
import { env } from './config/env.js';
import { createHeuristicEngine } from './ai/heuristicEngine.js';
import { executeApprovedAction } from './services/executor.service.js';
import { startIngestion } from './services/telemetry.service.js';

if (process.env.NODE_ENV !== 'test') {
  const prisma = getPrismaClient();
  // `--engine=heuristic` (or ENGINE=heuristic): rule-based investigations on live incidents until the Gemini engine is wired in
  const useHeuristic = process.argv.includes('--engine=heuristic') || process.env.ENGINE === 'heuristic';
  const app = createApp(prisma, useHeuristic ? createHeuristicEngine(prisma) : undefined, {
    executor: env.executeActions ? executeApprovedAction : undefined,
  });

  app.listen(env.port, () => {
    console.log(`Server listening on port ${env.port}`);
  });

  if (process.argv.includes('--ingest') || env.ingestSandbox) {
    startIngestion(prisma);
  }
}
