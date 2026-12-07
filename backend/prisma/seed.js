/**
 * Idempotent seed for the INC-001 fixture (ids below 1000).
 *
 *   npx prisma db seed                         # incident + 4 evidence items
 *   npx prisma db seed -- --with-investigation # also INV-101, its 4 citations, ACT-001
 *
 * Reads the fixture from backend/prisma/fixtures/inc-001.json (or frontend/src/mock/inc-001.json
 * if present). Safe to re-run:
 *   - incident and evidence are upserted (restored to fixture values),
 *   - investigation, citations, and action are only created if missing. An action that a human
 *     already APPROVED or BLOCKED is never touched (enforced by the DB audit trigger).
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

async function main() {
  await seedIncidentAndEvidence();
  if (withInvestigation) await seedInvestigationAndAction();
  await bumpSequences();
  console.log(withInvestigation ? 'seeded with investigation' : 'seeded (no investigation)');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
