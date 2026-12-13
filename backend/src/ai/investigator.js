/**
 * Investigation Orchestrator for TraceGuard AI (Phase 6).
 *
 * Coordinates Prisma retrieval, duplicate-ID conflict quarantine, telemetry slicing,
 * PII/secret redaction, T1 pre-Gemini abstention, injectable Gemini invocation,
 * independent metadata + provenance/claim-support verification, T2/T3 enforcement,
 * deterministic fallback, allowlisted PENDING dry-run actions, and atomic persistence.
 */
import {
  ALLOWED_SERVICES,
  validateClaimSupport,
  verifyInvestigationCitations,
} from './evidence-verifier.js';
import { runDeterministicFallback } from './fallback.js';
import { createGeminiClient } from './gemini.client.js';
import { buildInvestigationPrompt } from './prompts/investigation.prompt.js';
import {
  isSensitiveKeyName,
  redactEvidenceBundle,
  redactString,
} from './redactor.js';
import { sliceIncidentTelemetry } from './telemetry-slicer.js';

const ALLOWED_SERVICE_SET = new Set(ALLOWED_SERVICES);

/**
 * Documented repository configuration keys eligible for allowlisted dry-run rollback templates.
 */
export const SAFE_ROLLBACK_KEYS = Object.freeze([
  'payment.db.pool_max',
  'payment.db.acquire_timeout_ms',
  'payment.gateway.latency_ms',
  'order.http.timeout_ms',
  'inventory.ledger.schema',
  'inventory.accepting_traffic',
]);

const SAFE_ROLLBACK_KEY_SET = new Set(SAFE_ROLLBACK_KEYS);

const SAFE_INSPECT_TEMPLATES = Object.freeze({
  'order-service': 'service inspect --service order-service --dry-run',
  'payment-service': 'service inspect --service payment-service --dry-run',
  'inventory-service': 'service inspect --service inventory-service --dry-run',
  postgres: 'service inspect --service postgres --dry-run',
});

export class IncidentNotFoundError extends Error {
  constructor(incidentId) {
    super(`Incident ${incidentId} not found`);
    this.name = 'IncidentNotFoundError';
    this.code = 'NOT_FOUND';
    this.status = 404;
  }
}

function stableSerialize(value) {
  if (value === null || value === undefined) return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableSerialize(entry)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`).join(',')}}`;
}

function canonicalEvidenceSignature(item) {
  return stableSerialize({
    id: item.id,
    incidentId: item.incidentId ?? null,
    type: item.type,
    service: item.service,
    traceId: item.traceId ?? null,
    timestamp: item.timestamp instanceof Date ? item.timestamp.toISOString() : item.timestamp,
    summary: item.summary ?? '',
    payload: item.payload ?? {},
  });
}

/**
 * Deduplicates identical duplicate evidence IDs and quarantines conflicting duplicate IDs
 * so neither the telemetry slicer nor the verifier can silently pick opposing records.
 */
export function reconcileDuplicateEvidence(evidenceList = []) {
  if (!Array.isArray(evidenceList)) {
    throw new TypeError('evidenceList must be an array');
  }

  const byId = new Map();
  for (const item of evidenceList) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) {
      continue;
    }
    const sig = canonicalEvidenceSignature(item);
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, { item, sig, conflict: false });
    } else if (existing.sig !== sig) {
      existing.conflict = true;
    }
  }

  const cleanEvidence = [];
  const conflictingIds = [];
  for (const [id, entry] of byId.entries()) {
    if (entry.conflict) {
      conflictingIds.push(id);
    } else {
      cleanEvidence.push(entry.item);
    }
  }

  return {
    cleanEvidence,
    conflictingIds: conflictingIds.sort(),
  };
}

function sanitizeIncidentForPrompt(incident) {
  return {
    id: String(incident.id ?? ''),
    title: redactString(String(incident.title ?? '')).value,
    status: String(incident.status ?? 'OPEN'),
    severity: String(incident.severity ?? 'P2'),
    blastRadius:
      typeof incident.blastRadius === 'string'
        ? redactString(incident.blastRadius).value
        : null,
    alertCount: typeof incident.alertCount === 'number' ? incident.alertCount : 0,
    startedAt: incident.startedAt,
    detectedAt: incident.detectedAt,
  };
}

function truncateText(text, maxLen = 400) {
  const str = String(text ?? '').trim();
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 3)}...`;
}

function scrubRuntimeSecret(text) {
  let out = redactString(String(text ?? '')).value;
  const envKey = process.env.GEMINI_API_KEY;
  if (typeof envKey === 'string' && envKey.length >= 4) {
    out = out.split(envKey).join('[REDACTED_API_KEY]');
  }
  return out;
}

function sanitizeMetricName(metricName) {
  if (typeof metricName !== 'string') return metricName ?? null;
  const cleaned = redactString(metricName).value;
  if (isSensitiveKeyName(cleaned)) {
    return '[REDACTED_METRIC]';
  }
  return cleaned;
}

function sanitizePromptEvidence(items = []) {
  return items.map((item) => {
    if (item?.type !== 'METRIC' || typeof item.payload?.metric !== 'string') {
      return item;
    }
    const sanitizedMetric = sanitizeMetricName(item.payload.metric);
    if (sanitizedMetric === item.payload.metric) return item;
    return {
      ...item,
      payload: {
        ...item.payload,
        metric: sanitizedMetric,
      },
    };
  });
}

function sanitizeSignalsForPrompt(signals) {
  if (!signals || typeof signals !== 'object') return null;

  const redactedFirstErrors = {};
  for (const [svc, info] of Object.entries(signals.firstErrorByService ?? {})) {
    if (!info || typeof info !== 'object') continue;
    redactedFirstErrors[svc] = {
      id: info.id,
      timestamp: info.timestamp,
      summary: redactString(String(info.summary ?? '')).value,
    };
  }

  const sanitizedMetricStatuses = {};
  for (const [id, entry] of Object.entries(signals.metricStatuses ?? {})) {
    if (!entry || typeof entry !== 'object') continue;
    sanitizedMetricStatuses[id] = {
      service: entry.service,
      metric: sanitizeMetricName(entry.metric),
      value: entry.value,
      threshold: entry.threshold,
      thresholdBreached: Boolean(entry.thresholdBreached),
      status: entry.status,
    };
  }

  return {
    candidateRootCauseServices: [...(signals.candidateRootCauseServices ?? [])],
    firstErrorByService: redactedFirstErrors,
    metricStatuses: sanitizedMetricStatuses,
  };
}

/**
 * Generates backend-owned, allowlisted PENDING dry-run actions only when HYPOTHESIS
 * is supported by verified & claim-supported CAUSE citations. Never reads LLM commands.
 */
export function buildSafeDryRunActions({
  status,
  rootCauseService,
  supportedCauseCitations = [],
  evidenceById = new Map(),
}) {
  if (
    status !== 'HYPOTHESIS' ||
    !rootCauseService ||
    !ALLOWED_SERVICE_SET.has(rootCauseService) ||
    supportedCauseCitations.length === 0
  ) {
    return [];
  }

  const actions = [];
  const seenCommands = new Set();

  for (const citation of supportedCauseCitations) {
    const ev = evidenceById.get(citation.evidenceId);
    if (!ev || ev.type !== 'CHANGE' || ev.service !== rootCauseService) continue;

    const key = ev.payload?.key;
    const oldValue = ev.payload?.oldValue;
  const isScalarSafe = (
  (typeof oldValue === 'number' && Number.isFinite(oldValue)) ||
  typeof oldValue === 'boolean' ||
  (typeof oldValue === 'string' &&
    /^[A-Za-z0-9_.:/-]{1,128}$/.test(oldValue))
);

    if (
      typeof key !== 'string' ||
      !SAFE_ROLLBACK_KEY_SET.has(key) ||
      isSensitiveKeyName(key) ||
      !isScalarSafe
    ) {
      continue;
    }

    const dryRunCommand = `config set ${key} ${oldValue} --service ${rootCauseService} --dry-run`;
    if (seenCommands.has(dryRunCommand)) continue;
    seenCommands.add(dryRunCommand);

    actions.push({
      title: `Restore ${key} to ${oldValue} (dry run)`,
      dryRunCommand,
      approvalStatus: 'PENDING',
    });
  }

  if (actions.length === 0) {
    const inspectCmd = SAFE_INSPECT_TEMPLATES[rootCauseService];
    if (inspectCmd) {
      actions.push({
        title: `Inspect ${rootCauseService} health and telemetry (dry run)`,
        dryRunCommand: inspectCmd,
        approvalStatus: 'PENDING',
      });
    }
  }

  return actions;
}

/**
 * Evaluates independent provenance + claim support alongside metadata verification results.
 */
function evaluateIndependentSupport({
  citations = [],
  metadataResults = [],
  evidenceById,
  suppliedEvidenceIds,
}) {
  const supportResults = citations.map((citation) => {
    if (!suppliedEvidenceIds.has(citation.evidenceId)) {
      return {
        evidenceId: citation.evidenceId,
        claimSupported: false,
        supportReason: `Cited evidenceId '${citation.evidenceId}' was not present in the sliced evidence bundle supplied to Gemini`,
      };
    }
    const evidenceItem = evidenceById.get(citation.evidenceId);
    return {
      evidenceId: citation.evidenceId,
      ...validateClaimSupport(citation, evidenceItem),
    };
  });

  const fullyValidCauseCitations = [];
  const distinctCauseTypes = new Set();

  for (let i = 0; i < citations.length; i += 1) {
    const meta = metadataResults[i];
    const sup = supportResults[i];
    if (
      citations[i].role === 'CAUSE' &&
      meta?.verified === true &&
      sup?.claimSupported === true
    ) {
      fullyValidCauseCitations.push(citations[i]);
      const evType = evidenceById.get(citations[i].evidenceId)?.type;
      if (evType) distinctCauseTypes.add(evType);
    }
  }

  const supportIssues = supportResults
    .filter((s) => !s.claimSupported && s.supportReason)
    .map((s) => `${s.evidenceId}: ${s.supportReason}`);

  const t2 = fullyValidCauseCitations.length === 0;
  const t3 = !t2 && distinctCauseTypes.size < 2;

  return {
    supportResults,
    fullyValidCauseCitations,
    distinctCauseTypes: [...distinctCauseTypes].sort(),
    supportIssues,
    t2,
    t3,
  };
}

function appendDiagnosticNotes(baseUncertainty, { supportIssues = [], conflictingIds = [], mode = 'info' }) {
  const parts = [];
  const baseText = baseUncertainty && String(baseUncertainty).trim() ? String(baseUncertainty).trim() : '';
  if (baseText) {
    parts.push(baseText);
  }
  if (conflictingIds.length > 0) {
    parts.push(
      `Conflicting duplicate evidence ID(s) quarantined: ${conflictingIds.join(', ')}.`,
    );
  }
  const unseenIssues = supportIssues.filter((issue) => !baseText.includes(issue));
  if (unseenIssues.length > 0) {
    const label = mode === 'abstain' ? 'Claim-support issues' : 'Flagged unsupported claim(s)';
    parts.push(`${label}: ${unseenIssues.join('; ')}.`);
  }
  return parts.join(' ');
}

function buildPreGeminiT1Outcome({ incident, cleanEvidence, slicedEvidence, conflictingIds, latencyMs }) {
  const blastServices = new Set(
    String(incident?.blastRadius ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => ALLOWED_SERVICE_SET.has(s)),
  );
  const warnSymptoms = slicedEvidence
    .filter(
      (item) =>
        item.type === 'LOG' &&
        String(item.payload?.level ?? '').toUpperCase() === 'WARN' &&
        blastServices.has(item.service),
    )
    .slice(0, 5)
    .map((item) => {
      const rawMessage = String(item.payload?.message ?? item.summary ?? 'warning');
      const redactedMessage = redactString(rawMessage).value;
      return {
        evidenceId: item.id,
        role: 'SYMPTOM',
        claimText: truncateText(`${item.service} logged WARN: ${redactedMessage}`, 400),
      };
    });

  const verified = verifyInvestigationCitations(warnSymptoms, {
    incident,
    evidenceList: cleanEvidence,
    rootCauseService: null,
  });

  const baseUncertainty =
    'Abstained before calling Gemini under T1: no ERROR logs and no finite-threshold breaching metrics were found for any candidate service inside the incident slice window. Collect service error logs, threshold-configured metrics, and recent config changes before diagnosing.';

  return {
    provider: 'NON_AI_FALLBACK',
    status: 'INSUFFICIENT_EVIDENCE',
    rootCauseService: null,
    hypothesis: null,
    uncertainty: appendDiagnosticNotes(baseUncertainty, { conflictingIds, mode: 'abstain' }),
    tokensUsed: null,
    latencyMs,
    citations: verified.citations,
    actions: [],
    diagnostics: {
      abstainedPreGemini: true,
      triggers: ['T1'],
      conflictingIds,
      supportIssues: [],
    },
  };
}

async function persistInvestigation(prisma, { incidentId, outcome }) {
  return prisma.$transaction(async (tx) => {
    const investigation = await tx.investigation.create({
      data: {
        incidentId,
        provider: outcome.provider,
        rootCauseService: outcome.rootCauseService,
        hypothesis: outcome.hypothesis,
        uncertainty: outcome.uncertainty,
        status: outcome.status,
        tokensUsed: outcome.tokensUsed,
        latencyMs: outcome.latencyMs,
      },
    });

    if (outcome.citations.length > 0) {
      await tx.citation.createMany({
        data: outcome.citations.map((c) => ({
          investigationId: investigation.id,
          evidenceId: c.evidenceId,
          role: c.role,
          claimText: c.claimText,
          verified: Boolean(c.verified),
          failedRules: Array.isArray(c.failedRules) ? c.failedRules : [],
        })),
      });
    }

    if (outcome.actions.length > 0) {
      await tx.action.createMany({
        data: outcome.actions.map((a) => ({
          incidentId,
          investigationId: investigation.id,
          title: a.title,
          dryRunCommand: a.dryRunCommand,
          approvalStatus: 'PENDING',
        })),
      });
    }

    return investigation;
  });
}

function resolveFallbackOutcome({
  fallbackFn,
  incident,
  cleanEvidence,
  slicedEvidence,
  evidenceById,
  suppliedEvidenceIds,
  t1Triggered,
  conflictingIds,
  fallbackReason,
  geminiError,
  minLatencyMs = 0,
  now,
  elapsedMs,
}) {
  const fb = fallbackFn({
    incident,
    evidenceList: cleanEvidence,
    slicedEvidence,
    fallbackReason,
    now,
  });

  const metadataResults = Array.isArray(fb.citations) ? fb.citations : [];
  const independent = evaluateIndependentSupport({
    citations: metadataResults,
    metadataResults,
    evidenceById,
    suppliedEvidenceIds,
  });

  const fallbackAbstained = fb.status === 'INSUFFICIENT_EVIDENCE';
  const postAbstained = t1Triggered || independent.t2 || independent.t3;
  const abstained = fallbackAbstained || postAbstained;

  const triggers =
    fallbackAbstained && Array.isArray(fb.verificationDetail?.abstention?.triggers)
      ? [...fb.verificationDetail.abstention.triggers]
      : [];
  if (!fallbackAbstained || triggers.length === 0) {
    if (t1Triggered && !triggers.includes('T1')) triggers.push('T1');
    if (independent.t2 && !triggers.includes('T2')) triggers.push('T2');
    if (independent.t3 && !triggers.includes('T3')) triggers.push('T3');
  }

  const mergedSupportIssues = [
    ...new Set([
      ...(fb.verificationDetail?.supportIssues ?? []),
      ...independent.supportIssues,
    ]),
  ];

  const baseUncertainty =
    postAbstained && !fallbackAbstained
      ? `${fb.uncertainty} Fallback hypothesis was not accepted due to independent post-verification abstention (${triggers.join(', ')}): verified and claim-supported CAUSE evidence is insufficient to confirm a root cause.`
      : fb.uncertainty;

  const actions = abstained
    ? []
    : buildSafeDryRunActions({
        status: 'HYPOTHESIS',
        rootCauseService: fb.rootCauseService,
        supportedCauseCitations: independent.fullyValidCauseCitations,
        evidenceById,
      });

  return {
    provider: 'NON_AI_FALLBACK',
    status: abstained ? 'INSUFFICIENT_EVIDENCE' : 'HYPOTHESIS',
    rootCauseService: abstained ? null : fb.rootCauseService,
    hypothesis: abstained ? null : fb.hypothesis,
    uncertainty: appendDiagnosticNotes(baseUncertainty, {
      conflictingIds,
      supportIssues: mergedSupportIssues,
      mode: abstained ? 'abstain' : 'info',
    }),
    tokensUsed: null,
    latencyMs: Math.max(1, elapsedMs(), minLatencyMs, fb.latencyMs ?? 0),
    citations: metadataResults,
    actions,
    diagnostics: {
      fallbackReason,
      ...(geminiError ? { geminiError } : {}),
      triggers,
      conflictingIds,
      supportResults: independent.supportResults,
      supportIssues: mergedSupportIssues,
    },
  };
}

/**
 * Creates the async investigation engine expected by `investigation.controller.js`:
 * `async function investigationEngine(incidentId, { forceFallback })`.
 */
export function createInvestigationEngine(prisma, deps = {}) {
  if (!prisma || typeof prisma.$transaction !== 'function') {
    throw new TypeError('Valid Prisma client with $transaction is required');
  }

  const now = deps.now ?? (() => performance.now());
  const fallbackFn = deps.fallbackFn ?? runDeterministicFallback;
  let cachedGeminiClient = deps.geminiClient ?? null;

  function getGeminiClient() {
    if (!cachedGeminiClient) {
      cachedGeminiClient = createGeminiClient();
    }
    return cachedGeminiClient;
  }

  return async function investigationEngine(incidentId, options = {}) {
    if (typeof incidentId !== 'string' || !incidentId.trim()) {
      throw new TypeError('incidentId must be a non-empty string');
    }

    const forceFallback = options?.forceFallback === true;
    const started = now();
    const elapsedMs = () => Math.max(1, Math.round(now() - started));

    const record = await prisma.incident.findUnique({
      where: { id: incidentId },
      include: {
        evidence: {
          orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
        },
      },
    });

    if (!record) {
      throw new IncidentNotFoundError(incidentId);
    }

    const { evidence: rawEvidence, ...incident } = record;
    const { cleanEvidence, conflictingIds } = reconcileDuplicateEvidence(rawEvidence ?? []);
    const evidenceById = new Map(cleanEvidence.map((item) => [item.id, item]));

    // Always run slicing internally; never trust pre-sliced caller input.
    const slicerResult = sliceIncidentTelemetry({ incident, evidence: cleanEvidence });
    const slicedEvidence = slicerResult.slicedEvidence;
    const suppliedEvidenceIds = new Set(slicedEvidence.map((item) => item.id));

    let outcome;

    // 1. Pre-Gemini T1 check: short-circuit honestly without calling Gemini.
    if (slicerResult.signals.t1Triggered) {
      outcome = buildPreGeminiT1Outcome({
        incident,
        cleanEvidence,
        slicedEvidence,
        conflictingIds,
        latencyMs: elapsedMs(),
      });
    } else if (forceFallback) {
      // 2. Explicit forceFallback=true: skip Gemini completely.
      outcome = resolveFallbackOutcome({
        fallbackFn,
        incident,
        cleanEvidence,
        slicedEvidence,
        evidenceById,
        suppliedEvidenceIds,
        t1Triggered: slicerResult.signals.t1Triggered,
        conflictingIds,
        fallbackReason: 'forceFallback=true',
        now,
        elapsedMs,
      });
    } else {
      // 3. Redact sliced telemetry + sanitize incident metadata before calling Gemini.
      const redactedBundle = redactEvidenceBundle(slicedEvidence);
      const prompt = buildInvestigationPrompt({
        incident: sanitizeIncidentForPrompt(incident),
        evidence: sanitizePromptEvidence(redactedBundle.items),
        signals: sanitizeSignalsForPrompt(slicerResult.signals),
      });

      let geminiRes;
      try {
        const geminiClient = getGeminiClient();
        geminiRes = await geminiClient.generateInvestigation(prompt);
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
        geminiRes = {
          ok: false,
          errorCode: 'GEMINI_EXCEPTION',
          errorMessage: truncateText(scrubRuntimeSecret(rawMsg), 200) || 'Gemini client threw an unexpected exception',
          tokensUsed: null,
          latencyMs: elapsedMs(),
        };
      }

      if (!geminiRes?.ok) {
        // 3a. Gemini failure or exception -> deterministic fallback (NON_AI_FALLBACK, tokensUsed: null).
        const safeGeminiError = geminiRes?.errorMessage
          ? truncateText(scrubRuntimeSecret(geminiRes.errorMessage), 200)
          : undefined;
        outcome = resolveFallbackOutcome({
          fallbackFn,
          incident,
          cleanEvidence,
          slicedEvidence,
          evidenceById,
          suppliedEvidenceIds,
          t1Triggered: slicerResult.signals.t1Triggered,
          conflictingIds,
          fallbackReason: geminiRes?.errorCode || 'GEMINI_FAILURE',
          geminiError: safeGeminiError,
          minLatencyMs: geminiRes?.latencyMs ?? 0,
          now,
          elapsedMs,
        });
      } else {
        // 3b. Gemini succeeded -> verify metadata against original DB evidence + independent provenance & claim support.
        const ai = geminiRes.data;
        const metadataVerification = verifyInvestigationCitations(ai.citations, {
          incident,
          evidenceList: cleanEvidence,
          rootCauseService: ai.rootCauseService,
        });

        const independent = evaluateIndependentSupport({
          citations: ai.citations,
          metadataResults: metadataVerification.citations,
          evidenceById,
          suppliedEvidenceIds,
        });

        const t1 = slicerResult.signals.t1Triggered;
        const geminiAbstained = ai.status === 'INSUFFICIENT_EVIDENCE';
        const postAbstained = t1 || independent.t2 || independent.t3;
        const finalAbstained = geminiAbstained || postAbstained;

        const triggers = [];
        if (t1) triggers.push('T1');
        if (independent.t2) triggers.push('T2');
        if (independent.t3) triggers.push('T3');

        const baseUncertainty =
          postAbstained && !geminiAbstained
            ? `${ai.uncertainty} Post-verification abstention (${triggers.join(', ')}): verified and claim-supported CAUSE evidence is insufficient to establish a root cause.`
            : ai.uncertainty;

        const actions = finalAbstained
          ? []
          : buildSafeDryRunActions({
              status: 'HYPOTHESIS',
              rootCauseService: ai.rootCauseService,
              supportedCauseCitations: independent.fullyValidCauseCitations,
              evidenceById,
            });

        outcome = {
          provider: 'GEMINI',
          status: finalAbstained ? 'INSUFFICIENT_EVIDENCE' : 'HYPOTHESIS',
          rootCauseService: finalAbstained ? null : ai.rootCauseService,
          hypothesis: finalAbstained ? null : ai.hypothesis,
          uncertainty: appendDiagnosticNotes(baseUncertainty, {
            conflictingIds,
            supportIssues: independent.supportIssues,
            mode: finalAbstained ? 'abstain' : 'info',
          }),
          tokensUsed: geminiRes.tokensUsed ?? null,
          latencyMs: Math.max(1, elapsedMs(), geminiRes.latencyMs ?? 0),
          citations: metadataVerification.citations,
          actions,
          diagnostics: {
            geminiAbstained,
            triggers,
            conflictingIds,
            supportResults: independent.supportResults,
            supportIssues: independent.supportIssues,
          },
        };
      }
    }

    const investigation = await persistInvestigation(prisma, {
      incidentId: incident.id,
      outcome,
    });

    return {
      investigation,
      citations: outcome.citations,
      actions: outcome.actions,
      diagnostics: outcome.diagnostics,
    };
  };
}

/**
 * Discovery entry point expected by `backend/src/engine.js`.
 */
export function createInvestigator(prisma, deps = {}) {
  return createInvestigationEngine(prisma, deps);
}
