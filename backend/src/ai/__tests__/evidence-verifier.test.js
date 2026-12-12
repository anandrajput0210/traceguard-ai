import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEPENDENCY_GRAPH,
  FAILED_RULES,
  validateClaimSupport,
  verifyCitation,
  verifyInvestigationCitations,
} from '../evidence-verifier.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const inc001Fixture = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'fixtures', 'inc-001.json'), 'utf8'),
);

const t = (hhmmss) => `2026-12-01T${hhmmss}.000Z`;

function makeIncident(overrides = {}) {
  return {
    id: 'INC-200',
    title: 'Checkout failures',
    status: 'OPEN',
    severity: 'P1',
    blastRadius: 'order-service, inventory-service',
    alertCount: 15,
    startedAt: t('10:01:02'),
    detectedAt: t('10:03:30'),
    createdAt: t('10:03:31'),
    ...overrides,
  };
}

function makePoolEvidence() {
  return [
    {
      id: 'CHANGE-007',
      incidentId: 'INC-200',
      type: 'CHANGE',
      service: 'payment-service',
      traceId: null,
      timestamp: t('10:00:00'),
      summary: 'payment.db.pool_max changed from 20 to 2',
      payload: {
        changeType: 'config',
        key: 'payment.db.pool_max',
        oldValue: 20,
        newValue: 2,
        author: 'deploy-bot',
        rolloutId: 'rollout-0412',
      },
    },
    {
      id: 'LOG-104',
      incidentId: 'INC-200',
      type: 'LOG',
      service: 'payment-service',
      traceId: 'trace-1',
      timestamp: t('10:01:02'),
      summary: 'ERROR connection acquisition timeout',
      payload: {
        level: 'ERROR',
        logger: 'payment.db.pool',
        message: 'Timeout acquiring connection from pool after 5000ms (pool_max=2)',
      },
    },
    {
      id: 'METRIC-022',
      incidentId: 'INC-200',
      type: 'METRIC',
      service: 'payment-service',
      traceId: null,
      timestamp: t('10:01:05'),
      summary: 'db_pool_utilization reached 100%',
      payload: {
        metric: 'db_pool_utilization',
        unit: 'percent',
        value: 100,
        threshold: 95,
      },
    },
  ];
}

describe('DEPENDENCY_GRAPH', () => {
  it('retains postgres and exact Blueprint Sec 5.2 edges', () => {
    expect(DEPENDENCY_GRAPH['order-service'].dependencies).toEqual([
      'payment-service',
      'inventory-service',
    ]);
    expect(DEPENDENCY_GRAPH['payment-service'].dependencies).toEqual(['postgres']);
    expect(DEPENDENCY_GRAPH['inventory-service'].dependencies).toEqual(['postgres']);
    expect(DEPENDENCY_GRAPH.postgres.dependents).toEqual([
      'payment-service',
      'inventory-service',
    ]);
  });
});

describe('INC-001 golden fixture verification', () => {
  it('verifies CHANGE-007, LOG-104, METRIC-022 and rejects CHANGE-008 with CAUSAL_ORDER + NOT_RELEVANT', () => {
    const result = verifyInvestigationCitations(inc001Fixture.investigation.citations, {
      incident: inc001Fixture.incident,
      evidenceList: inc001Fixture.evidence,
      rootCauseService: inc001Fixture.investigation.rootCauseService,
    });

    expect(
      result.citations.map((c) => ({
        evidenceId: c.evidenceId,
        verified: c.verified,
        failedRules: c.failedRules,
      })),
    ).toEqual([
      { evidenceId: 'CHANGE-007', verified: true, failedRules: [] },
      { evidenceId: 'LOG-104', verified: true, failedRules: [] },
      { evidenceId: 'METRIC-022', verified: true, failedRules: [] },
      {
        evidenceId: 'CHANGE-008',
        verified: false,
        failedRules: [FAILED_RULES.CAUSAL_ORDER, FAILED_RULES.NOT_RELEVANT],
      },
    ]);
    expect(result.abstention.shouldAbstain).toBe(false);
    expect(result.abstention.fullyValidCauseCount).toBe(3);
  });
});

describe('Rule 1-4b deterministic checks', () => {
  it('Rule 1 (NOT_FOUND): flags fabricated IDs and IDs from another incident', () => {
    const incident = makeIncident();
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'LOG-OTHER-INC',
        incidentId: 'INC-999',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:10'),
        summary: 'wrong incident',
        payload: { level: 'ERROR', message: 'pool' },
      },
    ];

    const fabricated = verifyCitation(
      { evidenceId: 'LOG-9999', role: 'CAUSE', claimText: 'Fabricated log entry' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(fabricated.verified).toBe(false);
    expect(fabricated.failedRules).toEqual([FAILED_RULES.NOT_FOUND]);
    expect(fabricated.metadataValid).toBe(false);
    expect(fabricated.claimSupported).toBe(false);

    const wrongIncident = verifyCitation(
      { evidenceId: 'LOG-OTHER-INC', role: 'CAUSE', claimText: 'Other incident log' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(wrongIncident.verified).toBe(false);
    expect(wrongIncident.failedRules).toEqual([FAILED_RULES.NOT_FOUND]);
  });

  it('Rule 2 (OUT_OF_WINDOW): enforces 60m CHANGE lookback, 5m LOG/METRIC window, and strict detectedAt upper bound', () => {
    const incident = makeIncident();
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'CHANGE-OLD',
        incidentId: 'INC-200',
        type: 'CHANGE',
        service: 'payment-service',
        timestamp: t('09:01:01'),
        summary: 'too old change',
        payload: { key: 'payment.db.pool_max', oldValue: 20, newValue: 10 },
      },
      {
        id: 'LOG-AFTER',
        incidentId: 'INC-200',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:03:31'),
        summary: 'after detectedAt',
        payload: { level: 'ERROR', message: 'Timeout acquiring connection from pool' },
      },
    ];

    const oldChange = verifyCitation(
      { evidenceId: 'CHANGE-OLD', role: 'CAUSE', claimText: 'payment.db.pool_max changed from 20 to 10' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(oldChange.failedRules).toEqual([FAILED_RULES.OUT_OF_WINDOW]);

    const lateLog = verifyCitation(
      { evidenceId: 'LOG-AFTER', role: 'CAUSE', claimText: 'Payment Service connection pool timeout' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(lateLog.failedRules).toEqual([FAILED_RULES.OUT_OF_WINDOW]);
  });

  it('Rule 3 (OFF_TOPOLOGY): rejects non-adjacent CAUSE, allows SYMPTOM in blastRadius + rootCauseService, and rejects CAUSE when rootCauseService is null', () => {
    const incident = makeIncident({ blastRadius: 'order-service, inventory-service' });
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'LOG-INV',
        incidentId: 'INC-200',
        type: 'LOG',
        service: 'inventory-service',
        timestamp: t('10:01:10'),
        summary: 'WARN reservation released',
        payload: { level: 'WARN', message: 'reservation released' },
      },
      {
        id: 'LOG-ORD',
        incidentId: 'INC-200',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:12'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed: payment-service 503' },
      },
    ];

    // inventory-service is not directly connected to payment-service -> CAUSE fails OFF_TOPOLOGY
    const invCause = verifyCitation(
      { evidenceId: 'LOG-INV', role: 'CAUSE', claimText: 'Inventory Service released reservations' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(invCause.verified).toBe(false);
    expect(invCause.failedRules).toEqual([FAILED_RULES.OFF_TOPOLOGY]);

    // inventory-service in blastRadius -> SYMPTOM passes
    const invSymptom = verifyCitation(
      { evidenceId: 'LOG-INV', role: 'SYMPTOM', claimText: 'Inventory Service released reservations' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(invSymptom.verified).toBe(true);
    expect(invSymptom.failedRules).toEqual([]);

    // rootCauseService (payment-service) allowed for SYMPTOM even when blastRadius omits it
    const rootSymptom = verifyCitation(
      { evidenceId: 'LOG-104', role: 'SYMPTOM', claimText: 'Payment Service logged connection pool timeout' },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(rootSymptom.verified).toBe(true);

    // CAUSE fails OFF_TOPOLOGY when rootCauseService is null
    const nullRootCause = verifyCitation(
      { evidenceId: 'LOG-ORD', role: 'CAUSE', claimText: 'Order Service checkout failed' },
      { incident, evidenceList, rootCauseService: null },
    );
    expect(nullRootCause.failedRules).toEqual([FAILED_RULES.OFF_TOPOLOGY]);

    // postgres is a direct dependency of payment-service -> CAUSE passes Rule 3
    const pgEvidence = [
      ...evidenceList,
      {
        id: 'LOG-PG',
        incidentId: 'INC-200',
        type: 'LOG',
        service: 'postgres',
        timestamp: t('10:01:03'),
        summary: 'ERROR max_connections reached',
        payload: { level: 'ERROR', message: 'connection limit reached' },
      },
    ];
    const pgCause = verifyCitation(
      { evidenceId: 'LOG-PG', role: 'CAUSE', claimText: 'PostgreSQL connection limit reached' },
      { incident, evidenceList: pgEvidence, rootCauseService: 'payment-service' },
    );
    expect(pgCause.verified).toBe(true);
    expect(pgCause.failedRules).toEqual([]);
  });

  it('Rule 4a (CAUSAL_ORDER): requires ERROR log on rootCauseService (no metric substitution) and applies to all CHANGE roles', () => {
    const incident = makeIncident({ blastRadius: 'order-service, payment-service' });

    // Metric-only rootCauseService (no ERROR log on payment-service)
    const metricOnlyEvidence = [
      {
        id: 'CHANGE-007',
        incidentId: 'INC-200',
        type: 'CHANGE',
        service: 'payment-service',
        timestamp: t('10:00:00'),
        summary: 'payment.db.pool_max changed from 20 to 2',
        payload: { key: 'payment.db.pool_max', oldValue: 20, newValue: 2 },
      },
      {
        id: 'METRIC-022',
        incidentId: 'INC-200',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:05'),
        summary: 'db_pool_utilization reached 100%',
        payload: { metric: 'db_pool_utilization', value: 100, threshold: 95 },
      },
      {
        id: 'LOG-ORD-ERR',
        incidentId: 'INC-200',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:10'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed' },
      },
    ];

    const changeWithoutRootError = verifyCitation(
      {
        evidenceId: 'CHANGE-007',
        role: 'CAUSE',
        claimText: 'payment.db.pool_max changed from 20 to 2',
      },
      { incident, evidenceList: metricOnlyEvidence, rootCauseService: 'payment-service' },
    );
    expect(changeWithoutRootError.verified).toBe(false);
    expect(changeWithoutRootError.failedRules).toEqual([FAILED_RULES.CAUSAL_ORDER]);

    // CHANGE cited as SYMPTOM after first error also fails CAUSAL_ORDER
    const evidenceWithLateChange = [
      ...makePoolEvidence(),
      {
        id: 'CHANGE-LATE-SYMPTOM',
        incidentId: 'INC-200',
        type: 'CHANGE',
        service: 'payment-service',
        timestamp: t('10:02:00'),
        summary: 'payment.db.pool_max changed',
        payload: { key: 'payment.db.pool_max', oldValue: 2, newValue: 4 },
      },
    ];

    const lateChangeSymptom = verifyCitation(
      {
        evidenceId: 'CHANGE-LATE-SYMPTOM',
        role: 'SYMPTOM',
        claimText: 'payment.db.pool_max changed from 2 to 4',
      },
      { incident, evidenceList: evidenceWithLateChange, rootCauseService: 'payment-service' },
    );
    expect(lateChangeSymptom.verified).toBe(false);
    expect(lateChangeSymptom.failedRules).toEqual([FAILED_RULES.CAUSAL_ORDER]);
  });

  it('Rule 4b (NOT_RELEVANT): applies only to CHANGE citations and catches unrelated earlier changes', () => {
    const incident = makeIncident();
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'CHANGE-EARLY-UNRELATED',
        incidentId: 'INC-200',
        type: 'CHANGE',
        service: 'order-service',
        timestamp: t('09:50:00'),
        summary: 'enable_promo_banner changed from false to true',
        payload: { key: 'enable_promo_banner', oldValue: false, newValue: true },
      },
      {
        id: 'CHANGE-TIMEOUT',
        incidentId: 'INC-200',
        type: 'CHANGE',
        service: 'order-service',
        timestamp: t('09:55:00'),
        summary: 'order.http.timeout_ms changed from 8000 to 500',
        payload: { key: 'order.http.timeout_ms', oldValue: 8000, newValue: 500 },
      },
      {
        id: 'LOG-TIMEOUT',
        incidentId: 'INC-200',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:10'),
        summary: 'ERROR upstream timeout',
        payload: { level: 'ERROR', message: 'checkout failed: payment-service timeout' },
      },
    ];

    // Earlier unrelated feature flag passes CAUSAL_ORDER but fails NOT_RELEVANT
    const earlyUnrelated = verifyCitation(
      {
        evidenceId: 'CHANGE-EARLY-UNRELATED',
        role: 'CAUSE',
        claimText: 'enable_promo_banner changed from false to true',
      },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(earlyUnrelated.verified).toBe(false);
    expect(earlyUnrelated.failedRules).toEqual([FAILED_RULES.NOT_RELEVANT]);

    // order.http.timeout_ms matches *.http.timeout_* when timeout error signature exists
    const timeoutChange = verifyCitation(
      {
        evidenceId: 'CHANGE-TIMEOUT',
        role: 'CAUSE',
        claimText: 'order.http.timeout_ms changed from 8000 to 500',
      },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(timeoutChange.verified).toBe(true);
    expect(timeoutChange.failedRules).toEqual([]);
  });

  it('records multiple simultaneous rule failures without short-circuiting', () => {
    const incident = makeIncident();
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'CHANGE-MULTI-FAIL',
        incidentId: 'INC-200',
        type: 'CHANGE',
        service: 'inventory-service',
        timestamp: t('10:05:00'),
        summary: 'enable_stock_alerts changed',
        payload: { key: 'enable_stock_alerts', oldValue: false, newValue: true },
      },
    ];

    const res = verifyCitation(
      {
        evidenceId: 'CHANGE-MULTI-FAIL',
        role: 'CAUSE',
        claimText: 'enable_stock_alerts changed from false to true',
      },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );

    expect(res.verified).toBe(false);
    expect(res.failedRules).toEqual([
      FAILED_RULES.OUT_OF_WINDOW,
      FAILED_RULES.OFF_TOPOLOGY,
      FAILED_RULES.CAUSAL_ORDER,
      FAILED_RULES.NOT_RELEVANT,
    ]);
  });
});

describe('Claim-to-evidence support validation (separate from metadataValid)', () => {
  it('rejects a CPU metric supporting a DB connection-pool claim while preserving metadataValid', () => {
    const incident = makeIncident();
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'METRIC-CPU',
        incidentId: 'INC-200',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:06'),
        summary: 'cpu_utilization reached 92%',
        payload: { metric: 'cpu_utilization', unit: 'percent', value: 92, threshold: 90 },
      },
    ];

    const res = verifyCitation(
      {
        evidenceId: 'METRIC-CPU',
        role: 'CAUSE',
        claimText: 'Database connection pool utilization saturated at 100%',
      },
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );

    // Metadata rules pass (in window, on rootCauseService, not a CHANGE), but claim support fails!
    expect(res.metadataValid).toBe(true);
    expect(res.verified).toBe(true);
    expect(res.failedRules).toEqual([]);
    expect(res.claimSupported).toBe(false);
    expect(res.supportReason).toContain('cpu_utilization');
  });

  it('catches service mismatch, config value mismatch, and metric value contradiction', () => {
    const [change, , metric] = makePoolEvidence();

    const svcMismatch = validateClaimSupport(
      { role: 'CAUSE', claimText: 'Order Service reduced pool size' },
      change,
    );
    expect(svcMismatch.claimSupported).toBe(false);

    const valMismatch = validateClaimSupport(
      { role: 'CAUSE', claimText: 'payment.db.pool_max changed from 20 to 5' },
      change,
    );
    expect(valMismatch.claimSupported).toBe(false);

    const metricValMismatch = validateClaimSupport(
      { role: 'CAUSE', claimText: 'db_pool_utilization reached 45%' },
      metric,
    );
    expect(metricValMismatch.claimSupported).toBe(false);
  });

  it('enforces T2 and T3 counting only CAUSE citations passing both metadataValid and claimSupported', () => {
    const incident = makeIncident();
    const evidenceList = [
      ...makePoolEvidence(),
      {
        id: 'METRIC-CPU',
        incidentId: 'INC-200',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:06'),
        summary: 'cpu_utilization reached 92%',
        payload: { metric: 'cpu_utilization', unit: 'percent', value: 92, threshold: 90 },
      },
    ];

    // Case 1: Only LOG-104 (valid+supported) + METRIC-CPU (metadataValid=true, claimSupported=false) -> T3 fires!
    const singleSupportedType = verifyInvestigationCitations(
      [
        {
          evidenceId: 'LOG-104',
          role: 'CAUSE',
          claimText: 'Payment Service logged connection acquisition timeout',
        },
        {
          evidenceId: 'METRIC-CPU',
          role: 'CAUSE',
          claimText: 'Database connection pool utilization reached 100%',
        },
      ],
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );

    expect(singleSupportedType.citations[1].verified).toBe(true);
    expect(singleSupportedType.detailed[1].claimSupported).toBe(false);
    expect(singleSupportedType.abstention.shouldAbstain).toBe(true);
    expect(singleSupportedType.abstention.triggers).toEqual(['T3']);
    expect(singleSupportedType.abstention.fullyValidCauseCount).toBe(1);
    expect(singleSupportedType.abstention.supportIssues).toHaveLength(1);

    // Case 2: Only unsupported CPU metric CAUSE -> T2 fires!
    const zeroSupportedCauses = verifyInvestigationCitations(
      [
        {
          evidenceId: 'METRIC-CPU',
          role: 'CAUSE',
          claimText: 'Database connection pool utilization saturated',
        },
      ],
      { incident, evidenceList, rootCauseService: 'payment-service' },
    );
    expect(zeroSupportedCauses.abstention.shouldAbstain).toBe(true);
    expect(zeroSupportedCauses.abstention.triggers).toEqual(['T2']);

    // Case 3: No ERROR log and no breaching metric in window -> T1 + T2 fire!
    const silent = verifyInvestigationCitations(
      [],
      {
        incident,
        evidenceList: [
          {
            id: 'METRIC-BELOW',
            incidentId: 'INC-200',
            type: 'METRIC',
            service: 'payment-service',
            timestamp: t('10:01:05'),
            summary: 'db_pool_utilization 50%',
            payload: { metric: 'db_pool_utilization', value: 50, threshold: 95 },
          },
        ],
        rootCauseService: null,
      },
    );
    expect(silent.abstention.shouldAbstain).toBe(true);
    expect(silent.abstention.triggers).toEqual(['T1', 'T2']);
  });
});
