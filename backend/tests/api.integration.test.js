import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendRoot = join(__dirname, '..');
const repoRoot = join(backendRoot, '..');

if (!process.env.DATABASE_URL) {
  for (const envPath of [join(backendRoot, '.env'), join(repoRoot, '.env')]) {
    if (existsSync(envPath)) {
      loadEnvFile(envPath);
      break;
    }
  }
}

const configuredUrl = process.env.DATABASE_URL;
const testSchema = `traceguard_api_test_${process.pid}_${Date.now()}`;
const fixture = JSON.parse(
  readFileSync(join(backendRoot, 'prisma', 'fixtures', 'inc-001.json'), 'utf8'),
);

let admin;
let apiPrisma;
let httpServer;
let testDatabaseUrl;
let databaseReachable = false;
let schemaCreated = false;

function localTestDatabaseUrl(value) {
  const url = new URL(value);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname) || url.port !== '5433') {
    return null;
  }

  url.searchParams.set('schema', testSchema);
  url.searchParams.set('connect_timeout', '3');
  return url.toString();
}

function findPrismaBin() {
  for (const base of [backendRoot, repoRoot]) {
    const candidate = join(base, 'node_modules', 'prisma', 'build', 'index.js');
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('Could not locate prisma CLI in node_modules');
}

function runPrisma(args, databaseUrl) {
  execFileSync(process.execPath, [findPrismaBin(), ...args], {
    cwd: backendRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}

function runSeed(databaseUrl) {
  execFileSync(
    process.execPath,
    [join(backendRoot, 'prisma', 'seed.js'), '--with-investigation'],
    {
      cwd: backendRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    },
  );
}

async function resetSeededTestSchema() {
  if (!admin || !testDatabaseUrl) throw new Error('Test database is not initialized');
  if (apiPrisma) {
    await apiPrisma.$disconnect();
    apiPrisma = undefined;
  }

  await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${testSchema}"`);
  schemaCreated = true;
  runPrisma(['migrate', 'deploy', '--schema', join(backendRoot, 'prisma', 'schema.prisma')], testDatabaseUrl);
  runSeed(testDatabaseUrl);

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
    let resetClient;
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
    expect(detail).toMatchObject(fixture);
    expect(detail.investigation.auditTrail).toEqual([]);
    expect(detail.actions[0].auditTrail).toEqual([]);
    expect(detail.evidence.map((item) => item.id)).toEqual([
      'CHANGE-007',
      'LOG-104',
      'METRIC-022',
      'CHANGE-008',
    ]);
    expect(
      detail.investigation.citations.find((citation) => citation.evidenceId === 'CHANGE-008'),
    ).toMatchObject({
      verified: false,
      failedRules: ['CAUSAL_ORDER', 'NOT_RELEVANT'],
    });

    const traceId = 'trace-7f3a91c2';
    const evidenceResponse = await fetch(
      `${baseUrl}/api/evidence?traceId=${encodeURIComponent(traceId)}`,
    );
    expect(evidenceResponse.status).toBe(200);
    const traceEvidence = await evidenceResponse.json();
    expect(traceEvidence).toHaveLength(1);
    expect(traceEvidence[0]).toMatchObject({
      id: 'LOG-104',
      traceId,
      incident: { id: 'INC-001' },
    });

    const traceIncidentsResponse = await fetch(
      `${baseUrl}/api/incidents?traceId=${encodeURIComponent(traceId)}`,
    );
    expect(traceIncidentsResponse.status).toBe(200);
    expect((await traceIncidentsResponse.json()).map((item) => item.id)).toEqual(['INC-001']);

    const decideBody = { decision: 'BLOCK', decidedBy: 'api-integration-test' };
    const firstDecision = await fetch(`${baseUrl}/api/actions/ACT-001/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(decideBody),
    });
    expect(firstDecision.status).toBe(200);
    const blockedDecision = await firstDecision.json();
    expect(blockedDecision).toMatchObject({
      action: { id: 'ACT-001', approvalStatus: 'BLOCKED' },
      auditTrail: [{
        actor: 'api-integration-test',
        previousStatus: 'PENDING',
        newStatus: 'BLOCKED',
        reason: 'Action blocked by operator',
      }],
    });
    expect(blockedDecision.action.auditTrail).toEqual(blockedDecision.auditTrail);

    const secondDecision = await fetch(`${baseUrl}/api/actions/ACT-001/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(decideBody),
    });
    expect(secondDecision.status).toBe(409);
    expect(await secondDecision.json()).toEqual({
      error: {
        code: 'ALREADY_DECIDED',
        message: 'Action is immutable once APPROVED_DRY_RUN or BLOCKED',
      },
    });
  });
});

describe('contract fixes (validation, empty evaluations, replay, review)', () => {
  it('behaves as docs/contracts.md says', async ({ skip }) => {
    if (!databaseReachable || !admin || !testDatabaseUrl) {
      skip('Local Postgres on host port 5433 is not reachable');
    }

    const testClient = await resetSeededTestSchema();
    const server = createApp(testClient).listen(0);
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port');
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const post = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });

      expect((await fetch(`${baseUrl}/api/incidents/banana`)).status).toBe(400);
      expect((await fetch(`${baseUrl}/api/incidents/INC-999`)).status).toBe(404);
      const unknownRoute = await fetch(`${baseUrl}/api/nope`);
      expect(unknownRoute.status).toBe(404);
      expect((await unknownRoute.json()).error.code).toBe('NOT_FOUND');

      const evaluations = await fetch(`${baseUrl}/api/evaluations`);
      expect(evaluations.status).toBe(200);
      expect(await evaluations.json()).toEqual([]);

      const detail = await (await fetch(`${baseUrl}/api/incidents/INC-001`)).json();
      const ids = detail.investigation.citations.map((c) => c.id);
      expect(ids).toEqual([...ids].sort((a, b) => a - b));

      const replay = await post('/api/incidents/INC-001/investigate', { forceFallback: true });
      expect(replay.status).toBe(200);
      expect(replay.headers.get('x-engine')).toBe('replay');
      expect((await replay.json()).investigation.id).toBe('INV-101');
      expect((await post('/api/incidents/INC-001/investigate', { forceFallback: 'yes' })).status).toBe(400);

      const review = await post('/api/investigations/INV-101/review', {
        decision: 'CONFIRM',
        reviewedBy: 'it',
        reason: 'Operator verified cited telemetry',
      });
      expect(review.status).toBe(200);
      const reviewResult = await review.json();
      expect(reviewResult.investigation.status).toBe('CONFIRMED');
      expect(reviewResult.auditTrail).toMatchObject([{
        actor: 'it',
        previousStatus: 'HYPOTHESIS',
        newStatus: 'CONFIRMED',
        reason: 'Operator verified cited telemetry',
      }]);
      expect(reviewResult.investigation.auditTrail).toEqual(reviewResult.auditTrail);
      const after = await (await fetch(`${baseUrl}/api/incidents/INC-001`)).json();
      expect(after.incident.status).toBe('INVESTIGATING');
      const again = await post('/api/investigations/INV-101/review', {
        decision: 'REJECT',
        reviewedBy: 'it',
      });
      expect(again.status).toBe(409);
    } finally {
      server.close();
      await once(server, 'close');
    }
  });
});
