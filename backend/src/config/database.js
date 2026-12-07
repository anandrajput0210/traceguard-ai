import { PrismaClient } from '@prisma/client';
import './env.js';

let defaultClient;

/**
 * Returns a new PrismaClient instance, optionally configured with a specific datasource URL.
 */
export function createPrismaClient(datasourceUrl) {
  return datasourceUrl ? new PrismaClient({ datasourceUrl }) : new PrismaClient();
}

/**
 * Returns the shared default PrismaClient instance.
 */
export function getPrismaClient() {
  if (!defaultClient) {
    defaultClient = createPrismaClient();
  }
  return defaultClient;
}
