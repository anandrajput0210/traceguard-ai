import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  IncidentNotFoundError,
  buildSafeDryRunActions,
  createInvestigationEngine,
  reconcileDuplicateEvidence,
} from '../investigator.js';
import { FAILED_RULES } from '../evidence-verifier.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const inc001Fixture = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'fixtures', 'inc-001.json'), 'utf8'),
);

const t = (hhmmss) => `2026-12-01T${hhmmss}.000Z`;

function createMockPrisma(incidentRecord) {
  const createdInvestigations = [];
  const createdCitations = [];
  const createdActions = [];

  const tx = {
    investigation: {
      create: vi.fn(async ({ data }) => {
        const row = {
          id: 1001 + createdInvestigations.length,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: new Date('2026-12-01T10:04:00.000Z'),
          ...data,
        };
        createdInvestigations.push(row);
        return row;
      }),
    },
    citation: {
      createMany: vi.fn(async ({ data }) => {
        createdCitations.push(...data);
        return { count: data.length };
      }),
    },
    action: {
      createMany: vi.fn(async ({ data }) => {
        createdActions.push(...data);
        return { count: data.length };
      }),
    },
  };

  const prisma = {
    incident: {
      findUnique: vi.fn(async ({ where }) =>
        incidentRecord && incidentRecord.id === where.id ? structuredClone(incidentRecord) : null,
      ),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    evidenceItem: {
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(async (fn) => fn(tx)),
    _store: { createdInvestigations, createdCitations, createdActions },
    _tx: tx,
  };

  return prisma;
}

describe('reconcileDuplicateEvidence', () => {
  it('deduplicates identical duplicate IDs and quarantines conflicting duplicate IDs', () => {
    const identical = {
      id: 'LOG-1',
      incidentId: 'INC-1',
      type: 'LOG',
      service: 'payment-service',
      timestamp: t('10:01:00'),
      summary: 'ERROR timeout',
      payload: { level: 'ERROR', message: 'timeout' },
    };
    const conflictA = { ...identical, id: 'LOG-2', summary: 'version A' };
    const conflictB = { ...identical, id: 'LOG-2', summary: 'version B' };

    const res = reconcileDuplicateEvidence([identical, { ...identical }, conflictA, conflictB]);

    expect(res.cleanEvidence.map((e) => e.id)).toEqual(['LOG-1']);
    expect(res.conflictingIds).toEqual(['LOG-2']);
  });
});

describe('buildSafeDryRunActions', () => {
  it('creates allowlisted PENDING rollback actions only for valid HYPOTHESIS and falls back to inspect', () => {
    const evidenceById = new Map(inc001Fixture.evidence.map((e) => [e.id, e]));

    expect(
      buildSafeDryRunActions({
        status: 'INSUFFICIENT_EVIDENCE',
        rootCauseService: 'payment-service',
        supportedCauseCitations: [{ evidenceId: 'CHANGE-007', role: 'CAUSE' }],
        evidenceById,
      }),
    ).toEqual([]);

    expect(
      buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: 'payment-service',
        supportedCauseCitations: [{ evidenceId: 'CHANGE-007', role: 'CAUSE' }],
        evidenceById,
      }),
    ).toEqual([
      {
        title: 'Restore payment.db.pool_max to 20 (dry run)',
        dryRunCommand: 'config set payment.db.pool_max 20 --service payment-service --dry-run',
        approvalStatus: 'PENDING',
      },
    ]);

    expect(
      buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: 'payment-service',
        supportedCauseCitations: [{ evidenceId: 'LOG-104', role: 'CAUSE' }],
        evidenceById,
      }),
    ).toEqual([
      {
        title: 'Inspect payment-service health and telemetry (dry run)',
        dryRunCommand: 'service inspect --service payment-service --dry-run',
        approvalStatus: 'PENDING',
      },
    ]);

    // Non-allowlisted or sensitive config keys never generate a config set command
    const unsafeChangeMap = new Map([
      [
        'CHANGE-SECRET',
        {
          id: 'CHANGE-SECRET',
          type: 'CHANGE',
          service: 'payment-service',
          payload: { key: 'payment.db.password', oldValue: 'pw123' },
        },
      ],
      [
        'CHANGE-NON-ALLOWLISTED',
        {
          id: 'CHANGE-NON-ALLOWLISTED',
          type: 'CHANGE',
          service: 'order-service',
          payload: { key: 'enable_promo_banner', oldValue: false },
        },
      ],
      [
        'CHANGE-MALICIOUS-OLDVAL',
        {
          id: 'CHANGE-MALICIOUS-OLDVAL',
          type: 'CHANGE',
          service: 'payment-service',
          payload: { key: 'payment.db.pool_max', oldValue: '20; rm -rf /' },
        },
      ],
    ]);
    expect(
      buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: 'payment-service',
        supportedCauseCitations: [{ evidenceId: 'CHANGE-SECRET', role: 'CAUSE' }],
        evidenceById: unsafeChangeMap,
      }),
    ).toEqual([
      {
        title: 'Inspect payment-service health and telemetry (dry run)',
        dryRunCommand: 'service inspect --service payment-service --dry-run',
        approvalStatus: 'PENDING',
      },
    ]);

    // Test 10: Non-allowlisted config key
    expect(
      buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: 'order-service',
        supportedCauseCitations: [{ evidenceId: 'CHANGE-NON-ALLOWLISTED', role: 'CAUSE' }],
        evidenceById: unsafeChangeMap,
      }),
    ).toEqual([
      {
        title: 'Inspect order-service health and telemetry (dry run)',
        dryRunCommand: 'service inspect --service order-service --dry-run',
        approvalStatus: 'PENDING',
      },
    ]);

    // Test 9: Malicious string oldValue on allowlisted key
    expect(
      buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: 'payment-service',
        supportedCauseCitations: [{ evidenceId: 'CHANGE-MALICIOUS-OLDVAL', role: 'CAUSE' }],
        evidenceById: unsafeChangeMap,
      }),
    ).toEqual([
      {
        title: 'Inspect payment-service health and telemetry (dry run)',
        dryRunCommand: 'service inspect --service payment-service --dry-run',
        approvalStatus: 'PENDING',
      },
    ]);
  });

  it('allows the three additional rollback keys with safe string values', () => {
    const cases = [
      {
        id: 'CHANGE-GATEWAY',
        service: 'payment-service',
        key: 'payment.gateway.latency_ms',
        oldValue: '150',
      },
      {
        id: 'CHANGE-LEDGER',
        service: 'inventory-service',
        key: 'inventory.ledger.schema',
        oldValue: 'v2',
      },
      {
        id: 'CHANGE-TRAFFIC',
        service: 'inventory-service',
        key: 'inventory.accepting_traffic',
        oldValue: 'false',
      },
    ];

    const evidenceById = new Map(
      cases.map((item) => [
        item.id,
        {
          id: item.id,
          type: 'CHANGE',
          service: item.service,
          payload: { key: item.key, oldValue: item.oldValue },
        },
      ]),
    );

    for (const item of cases) {
      const actions = buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: item.service,
        supportedCauseCitations: [
          { evidenceId: item.id, role: 'CAUSE' },
        ],
        evidenceById,
      });

      expect(actions).toHaveLength(1);
      expect(actions[0]).toEqual({
        title: `Restore ${item.key} to ${item.oldValue} (dry run)`,
        dryRunCommand: `config set ${item.key} ${item.oldValue} --service ${item.service} --dry-run`,
        approvalStatus: 'PENDING',
      });
    }
  });
});

describe('createInvestigationEngine', () => {
  it('runs full Gemini pipeline on INC-001, redacts secrets, verifies citations, and persists atomically', async () => {
    const incidentWithSecrets = {
      ...inc001Fixture.incident,
      title: 'Checkout failure for ops@example.com with api_key=AIzaSySecretKey1234567890123456',
      blastRadius: 'order-service, inventory-service',
      evidence: inc001Fixture.evidence.map((item) =>
        item.id === 'LOG-104'
          ? {
              ...item,
              summary: 'ERROR timeout for user@corp.com Bearer secretToken123',
              payload: { ...item.payload, authorization: 'Bearer secretToken123' },
            }
          : item,
      ),
    };

    const prisma = createMockPrisma(incidentWithSecrets);
    let capturedPrompt = null;
    const geminiClient = {
      generateInvestigation: vi.fn(async (prompt) => {
        capturedPrompt = prompt;
        return {
          ok: true,
          tokensUsed: 1850,
          latencyMs: 320,
          data: {
            status: 'HYPOTHESIS',
            rootCauseService: 'payment-service',
            hypothesis: 'payment.db.pool_max lowered from 20 to 2 exhausted pool.',
            uncertainty: 'Consistent with verified telemetry, not proven.',
            citations: [
              {
                evidenceId: 'CHANGE-007',
                role: 'CAUSE',
                claimText: 'payment.db.pool_max was reduced from 20 to 2 before the first error.',
              },
              {
                evidenceId: 'LOG-104',
                role: 'CAUSE',
                claimText: 'Payment Service logged connection acquisition timeout.',
              },
              {
                evidenceId: 'METRIC-022',
                role: 'CAUSE',
                claimText: 'db_pool_utilization reached 100%, above 95% threshold.',
              },
              {
                evidenceId: 'CHANGE-008',
                role: 'CAUSE',
                claimText: 'Feature flag enable_promo_banner changed at 10:02:30.',
              },
            ],
          },
        };
      }),
    };

    const engine = createInvestigationEngine(prisma, { geminiClient });
    const result = await engine('INC-001', { forceFallback: false });

    // Safeguard 2: incident metadata & sliced evidence sent to Gemini must be redacted
    expect(capturedPrompt.userPrompt).not.toContain('ops@example.com');
    expect(capturedPrompt.userPrompt).not.toContain('AIzaSySecretKey1234567890123456');
    expect(capturedPrompt.userPrompt).not.toContain('user@corp.com');
    expect(capturedPrompt.userPrompt).not.toContain('secretToken123');
    expect(geminiClient.generateInvestigation).toHaveBeenCalledTimes(1);
    expect(result.investigation.provider).toBe('GEMINI');
    expect(result.investigation.status).toBe('HYPOTHESIS');
    expect(result.investigation.rootCauseService).toBe('payment-service');
    expect(result.investigation.tokensUsed).toBe(1850);

    // Rejected CHANGE-008 citation is preserved with metadata failedRules
    const c8 = prisma._store.createdCitations.find((c) => c.evidenceId === 'CHANGE-008');
    expect(c8).toMatchObject({
      verified: false,
      failedRules: [FAILED_RULES.CAUSAL_ORDER, FAILED_RULES.NOT_RELEVANT],
    });

    // Allowlisted PENDING dry-run action created; Incident & EvidenceItem never mutated
    expect(prisma._store.createdActions).toEqual([
      {
        incidentId: 'INC-001',
        investigationId: 1001,
        title: 'Restore payment.db.pool_max to 20 (dry run)',
        dryRunCommand: 'config set payment.db.pool_max 20 --service payment-service --dry-run',
        approvalStatus: 'PENDING',
      },
    ]);
    expect(prisma.incident.update).not.toHaveBeenCalled();
    expect(prisma.evidenceItem.update).not.toHaveBeenCalled();
  });

  it('absteins honestly before calling Gemini when T1 triggers (NON_AI_FALLBACK, tokensUsed: null)', async () => {
    const prisma = createMockPrisma({
      ...inc001Fixture.incident,
      id: 'INC-SILENT',
      evidence: [
        {
          id: 'METRIC-NO-THRESH',
          incidentId: 'INC-SILENT',
          type: 'METRIC',
          service: 'payment-service',
          traceId: null,
          timestamp: t('10:01:05'),
          summary: 'request_rate 12/s',
          payload: { metric: 'request_rate', value: 12 },
        },
      ],
    });
    const geminiClient = { generateInvestigation: vi.fn() };
    const engine = createInvestigationEngine(prisma, { geminiClient });

    const res = await engine('INC-SILENT', { forceFallback: false });

    expect(geminiClient.generateInvestigation).not.toHaveBeenCalled();
    expect(res.investigation).toMatchObject({
      provider: 'NON_AI_FALLBACK',
      status: 'INSUFFICIENT_EVIDENCE',
      rootCauseService: null,
      hypothesis: null,
      tokensUsed: null,
    });
    expect(res.investigation.latencyMs).toBeGreaterThanOrEqual(1);
    expect(res.actions).toEqual([]);
    expect(prisma._store.createdActions).toEqual([]);
  });

  it('skips Gemini on forceFallback=true and automatically falls back on Gemini failure', async () => {
    const prismaForce = createMockPrisma(inc001Fixture.incident ? { ...inc001Fixture.incident, evidence: inc001Fixture.evidence } : null);
    const geminiClient = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: false,
        errorCode: 'RATE_LIMITED',
        errorMessage: '429 quota exceeded',
        tokensUsed: null,
        latencyMs: 210,
      }),
    };

    const forcedEngine = createInvestigationEngine(prismaForce, { geminiClient });
    const forcedRes = await forcedEngine('INC-001', { forceFallback: true });
    expect(geminiClient.generateInvestigation).not.toHaveBeenCalled();
    expect(forcedRes.investigation.provider).toBe('NON_AI_FALLBACK');
    expect(forcedRes.investigation.tokensUsed).toBeNull();
    expect(forcedRes.investigation.status).toBe('HYPOTHESIS');
    expect(forcedRes.actions).toHaveLength(1);

    const prismaAuto = createMockPrisma({ ...inc001Fixture.incident, evidence: inc001Fixture.evidence });
    const autoEngine = createInvestigationEngine(prismaAuto, { geminiClient });
    const autoRes = await autoEngine('INC-001', { forceFallback: false });
    expect(geminiClient.generateInvestigation).toHaveBeenCalledTimes(1);
    expect(autoRes.investigation.provider).toBe('NON_AI_FALLBACK');
    expect(autoRes.investigation.tokensUsed).toBeNull();
    expect(autoRes.investigation.status).toBe('HYPOTHESIS');
  });

  it('preserves GEMINI provider/tokens/latency on Gemini abstention and rejects citations missing from sliced bundle (provenance safeguard)', async () => {
    // Include an uncorrelated INFO log in DB evidence that the slicer drops before Gemini sees it
    const infoDropped = {
      id: 'LOG-INFO-DROPPED',
      incidentId: 'INC-001',
      type: 'LOG',
      service: 'payment-service',
      traceId: 'trace-unrelated',
      timestamp: t('10:01:10'),
      summary: 'INFO health check ok',
      payload: { level: 'INFO', message: 'health check ok' },
    };

    const prisma = createMockPrisma({
      ...inc001Fixture.incident,
      evidence: [...inc001Fixture.evidence, infoDropped],
    });

    // Gemini cites LOG-104 (supplied) + LOG-INFO-DROPPED (exists in DB, NOT supplied to Gemini)
    // Provenance fails LOG-INFO-DROPPED independently -> only 1 CAUSE type (LOG) survives -> T3 abstention!
    const geminiClient = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: true,
        tokensUsed: 940,
        latencyMs: 180,
        data: {
          status: 'HYPOTHESIS',
          rootCauseService: 'payment-service',
          hypothesis: 'Payment pool timed out.',
          uncertainty: 'Consistent with telemetry.',
          citations: [
            {
              evidenceId: 'LOG-104',
              role: 'CAUSE',
              claimText: 'Payment Service logged connection acquisition timeout.',
            },
            {
              evidenceId: 'LOG-INFO-DROPPED',
              role: 'CAUSE',
              claimText: 'Payment Service logged health check.',
            },
          ],
        },
      }),
    };

    const engine = createInvestigationEngine(prisma, { geminiClient });
    const res = await engine('INC-001', { forceFallback: false });

    // Gemini abstention preserves GEMINI provider, tokensUsed, and latencyMs
    expect(res.investigation.provider).toBe('GEMINI');
    expect(res.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.investigation.rootCauseService).toBeNull();
    expect(res.investigation.hypothesis).toBeNull();
    expect(res.investigation.tokensUsed).toBe(940);
    expect(res.investigation.latencyMs).toBeGreaterThanOrEqual(180);
    expect(res.actions).toEqual([]);

    // Frozen metadata semantics preserved: LOG-INFO-DROPPED passed metadata Rules 1-4b against DB,
    // while provenance failed claim support independently and was recorded in uncertainty/diagnostics.
    const droppedCit = prisma._store.createdCitations.find((c) => c.evidenceId === 'LOG-INFO-DROPPED');
    expect(droppedCit.verified).toBe(true);
    expect(droppedCit.failedRules).toEqual([]);
    expect(res.investigation.uncertainty).toContain('not present in the sliced evidence bundle');
    expect(res.diagnostics.triggers).toEqual(['T3']);
  });

  it('quarantines conflicting duplicate evidence IDs safely without verifying either copy', async () => {
    const conflictingA = { ...inc001Fixture.evidence[0], summary: 'copy A' };
    const conflictingB = { ...inc001Fixture.evidence[0], summary: 'copy B' };

    const prisma = createMockPrisma({
      ...inc001Fixture.incident,
      evidence: [conflictingA, conflictingB, inc001Fixture.evidence[1], inc001Fixture.evidence[2]],
    });

    const geminiClient = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: true,
        tokensUsed: 700,
        latencyMs: 120,
        data: {
          status: 'HYPOTHESIS',
          rootCauseService: 'payment-service',
          hypothesis: 'Pool exhaustion.',
          uncertainty: 'Limited evidence.',
          citations: [
            {
              evidenceId: 'CHANGE-007',
              role: 'CAUSE',
              claimText: 'payment.db.pool_max changed from 20 to 2.',
            },
            {
              evidenceId: 'LOG-104',
              role: 'CAUSE',
              claimText: 'Payment Service logged connection acquisition timeout.',
            },
            {
              evidenceId: 'METRIC-022',
              role: 'CAUSE',
              claimText: 'db_pool_utilization reached 100%.',
            },
          ],
        },
      }),
    };

    const engine = createInvestigationEngine(prisma, { geminiClient });
    const res = await engine('INC-001');

    // Quarantined CHANGE-007 is flagged NOT_FOUND by metadata verifier while LOG+METRIC still allow HYPOTHESIS
    const c7 = prisma._store.createdCitations.find((c) => c.evidenceId === 'CHANGE-007');
    expect(c7.verified).toBe(false);
    expect(c7.failedRules).toEqual([FAILED_RULES.NOT_FOUND]);
    expect(res.investigation.uncertainty).toContain('Conflicting duplicate evidence ID(s) quarantined: CHANGE-007');
    // Fallback to inspect action since CHANGE-007 was quarantined
    expect(res.actions[0].dryRunCommand).toBe('service inspect --service payment-service --dry-run');
  });

  it('preserves GEMINI provider, tokensUsed, and latencyMs when Gemini explicitly returns INSUFFICIENT_EVIDENCE', async () => {
    const prisma = createMockPrisma({
      ...inc001Fixture.incident,
      evidence: inc001Fixture.evidence,
    });
    const geminiClient = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: true,
        tokensUsed: 620,
        latencyMs: 145,
        data: {
          status: 'INSUFFICIENT_EVIDENCE',
          rootCauseService: null,
          hypothesis: null,
          uncertainty: 'Telemetry is ambiguous and insufficient to isolate a root cause.',
          citations: [],
        },
      }),
    };

    const engine = createInvestigationEngine(prisma, { geminiClient });
    const res = await engine('INC-001');

    expect(res.investigation).toMatchObject({
      provider: 'GEMINI',
      status: 'INSUFFICIENT_EVIDENCE',
      rootCauseService: null,
      hypothesis: null,
      tokensUsed: 620,
    });
    expect(res.investigation.latencyMs).toBeGreaterThanOrEqual(145);
    expect(res.actions).toEqual([]);
  });

  it('throws IncidentNotFoundError without touching transaction when incident does not exist', async () => {
    const prisma = createMockPrisma(null);
    const engine = createInvestigationEngine(prisma);

    await expect(engine('INC-999')).rejects.toBeInstanceOf(IncidentNotFoundError);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('1 & 2. preserves unsupported citation diagnostics on forced and automatic fallback (non-abstaining & abstaining)', async () => {
    const evidenceWithCpu = [
      ...inc001Fixture.evidence,
      {
        id: 'METRIC-CPU',
        incidentId: 'INC-001',
        type: 'METRIC',
        service: 'payment-service',
        traceId: null,
        timestamp: t('10:01:06'),
        summary: 'cpu_utilization 90%',
        payload: { metric: 'cpu_utilization', unit: 'percent', value: 90, threshold: 85 },
      },
    ];

    // Custom fallbackFn returns HYPOTHESIS with 2 valid CAUSE types + 1 unsupported CPU claim -> HYPOTHESIS kept, supportIssues NOT discarded
    const nonAbstainingFallback = () => ({
      provider: 'NON_AI_FALLBACK',
      status: 'HYPOTHESIS',
      rootCauseService: 'payment-service',
      hypothesis: 'Pool exhausted.',
      uncertainty: 'Fallback hypothesis.',
      tokensUsed: null,
      latencyMs: 12,
      citations: [
        { evidenceId: 'CHANGE-007', role: 'CAUSE', claimText: 'payment.db.pool_max changed from 20 to 2.', verified: true, failedRules: [] },
        { evidenceId: 'LOG-104', role: 'CAUSE', claimText: 'Payment Service logged connection acquisition timeout.', verified: true, failedRules: [] },
        { evidenceId: 'METRIC-CPU', role: 'CAUSE', claimText: 'Database connection pool utilization reached 90%.', verified: true, failedRules: [] },
      ],
    });

    const prismaForce = createMockPrisma({ ...inc001Fixture.incident, evidence: evidenceWithCpu });
    const forcedEngine = createInvestigationEngine(prismaForce, { fallbackFn: nonAbstainingFallback });
    const forcedRes = await forcedEngine('INC-001', { forceFallback: true });

    expect(forcedRes.investigation.status).toBe('HYPOTHESIS');
    expect(forcedRes.diagnostics.supportIssues).toHaveLength(1);
    expect(forcedRes.investigation.uncertainty).toContain('Flagged unsupported claim(s)');
    expect(forcedRes.investigation.uncertainty).toContain('METRIC-CPU');
    expect(prismaForce._store.createdCitations.find((c) => c.evidenceId === 'METRIC-CPU').verified).toBe(true);

    // Custom fallbackFn returns HYPOTHESIS relying on unsupported claim -> investigator rejects via T3 abstention
    const abstainingFallback = () => ({
      provider: 'NON_AI_FALLBACK',
      status: 'HYPOTHESIS',
      rootCauseService: 'payment-service',
      hypothesis: 'Pool exhausted.',
      uncertainty: 'Fallback hypothesis.',
      tokensUsed: null,
      latencyMs: 10,
      citations: [
        { evidenceId: 'LOG-104', role: 'CAUSE', claimText: 'Payment Service logged connection acquisition timeout.', verified: true, failedRules: [] },
        { evidenceId: 'METRIC-CPU', role: 'CAUSE', claimText: 'Database connection pool utilization reached 90%.', verified: true, failedRules: [] },
      ],
    });

    const prismaAuto = createMockPrisma({ ...inc001Fixture.incident, evidence: evidenceWithCpu });
    const failingGemini = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: false,
        errorCode: 'TIMEOUT',
        errorMessage: 'timed out',
        tokensUsed: null,
        latencyMs: 100,
      }),
    };
    const autoEngine = createInvestigationEngine(prismaAuto, {
      geminiClient: failingGemini,
      fallbackFn: abstainingFallback,
    });
    const autoRes = await autoEngine('INC-001', { forceFallback: false });

    expect(autoRes.investigation.provider).toBe('NON_AI_FALLBACK');
    expect(autoRes.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(autoRes.investigation.rootCauseService).toBeNull();
    expect(autoRes.investigation.hypothesis).toBeNull();
    expect(autoRes.investigation.tokensUsed).toBeNull();
    expect(autoRes.actions).toEqual([]);
    expect(autoRes.diagnostics.triggers).toEqual(['T3']);
    expect(autoRes.investigation.uncertainty).toContain('Fallback hypothesis was not accepted');
    expect(autoRes.investigation.uncertainty).toContain('Claim-support issues');
    expect(prismaAuto._store.createdCitations.find((c) => c.evidenceId === 'METRIC-CPU').verified).toBe(true);
  });

  it('3 & 4. handles fallback T2 abstention and fallback T3 abstention with LOG-only CAUSE citations', async () => {
    const logOnlyIncident = {
      ...inc001Fixture.incident,
      blastRadius: 'order-service, payment-service',
      evidence: [
        inc001Fixture.evidence[1], // LOG-104 on payment-service
        {
          id: 'LOG-ORD-1',
          incidentId: 'INC-001',
          type: 'LOG',
          service: 'order-service',
          traceId: 'trace-7f3a91c2',
          timestamp: t('10:01:08'),
          summary: 'ERROR checkout failed: payment-service 503',
          payload: { level: 'ERROR', message: 'checkout failed: payment-service 503' },
        },
      ],
    };

    // Test 3: Fallback T2 abstention via custom fallbackFn emitting only unsupported/fabricated CAUSE
    const prismaT2 = createMockPrisma(logOnlyIncident);
    const engineT2 = createInvestigationEngine(prismaT2, {
      fallbackFn: () => ({
        provider: 'NON_AI_FALLBACK',
        status: 'HYPOTHESIS',
        rootCauseService: 'payment-service',
        hypothesis: 'Bad fallback guess.',
        uncertainty: 'Fallback guess.',
        tokensUsed: null,
        latencyMs: 5,
        citations: [
          {
            evidenceId: 'LOG-FABRICATED',
            role: 'CAUSE',
            claimText: 'Fabricated cause',
            verified: false,
            failedRules: [FAILED_RULES.NOT_FOUND],
          },
        ],
      }),
    });
    const resT2 = await engineT2('INC-001', { forceFallback: true });
    expect(resT2.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(resT2.investigation.rootCauseService).toBeNull();
    expect(resT2.actions).toEqual([]);
    expect(resT2.diagnostics.triggers).toEqual(['T2']);
    expect(prismaT2._store.createdCitations[0].failedRules).toEqual([FAILED_RULES.NOT_FOUND]);

    // Test 4: Real runDeterministicFallback T3 abstention with LOG-only evidence
    const prismaT3 = createMockPrisma(logOnlyIncident);
    const engineT3 = createInvestigationEngine(prismaT3);
    const resT3 = await engineT3('INC-001', { forceFallback: true });
    expect(resT3.investigation.provider).toBe('NON_AI_FALLBACK');
    expect(resT3.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(resT3.investigation.rootCauseService).toBeNull();
    expect(resT3.investigation.tokensUsed).toBeNull();
    expect(resT3.actions).toEqual([]);
    expect(resT3.diagnostics.triggers).toEqual(['T3']);
  });

  it('5 & 6. catches synchronous throws and rejected promises from injected Gemini client and falls back safely', async () => {
    const syncThrowClient = {
      generateInvestigation: vi.fn(() => {
        throw new Error('Unexpected crash with Bearer secretTok123 and AIzaSySecretKey1234567890123456');
      }),
    };
    const prismaSync = createMockPrisma({
      ...inc001Fixture.incident,
      evidence: inc001Fixture.evidence,
    });
    const syncEngine = createInvestigationEngine(prismaSync, { geminiClient: syncThrowClient });
    const syncRes = await syncEngine('INC-001');

    expect(syncRes.investigation.provider).toBe('NON_AI_FALLBACK');
    expect(syncRes.investigation.tokensUsed).toBeNull();
    expect(syncRes.investigation.status).toBe('HYPOTHESIS');
    expect(syncRes.diagnostics.fallbackReason).toBe('GEMINI_EXCEPTION');
    expect(syncRes.diagnostics.geminiError).not.toContain('secretTok123');
    expect(syncRes.diagnostics.geminiError).not.toContain('AIzaSySecretKey1234567890123456');

    const asyncRejectClient = {
      generateInvestigation: vi.fn().mockRejectedValue(
        new Error('Promise rejected for ops@example.com'),
      ),
    };
    const prismaAsync = createMockPrisma({
      ...inc001Fixture.incident,
      evidence: inc001Fixture.evidence,
    });
    const asyncEngine = createInvestigationEngine(prismaAsync, { geminiClient: asyncRejectClient });
    const asyncRes = await asyncEngine('INC-001');

    expect(asyncRes.investigation.provider).toBe('NON_AI_FALLBACK');
    expect(asyncRes.investigation.tokensUsed).toBeNull();
    expect(asyncRes.investigation.status).toBe('HYPOTHESIS');
    expect(asyncRes.diagnostics.fallbackReason).toBe('GEMINI_EXCEPTION');
    expect(asyncRes.diagnostics.geminiError).not.toContain('ops@example.com');
  });

  it('7 & 8. enforces Gemini T2 abstention and Gemini T3 abstention with two same-type LOG citations', async () => {
    const twoLogEvidence = [
      ...inc001Fixture.evidence,
      {
        id: 'LOG-105',
        incidentId: 'INC-001',
        type: 'LOG',
        service: 'order-service',
        traceId: 'trace-7f3a91c2',
        timestamp: t('10:01:08'),
        summary: 'ERROR checkout failed: payment-service 503',
        payload: { level: 'ERROR', message: 'checkout failed: payment-service 503' },
      },
    ];

    // Test 7: Gemini T2 abstention (only fabricated CAUSE citation)
    const prismaT2 = createMockPrisma({ ...inc001Fixture.incident, evidence: twoLogEvidence });
    const geminiT2 = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: true,
        tokensUsed: 500,
        latencyMs: 110,
        data: {
          status: 'HYPOTHESIS',
          rootCauseService: 'payment-service',
          hypothesis: 'Pool error.',
          uncertainty: 'Low confidence.',
          citations: [
            { evidenceId: 'LOG-9999', role: 'CAUSE', claimText: 'Fabricated timeout log' },
          ],
        },
      }),
    };
    const resT2 = await createInvestigationEngine(prismaT2, { geminiClient: geminiT2 })('INC-001');
    expect(resT2.investigation.provider).toBe('GEMINI');
    expect(resT2.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(resT2.investigation.rootCauseService).toBeNull();
    expect(resT2.investigation.tokensUsed).toBe(500);
    expect(resT2.actions).toEqual([]);
    expect(resT2.diagnostics.triggers).toEqual(['T2']);
    expect(prismaT2._store.createdCitations[0].failedRules).toEqual([FAILED_RULES.NOT_FOUND]);

    // Test 8: Gemini T3 abstention with two same-type LOG CAUSE citations
    const prismaT3 = createMockPrisma({ ...inc001Fixture.incident, evidence: twoLogEvidence });
    const geminiT3 = {
      generateInvestigation: vi.fn().mockResolvedValue({
        ok: true,
        tokensUsed: 640,
        latencyMs: 130,
        data: {
          status: 'HYPOTHESIS',
          rootCauseService: 'payment-service',
          hypothesis: 'Errors in payment and order logs.',
          uncertainty: 'No metrics or config changes cited.',
          citations: [
            { evidenceId: 'LOG-104', role: 'CAUSE', claimText: 'Payment Service logged connection timeout.' },
            { evidenceId: 'LOG-105', role: 'CAUSE', claimText: 'Order Service logged checkout failure from payment-service.' },
          ],
        },
      }),
    };
    const resT3 = await createInvestigationEngine(prismaT3, { geminiClient: geminiT3 })('INC-001');
    expect(resT3.investigation.provider).toBe('GEMINI');
    expect(resT3.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(resT3.investigation.rootCauseService).toBeNull();
    expect(resT3.investigation.tokensUsed).toBe(640);
    expect(resT3.actions).toEqual([]);
    expect(resT3.diagnostics.triggers).toEqual(['T3']);
  });

  it('11. redacts secrets and truncates T1 WARN citation claimText while preserving original DB record', async () => {
    const longWarnMsg = `auth warning for ops@example.com with Bearer tokSecret999 ${'a'.repeat(450)}`;
    const incident = {
      ...inc001Fixture.incident,
      id: 'INC-T1-WARN',
      blastRadius: 'inventory-service',
      evidence: [
        {
          id: 'LOG-WARN-SECRET',
          incidentId: 'INC-T1-WARN',
          type: 'LOG',
          service: 'inventory-service',
          traceId: 'trace-w',
          timestamp: t('10:01:10'),
          summary: longWarnMsg,
          payload: { level: 'WARN', message: longWarnMsg },
        },
      ],
    };
    const originalSnapshot = JSON.stringify(incident.evidence[0]);
    const prisma = createMockPrisma(incident);
    const geminiClient = { generateInvestigation: vi.fn() };

    const res = await createInvestigationEngine(prisma, { geminiClient })('INC-T1-WARN');

    expect(geminiClient.generateInvestigation).not.toHaveBeenCalled();
    expect(res.investigation.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(prisma._store.createdCitations).toHaveLength(1);
    const savedClaim = prisma._store.createdCitations[0].claimText;
    expect(savedClaim).not.toContain('ops@example.com');
    expect(savedClaim).not.toContain('tokSecret999');
    expect(savedClaim).toContain('[REDACTED_EMAIL]');
    expect(savedClaim).toContain('[REDACTED_TOKEN]');
    expect(savedClaim.length).toBeLessThanOrEqual(400);
    expect(JSON.stringify(incident.evidence[0])).toBe(originalSnapshot);
  });

  it('12. sanitizes sensitive metric names in telemetrySignals.metricStatuses before calling Gemini', async () => {
    const incident = {
      ...inc001Fixture.incident,
      evidence: [
        inc001Fixture.evidence[0],
        inc001Fixture.evidence[1],
        {
          id: 'METRIC-SENSITIVE',
          incidentId: 'INC-001',
          type: 'METRIC',
          service: 'payment-service',
          traceId: null,
          timestamp: t('10:01:05'),
          summary: 'db_password metric breached',
          payload: {
            metric: 'payment.db.password',
            unit: 'count',
            value: 100,
            threshold: 50,
          },
        },
        {
          id: 'METRIC-INLINE-SECRET',
          incidentId: 'INC-001',
          type: 'METRIC',
          service: 'payment-service',
          traceId: null,
          timestamp: t('10:01:06'),
          summary: 'inline token metric',
          payload: {
            metric: 'pool_api_key=AIzaSySecretKey1234567890123456',
            unit: 'count',
            value: 100,
            threshold: 50,
          },
        },
      ],
    };

    const prisma = createMockPrisma(incident);
    let capturedPrompt = null;
    const geminiClient = {
      generateInvestigation: vi.fn(async (prompt) => {
        capturedPrompt = prompt;
        return {
          ok: true,
          tokensUsed: 400,
          latencyMs: 90,
          data: {
            status: 'INSUFFICIENT_EVIDENCE',
            rootCauseService: null,
            hypothesis: null,
            uncertainty: 'Abstained.',
            citations: [],
          },
        };
      }),
    };

    const res = await createInvestigationEngine(prisma, { geminiClient })('INC-001');
    expect(res.investigation.provider).toBe('GEMINI');
    expect(geminiClient.generateInvestigation).toHaveBeenCalledTimes(1);
    expect(capturedPrompt.userPrompt).not.toContain('payment.db.password');
    expect(capturedPrompt.userPrompt).not.toContain('AIzaSySecretKey1234567890123456');
    expect(capturedPrompt.userPrompt).toContain('[REDACTED_METRIC]');

    const jsonMarker = 'INCIDENT_TELEMETRY_JSON:\n';
    const parsedPrompt = JSON.parse(
      capturedPrompt.userPrompt.slice(
        capturedPrompt.userPrompt.indexOf(jsonMarker) + jsonMarker.length,
      ),
    );
    expect(parsedPrompt.telemetrySignals.metricStatuses['METRIC-SENSITIVE'].metric).toBe(
      '[REDACTED_METRIC]',
    );
    expect(parsedPrompt.telemetrySignals.metricStatuses['METRIC-INLINE-SECRET'].metric).toBe(
      '[REDACTED_METRIC]',
    );
    expect(incident.evidence[2].payload.metric).toBe('payment.db.password');
  });

  it('13. propagates Prisma transaction failures safely without returning partial success', async () => {
    const prisma = createMockPrisma({
      ...inc001Fixture.incident,
      evidence: inc001Fixture.evidence,
    });
    prisma.$transaction = vi.fn().mockRejectedValue(new Error('DB connection lost during commit'));

    const engine = createInvestigationEngine(prisma);
    await expect(engine('INC-001', { forceFallback: true })).rejects.toThrow(
      'DB connection lost during commit',
    );
  });
});
