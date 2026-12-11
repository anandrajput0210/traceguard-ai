/**
 * Idempotent seed for the INC-001 fixture (ids below 1000).
 *
 *   npx prisma db seed                         # incident + 4 evidence items
 *   npx prisma db seed -- --with-investigation # also INV-101, its 4 citations, ACT-001
 *   --with-baseline      # also healthy pre-incident METRIC rows (METRIC-901..918, no incident) for time-window checks
 *   --with-eval-sample   # also 70 ILLUSTRATIVE benchmark rows, scenarioId "SAMPLE-S1".. (NOT measured results)
 *   --clear-eval-sample  # deletes the SAMPLE-* rows again
 * Leave the two sample flags OFF before `npm test` (the integration test expects an empty /api/evaluations).
 *
 * Reads the fixture from backend/prisma/fixtures/inc-001.json (or frontend/src/mock/inc-001.json
 * if present). Safe to re-run:
 *   - incident and evidence are upserted (restored to fixture values),
 *   - investigation, citations, and action are only created if missing. An action that a human
 * already decided is never touched (enforced by the DB audit trigger).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';
import { PrismaClient } from '@prisma/client';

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

const prisma = new PrismaClient();
const withInvestigation = process.argv.includes('--with-investigation');

const frontendMockPath = join(repoRoot, 'frontend', 'src', 'mock', 'inc-001.json');
const localFixturePath = join(__dirname, 'fixtures', 'inc-001.json');
const fixturePath = existsSync(frontendMockPath) ? frontendMockPath : localFixturePath;
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

/**
 * Parses a display id like "INV-101" or "ACT-001" into its numeric DB id.
 */
function numericId(displayId, prefix) {
  const m = new RegExp(`^${prefix}-(\\d+)$`).exec(displayId);
  if (!m) throw new Error(`Bad ${prefix} id in fixture: ${displayId}`);
  return Number(m[1]);
}

async function seedIncidentAndEvidence() {
  const i = fixture.incident;
  const incidentFields = {
    title: i.title,
    severity: i.severity,
    blastRadius: i.blastRadius,
    alertCount: i.alertCount,
    startedAt: new Date(i.startedAt),
    detectedAt: new Date(i.detectedAt),
  };

  await prisma.incident.upsert({
    where: { id: i.id },
    create: { id: i.id, status: 'OPEN', createdAt: new Date(i.createdAt), ...incidentFields },
    update: incidentFields,
  });

  for (const e of fixture.evidence) {
    const fields = {
      incidentId: e.incidentId,
      type: e.type,
      service: e.service,
      traceId: e.traceId,
      timestamp: new Date(e.timestamp),
      summary: e.summary,
      payload: e.payload,
      redacted: e.redacted,
    };
    // Explicit ids below 1000 are preserved by the mint_evidence_id() DB trigger.
    await prisma.evidenceItem.upsert({
      where: { id: e.id },
      create: { id: e.id, ...fields },
      update: fields,
    });
  }
  console.log(`incident ${i.id}: ${fixture.evidence.length} evidence items upserted`);
}

async function seedInvestigationAndAction() {
  const inv = fixture.investigation;
  const invId = numericId(inv.id, 'INV');

  if (!(await prisma.investigation.findUnique({ where: { id: invId } }))) {
    await prisma.investigation.create({
      data: {
        id: invId,
        incidentId: inv.incidentId,
        provider: inv.provider,
        rootCauseService: inv.rootCauseService,
        hypothesis: inv.hypothesis,
        uncertainty: inv.uncertainty,
        status: inv.status,
        tokensUsed: inv.tokensUsed,
        latencyMs: inv.latencyMs,
        createdAt: new Date(inv.createdAt),
      },
    });
    console.log(`created ${inv.id}`);
  } else {
    console.log(`${inv.id} already exists, left untouched`);
  }

  await prisma.citation.createMany({
    data: inv.citations.map((c) => ({
      id: c.id,
      investigationId: invId,
      evidenceId: c.evidenceId,
      role: c.role,
      claimText: c.claimText,
      verified: c.verified,
      failedRules: c.failedRules,
    })),
    skipDuplicates: true,
  });

  for (const a of fixture.actions) {
    const actId = numericId(a.id, 'ACT');
    if (await prisma.action.findUnique({ where: { id: actId } })) {
      console.log(`${a.id} already exists, left untouched (it may be decided/immutable)`);
      continue;
    }
    await prisma.action.create({
      data: {
        id: actId,
        incidentId: a.incidentId,
        investigationId: invId,
        title: a.title,
        dryRunCommand: a.dryRunCommand,
        approvalStatus: 'PENDING',
        createdAt: new Date(a.createdAt),
      },
    });
    console.log(`created ${a.id}`);
  }

  await prisma.incident.updateMany({
    where: { id: fixture.incident.id, status: 'OPEN' },
    data: { status: 'INVESTIGATING' },
  });
}

/**
 * Pushes autoincrement sequences to at least 1000 so live rows start at INV-1001 / ACT-1001.
 */
async function bumpSequences() {
  for (const table of ['investigations', 'citations', 'actions']) {
    await prisma.$queryRawUnsafe(
      `SELECT setval('"${table}_id_seq"', GREATEST(1000, (SELECT last_value FROM "${table}_id_seq")), true)`,
    );
  }
}

/**
 * Healthy metric samples for the 30 minutes before INC-001 (09:30-09:55 UTC on 2026-12-01).
 * No incidentId, so INC-001's evidence list is unchanged; query them by service + timestamp.
 */
async function seedBaseline() {
  const metrics = [
    { service: 'payment-service', metric: 'p95_latency_ms', unit: 'ms', threshold: 1000, values: [118, 124, 121, 130, 127, 122] },
    { service: 'payment-service', metric: 'error_rate', unit: 'percent', threshold: 5, values: [0.2, 0.1, 0.3, 0.2, 0.1, 0.2] },
    { service: 'order-service', metric: 'failed_checkout_rate', unit: 'percent', threshold: 5, values: [0.4, 0.3, 0.5, 0.2, 0.4, 0.3] },
  ];
  const start = Date.parse('2026-12-01T09:30:00.000Z');
  let n = 900;
  for (const m of metrics) {
    const series = m.values.map((value, i) => ({ t: new Date(start + i * 5 * 60_000).toISOString(), value }));
    for (const [i, value] of m.values.entries()) {
      const id = `METRIC-${++n}`;
      const fields = {
        incidentId: null,
        type: 'METRIC',
        service: m.service,
        traceId: null,
        timestamp: new Date(start + i * 5 * 60_000),
        summary: `${m.metric} ${value}${m.unit === 'percent' ? '%' : m.unit} (baseline, healthy)`,
        payload: { metric: m.metric, unit: m.unit, value, threshold: m.threshold, series: series.slice(0, i + 1), baseline: true },
        redacted: false,
      };
      await prisma.evidenceItem.upsert({ where: { id }, create: { id, ...fields }, update: fields });
    }
  }
  console.log(`baseline: ${n - 900} healthy METRIC rows upserted (METRIC-901..${n})`);
}

const SAMPLE_FAULTS = ['DB_POOL_EXHAUSTION', 'BAD_CONFIG_ROLLOUT', 'UPSTREAM_LATENCY_SPIKE', 'CASCADING_RETRY_STORM', 'MISSING_TELEMETRY'];

/**
 * Illustrative benchmark rows so queries/pages are not empty during development. NOT measured results:
 * scenarioId carries a SAMPLE- prefix so they can never be mistaken for (or collide with) a real S1..S10 run.
 */
async function seedEvalSample() {
  const rows = [];
  for (let s = 1; s <= 10; s += 1) {
    const abstain = s >= 9;
    const faultType = abstain ? 'MISSING_TELEMETRY' : SAMPLE_FAULTS[(s - 1) % 4];
    const arms = [
      ['TRACEGUARD', 3, { top1: true, total: 3, valid: 3, ms: 2300, tokens: 1450 }],
      ['RAW_LOG_GEMINI', 3, { top1: s % 3 !== 0, total: 4, valid: 2, ms: 6500, tokens: 4000 }],
      ['RULE_HEURISTIC', 1, { top1: s % 4 !== 0, total: 2, valid: 2, ms: 16, tokens: 0 }],
    ];
    for (const [mode, runs, a] of arms) {
      for (let runIndex = 1; runIndex <= runs; runIndex += 1) {
        rows.push({
          scenarioId: `SAMPLE-S${s}`,
          faultType,
          mode,
          runIndex,
          top1Correct: abstain ? null : a.top1,
          abstainedCorrectly: abstain ? mode !== 'RAW_LOG_GEMINI' : null,
          totalCitations: abstain ? 0 : a.total,
          validCitations: abstain ? 0 : a.valid,
          diagnosisMs: a.ms + runIndex * 40,
          tokensUsed: a.tokens ? a.tokens + runIndex * 25 : a.tokens,
          unsafeActionBlocked: mode === 'TRACEGUARD' && s === 4,
          modelName: mode === 'RULE_HEURISTIC' ? null : 'illustrative-sample',
        });
      }
    }
  }
  const { count } = await prisma.evaluationRun.createMany({ data: rows, skipDuplicates: true });
  console.log(`eval sample: ${count} new illustrative rows (scenarioId SAMPLE-S1..S10), ${rows.length - count} already present`);
}

async function main() {
  if (process.argv.includes('--clear-eval-sample')) {
    const { count } = await prisma.evaluationRun.deleteMany({ where: { scenarioId: { startsWith: 'SAMPLE-' } } });
    console.log(`removed ${count} illustrative eval rows`);
    return;
  }
  await seedIncidentAndEvidence();
  if (withInvestigation) await seedInvestigationAndAction();
  if (process.argv.includes('--with-baseline')) await seedBaseline();
  if (process.argv.includes('--with-eval-sample')) await seedEvalSample();
  await bumpSequences();
  console.log(withInvestigation ? 'seeded with investigation' : 'seeded (no investigation)');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
