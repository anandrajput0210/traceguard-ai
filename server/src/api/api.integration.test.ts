import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { loadEnvFile } from 'node:process';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../index';

const root = process.cwd();
if (!process.env.DATABASE_URL && existsSync(join(root, '.env'))) loadEnvFile(join(root, '.env'));

const configuredUrl = process.env.DATABASE_URL;
const testSchema = `traceguard_api_test_${process.pid}_${Date.now()}`;
const fixture = JSON.parse(
  readFileSync(join(root, 'client', 'src', 'mock', 'inc-001.json'), 'utf8'),
) as {
  incident: Record<string, unknown>;
  evidence: Array<Record<string, unknown>>;
  investigation: { status: string; citations: Array<Record<string, unknown>> } & Record<
    string,
    unknown
  >;
  actions: Array<Record<string, unknown>>;
};

let admin: PrismaClient | undefined;
let apiPrisma: PrismaClient | undefined;
let httpServer: Server | undefined;
let testDatabaseUrl: string | undefined;
let databaseReachable = false;
let schemaCreated = false;

function localTestDatabaseUrl(value: string): string | null {
  const url = new URL(value);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname) || url.port !== '5433') {
    return null;
  }

  url.searchParams.set('schema', testSchema);
  url.searchParams.set('connect_timeout', '3');
  return url.toString();
}

function runPrisma(args: string[], databaseUrl: string): void {
  execFileSync(
    process.execPath,
    [join(root, 'node_modules', 'prisma', 'build', 'index.js'), ...args],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    },
  );
}

async function resetSeededTestSchema(): Promise<PrismaClient> {
  if (!admin || !testDatabaseUrl) throw new Error('Test database is not initialized');
  if (apiPrisma) {
    await apiPrisma.$disconnect();
    apiPrisma = undefined;
  }

  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${testSchema}"`);
  schemaCreated = true;
  runPrisma(['migrate', 'deploy'], testDatabaseUrl);
  runPrisma(['db', 'seed', '--', '--with-investigation'], testDatabaseUrl);

  const client = new PrismaClient({ datasourceUrl: testDatabaseUrl });
  await client.$connect();
  apiPrisma = client;
  return client;
}

beforeAll(async () => {
  if (!configuredUrl) return;
  testDatabaseUrl = localTestDatabaseUrl(configuredUrl) ?? undefined;
  if (!testDatabaseUrl) return;

  const adminUrl = new URL(configuredUrl);
  adminUrl.searchParams.set('schema', 'public');
  adminUrl.searchParams.set('connect_timeout', '3');
  admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
  try {
    await admin.$connect();
    databaseReachable = true;
  } catch {
    await admin.$disconnect();
  }
});

afterAll(async () => {
  if (httpServer?.listening) {
    httpServer.close();
    await once(httpServer, 'close');
  }
  await apiPrisma?.$disconnect();
  apiPrisma = undefined;

  if (admin && databaseReachable && schemaCreated) {
    let resetClient: PrismaClient | undefined;
    try {
      resetClient = await resetSeededTestSchema();
      const resetAction = await resetClient.action.findUnique({ where: { id: 1 } });
      expect(resetAction?.approvalStatus).toBe('PENDING');
    } finally {
      await resetClient?.$disconnect();
      apiPrisma = undefined;
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
      schemaCreated = false;
    }
  }
  await admin?.$disconnect();
});

describe('REST API integration against seeded INC-001', () => {
  it('serves the fixture and enforces the append-only action decision', async ({ skip }) => {
    if (!databaseReachable || !admin || !testDatabaseUrl) {
      skip('Local Postgres on host port 5433 is not reachable');
    }

    const testClient = await resetSeededTestSchema();
    const app = createApp(testClient);
    httpServer = app.listen(0);
    await once(httpServer, 'listening');
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const incidentsResponse = await fetch(`${baseUrl}/api/incidents`);
    expect(incidentsResponse.status).toBe(200);
    const incidents = await incidentsResponse.json();
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({
      ...fixture.incident,
      investigationStatus: fixture.investigation.status,
    });

    const detailResponse = await fetch(`${baseUrl}/api/incidents/INC-001`);
    expect(detailResponse.status).toBe(200);
    const detail = await detailResponse.json();
    expect(detail).toEqual(fixture);
    expect(detail.evidence.map((item: { id: string }) => item.id)).toEqual([
      'CHANGE-007',
      'LOG-104',
      'METRIC-022',
      'CHANGE-008',
    ]);
    expect(
      detail.investigation.citations.find(
        (citation: { evidenceId: string }) => citation.evidenceId === 'CHANGE-008',
      ),
    ).toMatchObject({
      verified: false,
      failedRules: ['CAUSAL_ORDER', 'NOT_RELEVANT'],
    });

    const decideBody = { decision: 'BLOCK', decidedBy: 'api-integration-test' };
    const firstDecision = await fetch(`${baseUrl}/api/actions/ACT-001/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(decideBody),
    });
    expect(firstDecision.status).toBe(200);
    expect(await firstDecision.json()).toMatchObject({
      action: { id: 'ACT-001', approvalStatus: 'BLOCKED' },
    });

    const secondDecision = await fetch(`${baseUrl}/api/actions/ACT-001/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(decideBody),
    });
    expect(secondDecision.status).toBe(409);
    expect(await secondDecision.json()).toEqual({
      error: {
        code: 'ALREADY_DECIDED',
        message: 'Action is immutable once APPROVED or BLOCKED',
      },
    });
  });
});
