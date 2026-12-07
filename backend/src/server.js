import { createApp } from './app.js';
import { getPrismaClient } from './config/database.js';
import { env } from './config/env.js';
import { startIngestion } from './services/telemetry.service.js';

if (process.env.NODE_ENV !== 'test') {
  const prisma = getPrismaClient();
  const app = createApp(prisma);

  app.listen(env.port, () => {
    console.log(`Server listening on port ${env.port}`);
  });

  if (process.argv.includes('--ingest') || env.ingestSandbox) {
    startIngestion(prisma);
  }
}
