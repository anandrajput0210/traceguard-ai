/**
 * Deterministic Citation Verifier & Abstention Evaluator for TraceGuard AI
 * (Blueprint v1.3.1, Sections 5 & 6.1; docs/contracts.md, Section 2).
 *
 * Separates metadata/causal verification (`verified`, `failedRules` using the 5 frozen
 * FailedRule codes) from deterministic claim-to-evidence field support (`claimSupported`,
 * `supportReason`). Never calls an LLM and never modifies schema/contract enums.
 */

export const FAILED_RULES = Object.freeze({
  NOT_FOUND: 'NOT_FOUND',
  OUT_OF_WINDOW: 'OUT_OF_WINDOW',
  OFF_TOPOLOGY: 'OFF_TOPOLOGY',
  CAUSAL_ORDER: 'CAUSAL_ORDER',
  NOT_RELEVANT: 'NOT_RELEVANT',
});

export const ALLOWED_SERVICES = Object.freeze([
  'order-service',
  'payment-service',
  'inventory-service',
  'postgres',
]);

const ALLOWED_SERVICE_SET = new Set(ALLOWED_SERVICES);

/**
 * Fixed microservice dependency graph (Blueprint v1.3.1, Sec 5.2).
 */
export const DEPENDENCY_GRAPH = Object.freeze({
  'order-service': Object.freeze({
    dependencies: Object.freeze(['payment-service', 'inventory-service']),
    dependents: Object.freeze([]),
  }),
  'payment-service': Object.freeze({
    dependencies: Object.freeze(['postgres']),
    dependents: Object.freeze(['order-service']),
  }),
  'inventory-service': Object.freeze({
    dependencies: Object.freeze(['postgres']),
    dependents: Object.freeze(['order-service']),
  }),
  postgres: Object.freeze({
    dependencies: Object.freeze([]),
    dependents: Object.freeze(['payment-service', 'inventory-service']),
  }),
});

export const DEFAULT_VERIFIER_OPTIONS = Object.freeze({
  logMetricPreWindowMs: 5 * 60_000,
  changeLookbackMs: 60 * 60_000,
});

/**
 * Hand-written relevance map from Blueprint Sec 5.3 plus actual repository config keys.
 * Unconfirmed Fault 2-4 keys are intentionally omitted.
 */
export const RELEVANCE_RULES = Object.freeze({
  unrelatedTogglePrefixes: Object.freeze(['enable_', 'ui.', 'promo.']),
  families: Object.freeze([
    Object.freeze({
      id: 'db_pool',
      keyPrefixes: Object.freeze(['payment.db.pool_', 'db.pool_', 'payment.db.acquire_timeout_']),
      matchesEvidence: (item) => {
        if (item.type === 'METRIC') {
          return item.payload?.metric === 'db_pool_utilization';
        }
        if (item.type === 'LOG') {
          const text = `${item.payload?.logger ?? ''} ${item.payload?.message ?? ''} ${item.summary ?? ''}`.toLowerCase();
          return (
            text.includes('connection acquisition timeout') ||
            text.includes('acquiring connection from pool') ||
            text.includes('db_pool') ||
            text.includes('pool_max') ||
            text.includes('payment.db.pool')
          );
        }
        return false;
      },
    }),
    Object.freeze({
      id: 'upstream_timeout',
      keyPrefixes: Object.freeze(['*.http.timeout_', '*.client.timeout_']),
      matchesEvidence: (item) => {
        if (item.type === 'METRIC') {
          return item.payload?.metric === 'p95_latency_ms';
        }
        if (item.type === 'LOG') {
          const text = `${item.payload?.message ?? ''} ${item.summary ?? ''}`.toLowerCase();
          const isDbPoolOnly = text.includes('acquiring connection from pool') || text.includes('pool_max');
          return !isDbPoolOnly && (text.includes('timeout') || text.includes('latency spike'));
        }
        return false;
      },
    }),
    Object.freeze({
      id: 'retry_amplification',
      keyPrefixes: Object.freeze(['order.retry.', '*.retry_']),
      matchesEvidence: (item) => {
        if (item.type === 'METRIC') {
          return String(item.payload?.metric ?? '').toLowerCase().includes('retry');
        }
        if (item.type === 'LOG') {
          const text = `${item.payload?.message ?? ''} ${item.summary ?? ''}`.toLowerCase();
          return text.includes('retry');
        }
        return false;
      },
    }),
  ]),
});

const SERVICE_ALIASES = Object.freeze([
  { service: 'order-service', patterns: [/\border-service\b/i, /\border service\b/i] },
  { service: 'payment-service', patterns: [/\bpayment-service\b/i, /\bpayment service\b/i] },
  { service: 'inventory-service', patterns: [/\binventory-service\b/i, /\binventory service\b/i] },
  { service: 'postgres', patterns: [/\bpostgres(?:ql)?\b/i] },
]);

const KNOWN_METRIC_NAMES = Object.freeze([
  'db_pool_utilization',
  'p95_latency_ms',
  'error_rate',
  'failed_checkout_rate',
  'reservation_release_rate',
  'request_rate',
  'cpu_utilization',
  'memory_utilization',
  'disk_utilization',
]);

function toEpochMs(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const ms = Date.parse(String(value));
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function getLogLevel(item) {
  return typeof item?.payload?.level === 'string' ? item.payload.level.toUpperCase() : '';
}

function isErrorLog(item) {
  return item?.type === 'LOG' && getLogLevel(item) === 'ERROR';
}

function isBreachingMetric(item) {
  if (item?.type !== 'METRIC') return false;
  const v = item.payload?.value;
  const t = item.payload?.threshold;
  return (
    typeof v === 'number' &&
    Number.isFinite(v) &&
    typeof t === 'number' &&
    Number.isFinite(t) &&
    v >= t
  );
}

function matchesWildcardPrefix(key, pattern) {
  if (typeof key !== 'string' || !key) return false;
  if (pattern.startsWith('*.')) {
    const suffixPrefix = pattern.slice(2);
    const dotIndex = key.indexOf('.');
    if (dotIndex <= 0) return false;
    return key.slice(dotIndex + 1).startsWith(suffixPrefix);
  }
  return key.startsWith(pattern);
}

function parseBlastRadius(blastRadius) {
  if (typeof blastRadius !== 'string' || !blastRadius.trim()) return new Set();
  return new Set(
    blastRadius
      .split(',')
      .map((s) => s.trim())
      .filter((s) => ALLOWED_SERVICE_SET.has(s)),
  );
}

function isWithinIncidentWindow(item, incident, options = DEFAULT_VERIFIER_OPTIONS) {
  const startedAtMs = toEpochMs(incident?.startedAt);
  const detectedAtMs = toEpochMs(incident?.detectedAt);
  const ts = toEpochMs(item?.timestamp);
  if (startedAtMs === null || detectedAtMs === null || ts === null) return false;

  const lookbackMs =
    item.type === 'CHANGE' ? options.changeLookbackMs : options.logMetricPreWindowMs;
  return ts >= startedAtMs - lookbackMs && ts <= detectedAtMs;
}

function findFirstErrorOnService(evidenceList, service, incident, options) {
  if (!service) return null;
  let earliest = null;
  for (const item of evidenceList) {
    if (item.service !== service || !isErrorLog(item)) continue;
    if (!isWithinIncidentWindow(item, incident, options)) continue;
    const ts = toEpochMs(item.timestamp);
    if (ts === null) continue;
    if (earliest === null || ts < earliest.ts) {
      earliest = { item, ts };
    }
  }
  return earliest;
}

function activeRelevanceFamilies(evidenceList, incident, options) {
  const active = new Set();
  for (const item of evidenceList) {
    if (item.type !== 'LOG' && item.type !== 'METRIC') continue;
    if (!isWithinIncidentWindow(item, incident, options)) continue;
    for (const family of RELEVANCE_RULES.families) {
      if (family.matchesEvidence(item)) {
        active.add(family.id);
      }
    }
  }
  return active;
}

function checkTopologyRule(citation, evidenceItem, incident, rootCauseService) {
  const role = citation?.role;
  const service = evidenceItem?.service;

  if (!ALLOWED_SERVICE_SET.has(service)) return false;

  if (role === 'CAUSE') {
    if (!rootCauseService || !ALLOWED_SERVICE_SET.has(rootCauseService)) {
      return false;
    }
    const node = DEPENDENCY_GRAPH[rootCauseService];
    const allowed = new Set([
      rootCauseService,
      ...(node?.dependencies ?? []),
      ...(node?.dependents ?? []),
    ]);
    return allowed.has(service);
  }

  if (role === 'SYMPTOM') {
    const allowed = parseBlastRadius(incident?.blastRadius);
    if (rootCauseService && ALLOWED_SERVICE_SET.has(rootCauseService)) {
      allowed.add(rootCauseService);
    }
    return allowed.has(service);
  }

  return false;
}

function checkChangeRelevanceRule(evidenceItem, activeFamilies) {
  const key = evidenceItem?.payload?.key;
  if (typeof key !== 'string' || !key.trim()) return false;

  for (const prefix of RELEVANCE_RULES.unrelatedTogglePrefixes) {
    if (matchesWildcardPrefix(key, prefix)) return false;
  }

  for (const family of RELEVANCE_RULES.families) {
    if (!activeFamilies.has(family.id)) continue;
    if (family.keyPrefixes.some((prefix) => matchesWildcardPrefix(key, prefix))) {
      return true;
    }
  }

  return false;
}

/**
 * Deterministic claim-to-evidence field support validation.
 * Separate from metadata verification (`NOT_FOUND`..`NOT_RELEVANT`).
 */
export function validateClaimSupport(citation, evidenceItem) {
  const claimText = typeof citation?.claimText === 'string' ? citation.claimText.trim() : '';
  if (claimText.length < 3) {
    return { claimSupported: false, supportReason: 'Citation claimText is empty or too short' };
  }
  if (!evidenceItem) {
    return { claimSupported: false, supportReason: 'Referenced evidence item was not found' };
  }

  const lowerClaim = claimText.toLowerCase();
  const payload = evidenceItem.payload ?? {};

  // 1. Service alignment: if claim explicitly names services, cited evidence must belong to one of them.
  const namedServices = SERVICE_ALIASES.filter((entry) =>
    entry.patterns.some((re) => re.test(claimText)),
  ).map((entry) => entry.service);

  if (namedServices.length > 0 && !namedServices.includes(evidenceItem.service)) {
    return {
      claimSupported: false,
      supportReason: `Claim names [${namedServices.join(', ')}] but cited evidence belongs to ${evidenceItem.service}`,
    };
  }

  // 2. Explicit metric name mismatch check.
  const mentionedMetrics = KNOWN_METRIC_NAMES.filter((name) =>
    new RegExp(`\\b${name}\\b`, 'i').test(claimText),
  );
  if (evidenceItem.type === 'METRIC') {
    const actualMetric = String(payload.metric ?? '');
    if (mentionedMetrics.length > 0 && !mentionedMetrics.includes(actualMetric)) {
      return {
        claimSupported: false,
        supportReason: `Claim cites metric [${mentionedMetrics.join(', ')}] but evidence metric is '${actualMetric || 'unknown'}'`,
      };
    }
  }

  // 3. Resource/topic isolation: unrelated resource claims (e.g. CPU/memory/disk) cannot be backed by pool/latency/config evidence.
  const cpuMemDiskMentioned = /\b(cpu|memory|ram|disk)\b/i.test(claimText);
  if (cpuMemDiskMentioned) {
    const evidenceText = `${payload.metric ?? ''} ${payload.key ?? ''} ${payload.message ?? ''} ${evidenceItem.summary ?? ''}`.toLowerCase();
    if (!/\b(cpu|memory|ram|disk)\b/i.test(evidenceText)) {
      return {
        claimSupported: false,
        supportReason: `Claim references CPU/memory/disk, which is unsupported by ${evidenceItem.type} ${evidenceItem.id}`,
      };
    }
  }

  // 4. DB pool claims require pool-related evidence fields.
  const dbPoolClaim = /\b(pool_max|db_pool|connection pool|pool utilization|connection acquisition)\b/i.test(
    claimText,
  );
  if (dbPoolClaim) {
    const matchesPool =
      (evidenceItem.type === 'CHANGE' && /pool/i.test(String(payload.key ?? ''))) ||
      (evidenceItem.type === 'METRIC' && /pool/i.test(String(payload.metric ?? ''))) ||
      (evidenceItem.type === 'LOG' &&
        /pool|connection/i.test(`${payload.logger ?? ''} ${payload.message ?? ''} ${evidenceItem.summary ?? ''}`));
    if (!matchesPool) {
      return {
        claimSupported: false,
        supportReason: `DB connection-pool claim is not supported by ${evidenceItem.type} (${payload.metric ?? payload.key ?? evidenceItem.service})`,
      };
    }
  }

  // 5. Config / feature-flag change claims require CHANGE evidence (and matching key/values when cited).
  const changeTransitionClaim =
    /\b(changed from|reduced from|increased from|set from|feature flag|rollout)\b/i.test(claimText);
  if (changeTransitionClaim && evidenceItem.type !== 'CHANGE') {
    return {
      claimSupported: false,
      supportReason: `Configuration/rollout claim requires CHANGE evidence, got ${evidenceItem.type}`,
    };
  }

  if (evidenceItem.type === 'CHANGE') {
    const actualKey = String(payload.key ?? '');
    const keyTokens = claimText.match(/\b[a-z]+(?:\.[a-z0-9_]+)+\b/gi) ?? [];
    if (keyTokens.length > 0 && actualKey && !keyTokens.includes(actualKey)) {
      return {
        claimSupported: false,
        supportReason: `Claim cites config key [${keyTokens.join(', ')}] but CHANGE key is '${actualKey}'`,
      };
    }

    const fromToMatch = claimText.match(/\bfrom\s+([^\s,;]+)\s+to\s+([^\s,;.]+)/i);
    if (fromToMatch && payload.oldValue !== undefined && payload.newValue !== undefined) {
      const [, claimedOld, claimedNew] = fromToMatch;
      if (
        claimedOld !== String(payload.oldValue) ||
        claimedNew !== String(payload.newValue)
      ) {
        return {
          claimSupported: false,
          supportReason: `Claimed transition (${claimedOld} -> ${claimedNew}) contradicts CHANGE values (${payload.oldValue} -> ${payload.newValue})`,
        };
      }
    }
  }

  // 6. Latency / timeout claims require latency or timeout evidence fields.
  const latencyClaim = /\b(p95|latency|timeout|timed out)\b/i.test(lowerClaim);
  if (latencyClaim && !dbPoolClaim) {
    const evidenceText = `${payload.metric ?? ''} ${payload.key ?? ''} ${payload.message ?? ''} ${evidenceItem.summary ?? ''}`.toLowerCase();
    if (!/latency|timeout|p95/.test(evidenceText)) {
      return {
        claimSupported: false,
        supportReason: `Latency/timeout claim is not supported by ${evidenceItem.type} ${evidenceItem.id}`,
      };
    }
  }

  // 7. Metric numeric grounding when percentage/value is asserted on METRIC evidence.
  if (evidenceItem.type === 'METRIC' && typeof payload.value === 'number') {
    const pctMatch = claimText.match(/\b(?:reached|at|is|was)\s+(\d+(?:\.\d+)?)%/i);
    if (pctMatch) {
      const claimedVal = Number(pctMatch[1]);
      if (Number.isFinite(claimedVal) && claimedVal !== payload.value) {
        return {
          claimSupported: false,
          supportReason: `Claimed metric value ${claimedVal}% contradicts observed value ${payload.value}%`,
        };
      }
    }
  }

  return { claimSupported: true, supportReason: null };
}

/**
 * Verifies a single citation deterministically against incident telemetry.
 * `verified` and `failedRules` reflect Rules 1-4b metadata verification only.
 */
export function verifyCitation(citation, context, options = DEFAULT_VERIFIER_OPTIONS) {
  const opts = { ...DEFAULT_VERIFIER_OPTIONS, ...options };
  const {
    incident,
    evidenceList = [],
    evidenceById,
    rootCauseService = null,
    activeFamilies,
  } = context;

  const map =
    evidenceById instanceof Map
      ? evidenceById
      : new Map(evidenceList.map((item) => [item.id, item]));

  const evidenceId = String(citation?.evidenceId ?? '');
  const role = citation?.role;
  const claimText = String(citation?.claimText ?? '');

  const rawItem = map.get(evidenceId);
  const belongsToIncident =
    rawItem &&
    (rawItem.incidentId === undefined ||
      rawItem.incidentId === null ||
      !incident?.id ||
      rawItem.incidentId === incident.id);

  if (!rawItem || !belongsToIncident) {
    return {
      evidenceId,
      role,
      claimText,
      verified: false,
      failedRules: [FAILED_RULES.NOT_FOUND],
      metadataValid: false,
      claimSupported: false,
      supportReason: 'Referenced evidence item was not found in incident telemetry',
    };
  }

  const failedRules = [];

  // Rule 2: Time window (strict [startedAt - lookback, detectedAt]).
  if (!isWithinIncidentWindow(rawItem, incident, opts)) {
    failedRules.push(FAILED_RULES.OUT_OF_WINDOW);
  }

  // Rule 3: Topology (Blueprint Sec 5.2 + blastRadius ∪ {rootCauseService} for SYMPTOM).
  if (!checkTopologyRule(citation, rawItem, incident, rootCauseService)) {
    failedRules.push(FAILED_RULES.OFF_TOPOLOGY);
  }

  // Rule 4a & 4b: Applied to every cited CHANGE regardless of role.
  if (rawItem.type === 'CHANGE') {
    const firstError = findFirstErrorOnService(evidenceList, rootCauseService, incident, opts);
    const changeTs = toEpochMs(rawItem.timestamp);
    if (!firstError || changeTs === null || changeTs >= firstError.ts) {
      failedRules.push(FAILED_RULES.CAUSAL_ORDER);
    }

    const families = activeFamilies ?? activeRelevanceFamilies(evidenceList, incident, opts);
    if (!checkChangeRelevanceRule(rawItem, families)) {
      failedRules.push(FAILED_RULES.NOT_RELEVANT);
    }
  }

  const metadataValid = failedRules.length === 0;
  const { claimSupported, supportReason } = validateClaimSupport(citation, rawItem);

  return {
    evidenceId,
    role,
    claimText,
    verified: metadataValid,
    failedRules,
    metadataValid,
    claimSupported,
    supportReason,
  };
}

/**
 * Evaluates post-verification abstention triggers T1, T2, and T3 (Blueprint Sec 6.1).
 * T2 and T3 count only CAUSE citations passing BOTH metadata verification AND claim support.
 */
export function evaluateAbstention({
  evidenceList = [],
  incident,
  verificationResults = [],
  options = DEFAULT_VERIFIER_OPTIONS,
}) {
  const opts = { ...DEFAULT_VERIFIER_OPTIONS, ...options };

  // T1: No ERROR log and no threshold-breaching metric from any candidate service in window.
  const inWindowCandidates = evidenceList.filter(
    (item) =>
      isWithinIncidentWindow(item, incident, opts) &&
      ALLOWED_SERVICE_SET.has(item.service) &&
      (isErrorLog(item) || isBreachingMetric(item)),
  );
  const t1 = inWindowCandidates.length === 0;

  // T2 & T3: Only CAUSE citations passing BOTH metadataValid AND claimSupported count.
  const fullyValidCauses = verificationResults.filter(
    (c) => c.role === 'CAUSE' && c.metadataValid === true && c.claimSupported === true,
  );

  const evidenceById = new Map(evidenceList.map((e) => [e.id, e]));
  const distinctCauseTypes = new Set(
    fullyValidCauses
      .map((c) => evidenceById.get(c.evidenceId)?.type)
      .filter(Boolean),
  );

  const t2 = fullyValidCauses.length === 0;
  const t3 = !t2 && distinctCauseTypes.size < 2;

  const triggered = [];
  if (t1) triggered.push('T1');
  if (t2) triggered.push('T2');
  if (t3) triggered.push('T3');

  const supportIssues = verificationResults
    .filter((c) => !c.claimSupported && c.supportReason)
    .map((c) => `${c.evidenceId}: ${c.supportReason}`);

  return {
    shouldAbstain: triggered.length > 0,
    triggers: triggered,
    t1,
    t2,
    t3,
    fullyValidCauseCount: fullyValidCauses.length,
    distinctCauseTypes: [...distinctCauseTypes].sort(),
    supportIssues,
  };
}

/**
 * Verifies all citations for an investigation and evaluates abstention triggers.
 * Preserves DB-ready `citations` (where `verified`/`failedRules` reflect metadata rules only)
 * alongside separate `diagnostics` and `abstention` results.
 */
export function verifyInvestigationCitations(
  citations = [],
  { incident, evidenceList = [], rootCauseService = null },
  options = DEFAULT_VERIFIER_OPTIONS,
) {
  const opts = { ...DEFAULT_VERIFIER_OPTIONS, ...options };
  const evidenceById = new Map(evidenceList.map((item) => [item.id, item]));
  const activeFamilies = activeRelevanceFamilies(evidenceList, incident, opts);

  const detailed = citations.map((citation) =>
    verifyCitation(
      citation,
      { incident, evidenceList, evidenceById, rootCauseService, activeFamilies },
      opts,
    ),
  );

  const abstention = evaluateAbstention({
    evidenceList,
    incident,
    verificationResults: detailed,
    options: opts,
  });

  return {
    citations: detailed.map(({ evidenceId, role, claimText, verified, failedRules }) => ({
      evidenceId,
      role,
      claimText,
      verified,
      failedRules,
    })),
    detailed,
    abstention,
  };
}
