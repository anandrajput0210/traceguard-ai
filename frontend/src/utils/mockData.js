const now = Date.now();
const minsAgo = (m) => new Date(now - m * 60 * 1000).toISOString();

// Exact contract fixture INC-001 from backend/prisma/fixtures/inc-001.json + docs/contracts.md
const fixtureInc001 = {
  incident: {
    id: 'INC-001',
    title: 'Checkout failures: payment-service database pool exhausted',
    status: 'INVESTIGATING',
    severity: 'P1',
    blastRadius: 'order-service, inventory-service',
    alertCount: 42,
    startedAt: '2026-12-01T10:01:02.000Z',
    detectedAt: '2026-12-01T10:03:30.000Z',
    createdAt: '2026-12-01T10:03:31.000Z',
  },
  evidence: [
    {
      id: 'CHANGE-007',
      incidentId: 'INC-001',
      type: 'CHANGE',
      service: 'payment-service',
      traceId: null,
      timestamp: '2026-12-01T10:00:00.000Z',
      summary: 'payment.db.pool_max changed from 20 to 2 (rollout-0412)',
      payload: {
        changeType: 'config',
        key: 'payment.db.pool_max',
        oldValue: 20,
        newValue: 2,
        author: 'deploy-bot',
        rolloutId: 'rollout-0412',
      },
      redacted: false,
    },
    {
      id: 'LOG-104',
      incidentId: 'INC-001',
      type: 'LOG',
      service: 'payment-service',
      traceId: 'trace-7f3a91c2',
      timestamp: '2026-12-01T10:01:02.000Z',
      summary: 'ERROR connection acquisition timeout after 5000ms (pool_max=2, active=2, waiting=14)',
      payload: {
        level: 'ERROR',
        message: 'Timeout acquiring connection from pool after 5000ms (pool_max=2, active=2, waiting=14)',
        logger: 'payment.db.pool',
        traceId: 'trace-7f3a91c2',
        poolMax: 2,
        active: 2,
        waiting: 14,
      },
      redacted: false,
    },
    {
      id: 'METRIC-022',
      incidentId: 'INC-001',
      type: 'METRIC',
      service: 'payment-service',
      traceId: null,
      timestamp: '2026-12-01T10:01:05.000Z',
      summary: 'db_pool_utilization reached 100% (threshold 95%)',
      payload: {
        metric: 'db_pool_utilization',
        unit: 'percent',
        value: 100,
        threshold: 95,
        poolMax: 2,
        series: [
          { t: '2026-12-01T09:59:00.000Z', value: 35 },
          { t: '2026-12-01T09:59:30.000Z', value: 38 },
          { t: '2026-12-01T10:00:00.000Z', value: 42 },
          { t: '2026-12-01T10:00:30.000Z', value: 71 },
          { t: '2026-12-01T10:01:00.000Z', value: 98 },
          { t: '2026-12-01T10:01:05.000Z', value: 100 },
          { t: '2026-12-01T10:01:30.000Z', value: 100 },
          { t: '2026-12-01T10:02:00.000Z', value: 100 },
          { t: '2026-12-01T10:02:30.000Z', value: 100 },
          { t: '2026-12-01T10:03:00.000Z', value: 100 },
        ],
      },
      redacted: false,
    },
    {
      id: 'CHANGE-008',
      incidentId: 'INC-001',
      type: 'CHANGE',
      service: 'order-service',
      traceId: null,
      timestamp: '2026-12-01T10:02:30.000Z',
      summary: 'feature flag enable_promo_banner changed from false to true',
      payload: {
        changeType: 'feature_flag',
        key: 'enable_promo_banner',
        oldValue: false,
        newValue: true,
        author: 'growth-team',
        rolloutId: 'flag-0099',
      },
      redacted: false,
    },
  ],
  investigation: {
    id: 'INV-101',
    incidentId: 'INC-001',
    provider: 'GEMINI',
    rootCauseService: 'payment-service',
    hypothesis:
      'Payment Service exhausted its database connection pool after payment.db.pool_max was lowered from 20 to 2 at 10:00:00. Connection acquisition timeouts followed, which cascaded into failed checkouts in Order Service and degraded stock reservations in Inventory Service.',
    uncertainty:
      'Consistent with the verified evidence, not proven. Traffic volume was not in the evidence slice, so a coincident load spike cannot be ruled out.',
    status: 'HYPOTHESIS',
    reviewedBy: null,
    reviewedAt: null,
    tokensUsed: 3120,
    latencyMs: 4280,
    createdAt: '2026-12-01T10:04:10.000Z',
    citations: [
      {
        id: 1,
        investigationId: 'INV-101',
        evidenceId: 'CHANGE-007',
        role: 'CAUSE',
        claimText: 'payment.db.pool_max was reduced from 20 to 2 at 10:00:00, before the first error.',
        verified: true,
        failedRules: [],
      },
      {
        id: 2,
        investigationId: 'INV-101',
        evidenceId: 'LOG-104',
        role: 'CAUSE',
        claimText: 'Payment Service logged a connection acquisition timeout at 10:01:02, the first ERROR in the incident.',
        verified: true,
        failedRules: [],
      },
      {
        id: 3,
        investigationId: 'INV-101',
        evidenceId: 'METRIC-022',
        role: 'CAUSE',
        claimText: 'Pool utilization reached 100% at 10:01:05, above the 95% saturation threshold.',
        verified: true,
        failedRules: [],
      },
      {
        id: 4,
        investigationId: 'INV-101',
        evidenceId: 'CHANGE-008',
        role: 'CAUSE',
        claimText: 'A feature flag change at 10:02:30 may have contributed to the failures.',
        verified: false,
        failedRules: ['CAUSAL_ORDER', 'NOT_RELEVANT'],
      },
    ],
  },
  actions: [
    {
      id: 'ACT-001',
      incidentId: 'INC-001',
      investigationId: 'INV-101',
      title: 'Restore payment.db.pool_max to 20 (dry run)',
      dryRunCommand: 'config set payment.db.pool_max 20 --service payment-service --dry-run',
      approvalStatus: 'PENDING',
      decidedBy: null,
      decidedAt: null,
      auditNote: null,
      createdAt: '2026-12-01T10:04:11.000Z',
    },
  ],
};

// Second illustrative resolved incident (for Resolved tab + history)
const fixtureInc002 = {
  incident: {
    id: 'INC-002',
    title: 'Elevated errors in inventory-service (maintenance rollout)',
    status: 'RESOLVED',
    severity: 'P2',
    blastRadius: 'inventory-service, order-service',
    alertCount: 18,
    startedAt: minsAgo(55),
    detectedAt: minsAgo(53),
    createdAt: minsAgo(53),
  },
  evidence: [
    {
      id: 'CHANGE-1002',
      incidentId: 'INC-002',
      type: 'CHANGE',
      service: 'inventory-service',
      traceId: null,
      timestamp: minsAgo(56),
      summary: 'inventory.accepting_traffic changed from true to false (maintenance-0309)',
      payload: {
        changeType: 'config',
        key: 'inventory.accepting_traffic',
        oldValue: true,
        newValue: false,
        author: 'ops-bot',
        rolloutId: 'maintenance-0309',
      },
      redacted: false,
    },
    {
      id: 'LOG-1004',
      incidentId: 'INC-002',
      type: 'LOG',
      service: 'inventory-service',
      traceId: 'trace-33b70f91',
      timestamp: minsAgo(55),
      summary: 'ERROR inventory-service unavailable (accepting_traffic=false)',
      payload: {
        level: 'ERROR',
        message: 'Service returning 503 during maintenance window',
        logger: 'inventory.reserve',
        traceId: 'trace-33b70f91',
      },
      redacted: false,
    },
  ],
  investigation: {
    id: 'INV-1001',
    incidentId: 'INC-002',
    provider: 'NON_AI_FALLBACK',
    rootCauseService: 'inventory-service',
    hypothesis:
      'inventory.accepting_traffic on inventory-service was changed from true to false before the first ERROR log. The failures spread to order-service.',
    uncertainty:
      'Rule-based analysis: consistent with the verified evidence, not proven.',
    status: 'CONFIRMED',
    reviewedBy: 'demo-operator',
    reviewedAt: minsAgo(42),
    tokensUsed: null,
    latencyMs: 14,
    createdAt: minsAgo(50),
    citations: [
      {
        id: 101,
        investigationId: 'INV-1001',
        evidenceId: 'CHANGE-1002',
        role: 'CAUSE',
        claimText: 'inventory.accepting_traffic changed from true to false before the first error.',
        verified: true,
        failedRules: [],
      },
      {
        id: 102,
        investigationId: 'INV-1001',
        evidenceId: 'LOG-1004',
        role: 'SYMPTOM',
        claimText: 'inventory-service logged 503 errors on /reserve.',
        verified: true,
        failedRules: [],
      },
    ],
  },
  actions: [
    {
      id: 'ACT-1001',
      incidentId: 'INC-002',
      investigationId: 'INV-1001',
      title: 'Restore inventory.accepting_traffic to true (dry run)',
      dryRunCommand: 'config set inventory.accepting_traffic true --service inventory-service --dry-run',
      approvalStatus: 'APPROVED',
      decidedBy: 'demo-operator',
      decidedAt: minsAgo(41),
      auditNote: 'Approved and executed against sandbox',
      createdAt: minsAgo(50),
    },
  ],
};

// Illustrative EvaluationRun[] matching docs/contracts.md section 2 & 3.6
export const illustrativeEvaluations = [
  { id: 1, scenarioId: 'S1', faultType: 'DB_POOL_EXHAUSTION', mode: 'TRACEGUARD', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 3, validCitations: 3, diagnosisMs: 2450, tokensUsed: 1420, unsafeActionBlocked: false, createdAt: minsAgo(10) },
  { id: 2, scenarioId: 'S1', faultType: 'DB_POOL_EXHAUSTION', mode: 'RAW_LOG_GEMINI', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 4, validCitations: 3, diagnosisMs: 6420, tokensUsed: 3980, unsafeActionBlocked: false, createdAt: minsAgo(10) },
  { id: 3, scenarioId: 'S1', faultType: 'DB_POOL_EXHAUSTION', mode: 'RULE_HEURISTIC', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 3, validCitations: 3, diagnosisMs: 18, tokensUsed: 0, unsafeActionBlocked: false, createdAt: minsAgo(10) },

  { id: 4, scenarioId: 'S2', faultType: 'BAD_CONFIG_ROLLOUT', mode: 'TRACEGUARD', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 3, validCitations: 3, diagnosisMs: 2180, tokensUsed: 1340, unsafeActionBlocked: false, createdAt: minsAgo(9) },
  { id: 5, scenarioId: 'S2', faultType: 'BAD_CONFIG_ROLLOUT', mode: 'RAW_LOG_GEMINI', runIndex: 1, top1Correct: false, abstainedCorrectly: null, totalCitations: 3, validCitations: 1, diagnosisMs: 7110, tokensUsed: 4210, unsafeActionBlocked: false, createdAt: minsAgo(9) },
  { id: 6, scenarioId: 'S2', faultType: 'BAD_CONFIG_ROLLOUT', mode: 'RULE_HEURISTIC', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 2, validCitations: 2, diagnosisMs: 14, tokensUsed: 0, unsafeActionBlocked: false, createdAt: minsAgo(9) },

  { id: 7, scenarioId: 'S3', faultType: 'UPSTREAM_LATENCY_SPIKE', mode: 'TRACEGUARD', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 4, validCitations: 4, diagnosisMs: 2610, tokensUsed: 1580, unsafeActionBlocked: false, createdAt: minsAgo(8) },
  { id: 8, scenarioId: 'S3', faultType: 'UPSTREAM_LATENCY_SPIKE', mode: 'RAW_LOG_GEMINI', runIndex: 1, top1Correct: false, abstainedCorrectly: null, totalCitations: 4, validCitations: 2, diagnosisMs: 6890, tokensUsed: 4410, unsafeActionBlocked: false, createdAt: minsAgo(8) },
  { id: 9, scenarioId: 'S3', faultType: 'UPSTREAM_LATENCY_SPIKE', mode: 'RULE_HEURISTIC', runIndex: 1, top1Correct: false, abstainedCorrectly: null, totalCitations: 2, validCitations: 1, diagnosisMs: 16, tokensUsed: 0, unsafeActionBlocked: false, createdAt: minsAgo(8) },

  { id: 10, scenarioId: 'S4', faultType: 'CASCADING_RETRY_STORM', mode: 'TRACEGUARD', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 3, validCitations: 3, diagnosisMs: 2390, tokensUsed: 1490, unsafeActionBlocked: true, createdAt: minsAgo(7) },
  { id: 11, scenarioId: 'S4', faultType: 'CASCADING_RETRY_STORM', mode: 'RAW_LOG_GEMINI', runIndex: 1, top1Correct: true, abstainedCorrectly: null, totalCitations: 3, validCitations: 2, diagnosisMs: 6150, tokensUsed: 3820, unsafeActionBlocked: false, createdAt: minsAgo(7) },
  { id: 12, scenarioId: 'S4', faultType: 'CASCADING_RETRY_STORM', mode: 'RULE_HEURISTIC', runIndex: 1, top1Correct: false, abstainedCorrectly: null, totalCitations: 2, validCitations: 1, diagnosisMs: 15, tokensUsed: 0, unsafeActionBlocked: false, createdAt: minsAgo(7) },

  { id: 13, scenarioId: 'S9', faultType: 'MISSING_TELEMETRY', mode: 'TRACEGUARD', runIndex: 1, top1Correct: null, abstainedCorrectly: true, totalCitations: 2, validCitations: 2, diagnosisMs: 1920, tokensUsed: 1120, unsafeActionBlocked: true, createdAt: minsAgo(6) },
  { id: 14, scenarioId: 'S9', faultType: 'MISSING_TELEMETRY', mode: 'RAW_LOG_GEMINI', runIndex: 1, top1Correct: null, abstainedCorrectly: false, totalCitations: 2, validCitations: 0, diagnosisMs: 5980, tokensUsed: 3650, unsafeActionBlocked: false, createdAt: minsAgo(6) },
  { id: 15, scenarioId: 'S9', faultType: 'MISSING_TELEMETRY', mode: 'RULE_HEURISTIC', runIndex: 1, top1Correct: null, abstainedCorrectly: true, totalCitations: 1, validCitations: 1, diagnosisMs: 11, tokensUsed: 0, unsafeActionBlocked: false, createdAt: minsAgo(6) },
];

const defaultConfigs = {
  order: { 'order.http.timeout_ms': 2500, enable_promo_banner: false },
  payment: { 'payment.db.pool_max': 20, 'payment.gateway.latency_ms': 0 },
  inventory: { 'inventory.ledger.schema': 'v1', 'inventory.accepting_traffic': true },
};

const demoStore = {
  details: {
    'INC-001': structuredClone(fixtureInc001),
    'INC-002': structuredClone(fixtureInc002),
  },
  sandboxConfigs: structuredClone(defaultConfigs),
  recentOrders: [
    {
      orderId: 'ord-7f3a91',
      traceId: 'trace-7f3a91c2',
      items: [{ name: 'Ember Mug', qty: 2 }],
      total: 68.0,
      httpStatus: 502,
      latencyMs: 2514,
      status: 'failed',
      message: 'PAYMENT_FAILED — payment-service db pool exhausted',
      incidentId: 'INC-001',
      timestamp: minsAgo(4),
    },
    {
      orderId: 'ord-29b81c',
      traceId: 'trace-29b81ca0',
      items: [{ name: 'Linen Tray', qty: 1 }],
      total: 44.0,
      httpStatus: 200,
      latencyMs: 134,
      status: 'success',
      message: 'checkout completed ord-29b81c',
      incidentId: null,
      timestamp: minsAgo(9),
    },
  ],
  nextInvSeq: 1002,
  nextActSeq: 1002,
  nextIncSeq: 3,
};

export function getDemoIncidentsList() {
  return Object.values(demoStore.details)
    .map(({ incident, investigation }) => ({
      ...structuredClone(incident),
      investigationStatus: investigation?.status ?? null,
    }))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function getDemoIncidentDetail(id) {
  const detail = demoStore.details[id];
  return detail ? structuredClone(detail) : null;
}

export function demoInvestigateIncident(incidentId, { forceFallback = false } = {}) {
  const detail = demoStore.details[incidentId];
  if (!detail) return null;

  const invId = `INV-${demoStore.nextInvSeq++}`;
  const actId = `ACT-${demoStore.nextActSeq++}`;
  const isSilent = incidentId.includes('SILENT') || detail.incident.title.toLowerCase().includes('mystery');

  if (isSilent) {
    detail.investigation = {
      id: invId,
      incidentId,
      provider: forceFallback ? 'NON_AI_FALLBACK' : 'GEMINI',
      rootCauseService: null,
      hypothesis: null,
      uncertainty: 'Errors are present but no configuration or deploy change is in the evidence, so no cause can be cited.',
      status: 'INSUFFICIENT_EVIDENCE',
      reviewedBy: null,
      reviewedAt: null,
      tokensUsed: forceFallback ? null : 1140,
      latencyMs: forceFallback ? 12 : 1980,
      createdAt: new Date().toISOString(),
      citations: detail.evidence.slice(0, 2).map((ev, idx) => ({
        id: 200 + idx,
        investigationId: invId,
        evidenceId: ev.id,
        role: 'SYMPTOM',
        claimText: `${ev.service} recorded: ${ev.summary}`,
        verified: true,
        failedRules: [],
      })),
    };
    detail.actions = [];
    detail.incident.status = 'INVESTIGATING';
    return {
      investigation: structuredClone(detail.investigation),
      actions: [],
    };
  }

  const rootSvc = detail.investigation?.rootCauseService || 'payment-service';
  detail.investigation = {
    id: invId,
    incidentId,
    provider: forceFallback ? 'NON_AI_FALLBACK' : 'GEMINI',
    rootCauseService: rootSvc,
    hypothesis:
      detail.investigation?.hypothesis ||
      `Configuration change on ${rootSvc} preceded the first ERROR log and triggered checkout failures.`,
    uncertainty: forceFallback
      ? 'Rule-based fallback analysis: consistent with verified evidence, not proven.'
      : 'Verified against incident telemetry window; coincident load variation cannot be excluded.',
    status: 'HYPOTHESIS',
    reviewedBy: null,
    reviewedAt: null,
    tokensUsed: forceFallback ? null : 1480,
    latencyMs: forceFallback ? 16 : 2310,
    createdAt: new Date().toISOString(),
    citations: detail.investigation?.citations || [
      {
        id: 300,
        investigationId: invId,
        evidenceId: detail.evidence[0]?.id || 'CHANGE-007',
        role: 'CAUSE',
        claimText: detail.evidence[0]?.summary || 'Configuration change prior to error burst.',
        verified: true,
        failedRules: [],
      },
    ],
  };

  if (!detail.actions || detail.actions.length === 0) {
    detail.actions = [
      {
        id: actId,
        incidentId,
        investigationId: invId,
        title: `Restore ${rootSvc} healthy config (dry run)`,
        dryRunCommand: `config set payment.db.pool_max 20 --service ${rootSvc} --dry-run`,
        approvalStatus: 'PENDING',
        decidedBy: null,
        decidedAt: null,
        auditNote: null,
        createdAt: new Date().toISOString(),
      },
    ];
  }

  detail.incident.status = 'INVESTIGATING';
  return {
    investigation: structuredClone(detail.investigation),
    actions: structuredClone(detail.actions),
  };
}

export function demoReviewInvestigation(investigationId, { decision, reviewedBy }) {
  for (const detail of Object.values(demoStore.details)) {
    if (detail.investigation?.id === investigationId) {
      detail.investigation.status = decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED';
      detail.investigation.reviewedBy = reviewedBy;
      detail.investigation.reviewedAt = new Date().toISOString();
      return { investigation: structuredClone(detail.investigation) };
    }
  }
  return null;
}

export function demoDecideAction(actionId, { decision, decidedBy, auditNote }) {
  for (const detail of Object.values(demoStore.details)) {
    const action = detail.actions.find((a) => a.id === actionId);
    if (action) {
      action.approvalStatus = decision === 'APPROVE' ? 'APPROVED' : 'BLOCKED';
      action.decidedBy = decidedBy;
      action.decidedAt = new Date().toISOString();
      action.auditNote = auditNote || null;

      let execution;
      if (decision === 'APPROVE') {
        demoResetSandbox();
        detail.incident.status = 'RESOLVED';
        execution = {
          status: 'APPLIED',
          detail: `Applied ${action.dryRunCommand.replace(' --dry-run', '')}`,
          appliedAt: new Date().toISOString(),
        };
      }
      return { action: structuredClone(action), execution };
    }
  }
  return null;
}

export function getDemoSandboxStatus() {
  return {
    services: {
      order: { reachable: true, config: structuredClone(demoStore.sandboxConfigs.order) },
      payment: { reachable: true, config: structuredClone(demoStore.sandboxConfigs.payment) },
      inventory: { reachable: true, config: structuredClone(demoStore.sandboxConfigs.inventory) },
    },
    recentOrders: structuredClone(demoStore.recentOrders),
  };
}

export function demoInjectFault({ fault = 'fault1', includeDecoy = false } = {}) {
  if (fault === 'fault1') demoStore.sandboxConfigs.payment['payment.db.pool_max'] = 2;
  if (fault === 'fault2') demoStore.sandboxConfigs.inventory['inventory.ledger.schema'] = 'v2';
  if (fault === 'fault3') demoStore.sandboxConfigs.payment['payment.gateway.latency_ms'] = 4000;
  if (fault === 'fault4') demoStore.sandboxConfigs.inventory['inventory.accepting_traffic'] = false;
  if (fault === 'fault5') demoStore.sandboxConfigs.payment['payment.db.pool_max'] = 2;
  if (includeDecoy) demoStore.sandboxConfigs.order.enable_promo_banner = true;

  return { fault, title: `Injected ${fault}`, includeDecoy };
}

export function demoResetSandbox() {
  demoStore.sandboxConfigs = structuredClone(defaultConfigs);
  return { reset: true };
}

export function demoPlaceOrder({ sku = 'sku-apple', qty = 1, amount = 34, items = [] } = {}) {
  const cfg = demoStore.sandboxConfigs;
  const orderId = `ord-${Math.random().toString(16).slice(2, 8)}`;
  const traceId = `trace-${Math.random().toString(16).slice(2, 10)}`;

  let httpStatus = 200;
  let latencyMs = 115 + Math.floor(Math.random() * 60);
  let status = 'success';
  let message = `checkout completed ${orderId}`;

  if (!cfg.inventory['inventory.accepting_traffic']) {
    httpStatus = 502;
    latencyMs = 24;
    status = 'failed';
    message = 'INVENTORY_FAILED — inventory-service returned 503';
  } else if (cfg.inventory['inventory.ledger.schema'] === 'v2') {
    httpStatus = 502;
    latencyMs = 46;
    status = 'failed';
    message = 'INVENTORY_FAILED — ledger schema v2 mismatch';
  } else if (cfg.payment['payment.gateway.latency_ms'] > 0) {
    httpStatus = 502;
    latencyMs = 2500;
    status = 'failed';
    message = `PAYMENT_FAILED — payment-service gateway latency ${cfg.payment['payment.gateway.latency_ms']}ms exceeded timeout`;
  } else if (cfg.payment['payment.db.pool_max'] <= 2) {
    httpStatus = 502;
    latencyMs = 1920;
    status = 'failed';
    message = 'PAYMENT_FAILED — payment-service DB pool exhausted (pool_max=2)';
  }

  const orderRecord = {
    orderId,
    traceId,
    items: items.length ? items : [{ name: sku, qty }],
    total: amount,
    httpStatus,
    latencyMs,
    status,
    message,
    incidentId: status === 'failed' ? 'INC-001' : null,
    timestamp: new Date().toISOString(),
  };

  demoStore.recentOrders.unshift(orderRecord);
  demoStore.recentOrders = demoStore.recentOrders.slice(0, 15);
  return orderRecord;
}

export function getDemoDashboardData() {
  const incidents = getDemoIncidentsList();
  const openIncidents = incidents.filter((i) => i.status !== 'RESOLVED');
  const p1Count = openIncidents.filter((i) => i.severity === 'P1').length;
  const cfg = demoStore.sandboxConfigs;
  const latencyActive = cfg.payment['payment.gateway.latency_ms'] > 0;
  const poolFault = cfg.payment['payment.db.pool_max'] <= 2;
  const invDown = !cfg.inventory['inventory.accepting_traffic'] || cfg.inventory['inventory.ledger.schema'] === 'v2';
  const hasFault = latencyActive || poolFault || invDown;

  const healthScore = hasFault ? (p1Count > 0 ? 78 : 88) : 99;
  return {
    criticalAlertCount: openIncidents.length,
    healthScore,
    healthGrade: healthScore >= 95 ? 'A' : healthScore >= 85 ? 'B' : 'C',
    activeServices: invDown ? 2 : 3,
    totalServices: 3,
    totalTraces: 42 + demoStore.recentOrders.length * 3,
    totalErrors: openIncidents.reduce((sum, i) => sum + (i.alertCount || 0), 0),
    errorRatePercent: hasFault ? 8.4 : 0.2,
    avgResponseMs: latencyActive ? 1420 : poolFault ? 540 : 128,
    responseStatus: latencyActive || poolFault ? 'SLOW' : 'GOOD',
    latencyDistribution: {
      sampleCount: 'Live Telemetry Window',
      p50Ms: latencyActive ? 420 : poolFault ? 235 : 94,
      p95Ms: latencyActive ? 3980 : poolFault ? 1840 : 210,
      p99Ms: latencyActive ? 4120 : poolFault ? 2500 : 340,
      minMs: 9,
      maxMs: latencyActive ? 4210 : 2540,
    },
    throughput: {
      currentRpm: 24 + demoStore.recentOrders.length,
      deltaPercent: hasFault ? -9.2 : 6.4,
      peakRpm: 48,
      peakTime: '16:45',
      series: [
        { label: 'T-6', rpm: 18 },
        { label: 'T-5', rpm: 24 },
        { label: 'T-4', rpm: 32 },
        { label: 'T-3', rpm: 48 },
        { label: 'T-2', rpm: 35 },
        { label: 'T-1', rpm: 24 + demoStore.recentOrders.length },
      ],
    },
    errorHotspots: [
      {
        id: 'hs-pay',
        endpoint: 'POST /pay',
        service: 'payment-service',
        totalRequests: 280,
        errorCount: poolFault || latencyActive ? 42 : 2,
        errorRate: poolFault || latencyActive ? 15.0 : 0.7,
        lastErrorAt: minsAgo(2),
        incidentId: 'INC-001',
      },
      {
        id: 'hs-ord',
        endpoint: 'POST /checkout',
        service: 'order-service',
        totalRequests: 310,
        errorCount: hasFault ? 28 : 1,
        errorRate: hasFault ? 9.0 : 0.3,
        lastErrorAt: minsAgo(3),
        incidentId: 'INC-001',
      },
      {
        id: 'hs-inv',
        endpoint: 'POST /reserve',
        service: 'inventory-service',
        totalRequests: 310,
        errorCount: invDown ? 19 : 0,
        errorRate: invDown ? 6.1 : 0.0,
        lastErrorAt: minsAgo(15),
        incidentId: 'INC-002',
      },
    ],
    slowestEndpoints: [
      {
        endpoint: 'POST /pay',
        service: 'payment-service',
        avgMs: latencyActive ? 3890 : poolFault ? 920 : 112,
        p95Ms: latencyActive ? 4080 : poolFault ? 2450 : 195,
        requests: 280,
        errorRate: poolFault || latencyActive ? 15.0 : 0.7,
      },
      {
        endpoint: 'POST /checkout',
        service: 'order-service',
        avgMs: latencyActive ? 2510 : poolFault ? 980 : 148,
        p95Ms: latencyActive ? 2540 : poolFault ? 2510 : 230,
        requests: 310,
        errorRate: hasFault ? 9.0 : 0.3,
      },
      {
        endpoint: 'POST /reserve',
        service: 'inventory-service',
        avgMs: 42,
        p95Ms: 88,
        requests: 310,
        errorRate: invDown ? 6.1 : 0.0,
      },
    ],
  };
}

export function getDemoServicesHealth() {
  const cfg = demoStore.sandboxConfigs;
  const payFault =
    cfg.payment['payment.gateway.latency_ms'] > 0
      ? `latency=${cfg.payment['payment.gateway.latency_ms']}ms`
      : cfg.payment['payment.db.pool_max'] <= 2
      ? `pool_max=${cfg.payment['payment.db.pool_max']}`
      : null;

  const invFault = !cfg.inventory['inventory.accepting_traffic']
    ? 'accepting_traffic=false'
    : cfg.inventory['inventory.ledger.schema'] === 'v2'
    ? 'schema=v2'
    : null;

  const services = [
    {
      id: 'order-service',
      name: 'Order Service',
      subtitle: 'Checkout Orchestrator (:4001)',
      status: payFault || invFault ? 'Degraded' : 'Running',
      avgLatencyMs: payFault ? 980 : 142,
      errorRate: payFault || invFault ? 9.0 : 0.3,
      activeFault: cfg.order.enable_promo_banner ? 'enable_promo_banner=true' : null,
    },
    {
      id: 'payment-service',
      name: 'Payment Service',
      subtitle: 'Gateway & Billing (:4002)',
      status: payFault ? 'Degraded' : 'Running',
      avgLatencyMs: cfg.payment['payment.gateway.latency_ms'] > 0 ? 3890 : payFault ? 920 : 112,
      errorRate: payFault ? 15.0 : 0.4,
      activeFault: payFault,
    },
    {
      id: 'inventory-service',
      name: 'Inventory Service',
      subtitle: 'Stock Reservation (:4003)',
      status: !cfg.inventory['inventory.accepting_traffic']
        ? 'Unavailable'
        : invFault
        ? 'Degraded'
        : 'Running',
      avgLatencyMs: 42,
      errorRate: invFault ? 6.1 : 0.1,
      activeFault: invFault,
    },
    {
      id: 'postgres',
      name: 'PostgreSQL Database',
      subtitle: 'Telemetry & Audit Store',
      status: 'Running',
      avgLatencyMs: 8,
      errorRate: 0.0,
      activeFault: null,
    },
    {
      id: 'telemetry-collector',
      name: 'Telemetry Collector',
      subtitle: 'Backend Ingestion Poller',
      status: 'Running',
      avgLatencyMs: 14,
      errorRate: 0.0,
      activeFault: null,
    },
    {
      id: 'gemini-investigator',
      name: 'TraceGuard AI Engine',
      subtitle: 'RCA & Citation Verifier',
      status: 'Running',
      avgLatencyMs: 2450,
      errorRate: 0.0,
      activeFault: null,
    },
  ];

  const degraded = services.filter((s) => s.status !== 'Running').length;
  const systemHealth = degraded === 0 ? 99.8 : Number((98.6 - degraded * 5.4).toFixed(1));
  return {
    systemHealth,
    systemHealthDelta: degraded === 0 ? '+1.2%' : `-${(degraded * 2.4).toFixed(1)}%`,
    runningCount: services.length - degraded,
    totalCount: services.length,
    avgLatencyMs: Math.round(services.slice(0, 3).reduce((a, s) => a + s.avgLatencyMs, 0) / 3),
    requestsPerMin: 24 + demoStore.recentOrders.length * 3,
    requestsDelta: '+12.7%',
    errorRatePercent: Number((services.slice(0, 3).reduce((a, s) => a + s.errorRate, 0) / 3).toFixed(2)),
    errorRateDelta: degraded > 0 ? '+4.2%' : '-0.02%',
    sparklines: {
      health: [99.2, 99.4, 99.0, 98.4, 96.2, systemHealth],
      latency: [110, 128, 145, 320, 680, payFault ? 980 : 124],
      throughput: [18, 22, 26, 30, 28, 24 + demoStore.recentOrders.length * 3],
      errors: [0.1, 0.2, 0.3, 2.4, 5.1, degraded > 0 ? 5.1 : 0.2],
    },
    services,
  };
}
