/**
 * Idempotent seed for the INC-001 fixture (ids below 1000).
 *
 *   npx prisma db seed                         # incident + 4 evidence items
 *   npx prisma db seed -- --with-investigation # also INV-101, its 4 citations, ACT-001
 *
 * The fixture data is read from client/src/mock/inc-001.json so the seed and the UI mock can
 * never drift apart. Safe to re-run:
 *   - incident and evidence are upserted (restored to fixture values),
 *   - investigation, citations and the action are only created if missing. An action that a
 *     human already APPROVED or BLOCKED is never touched (the audit trigger forbids it anyway).
 *
 * Requires in package.json:  "prisma": { "seed": "tsx prisma/seed.ts" }
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';

const prisma = new PrismaClient();
const withInvestigation = process.argv.includes('--with-investigation');

// ---- fixture shape (matches docs/contracts.md IncidentDetail) ----
interface FixtureCitation {
  id: number;
  evidenceId: string;
  role: 'CAUSE' | 'SYMPTOM';
  claimText: string;
  verified: boolean;
  failedRules: string[];
}
interface FixtureDetail {
  incident: {
    id: string; title: string; severity: 'P1' | 'P2' | 'P3'; blastRadius: string | null;
    alertCount: number; startedAt: string; detectedAt: string; createdAt: string;
  };
  evidence: Array<{
    id: string; incidentId: string | null; type: 'LOG' | 'METRIC' | 'CHANGE'; service: string;
    traceId: string | null; timestamp: string; summary: string;
    payload: Prisma.InputJsonValue; redacted: boolean;
  }>;
  investigation: {
    id: string; incidentId: string; provider: 'GEMINI' | 'NON_AI_FALLBACK';
    rootCauseService: string | null; hypothesis: string | null; uncertainty: string | null;
    status: 'HYPOTHESIS' | 'INSUFFICIENT_EVIDENCE' | 'CONFIRMED' | 'REJECTED';
    tokensUsed: number | null; latencyMs: number | null; createdAt: string;
    citations: FixtureCitation[];
  };
  actions: Array<{
    id: string; incidentId: string; investigationId: string; title: string;
    dryRunCommand: string; createdAt: string;
  }>;
}

const fixturePath = join(process.cwd(), 'client', 'src', 'mock', 'inc-001.json') // run from the repo root;
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as FixtureDetail;

/** "INV-101" -> 101, "ACT-001" -> 1 */
function numericId(displayId: string, prefix: 'INV' | 'ACT'): number {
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
  // status is only set on create, so re-running never rolls back a human's progress.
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
    // Explicit ids below 1000 are kept by the mint_evidence_id() trigger.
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
 * Fixtures use explicit ids below 1000, so push the autoincrement sequences to at least 1000.
 * Live rows then start at INV-1001 / ACT-1001 and can never collide with a fixture id.
 * Never lowers a sequence.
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
