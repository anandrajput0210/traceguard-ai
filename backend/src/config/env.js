import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const backendRoot = join(__dirname, '..', '..');
export const repoRoot = join(backendRoot, '..');

/**
 * Loads the nearest .env file (backend/.env first, then repo root .env) if DATABASE_URL is unset.
 */
export function loadBackendEnv() {
  if (process.env.DATABASE_URL) return;
  for (const envPath of [join(backendRoot, '.env'), join(repoRoot, '.env')]) {
    if (existsSync(envPath)) {
      loadEnvFile(envPath);
      return;
    }
  }
}

loadBackendEnv();

export const env = {
  port: Number(process.env.PORT) || 4000,
  databaseUrl: process.env.DATABASE_URL || '',
  // APPROVE runs the approved action against the sandbox microservices (set EXECUTE_APPROVED_ACTIONS=false to disable)
  executeActions: process.env.EXECUTE_APPROVED_ACTIONS !== 'false',
  ingestSandbox: process.env.INGEST_SANDBOX === 'true',
  ingestPollMs: Number(process.env.INGEST_POLL_MS) || 3000,
  clusterIntervalMs: Number(process.env.CLUSTER_INTERVAL_MS) || 10_000,
  serviceUrls: {
    order: process.env.ORDER_URL || 'http://localhost:4001',
    payment: process.env.PAYMENT_URL || 'http://localhost:4002',
    inventory: process.env.INVENTORY_URL || 'http://localhost:4003',
  },
};
