/**
 * Deterministic Non-AI Fallback Analyzer for TraceGuard AI (Blueprint v1.3.1, Sec 6.2).
 *
 * Activated when `forceFallback` is true or when Gemini is unavailable / fails bounded retries.
 * Scores candidate services deterministically using Blueprint Sec 6.2 weights, constructs
 * strictly evidence-grounded citations, runs the Phase 2 verifier + T1/T2/T3 abstention rules,
 * and never invents evidence IDs, services, or remediation commands.
 */
import {
  ALLOWED_SERVICES,
  DEFAULT_VERIFIER_OPTIONS,
  verifyCitation,
  verifyInvestigationCitations,
} from './evidence-verifier.js';
import {
  hasValidMetricValue,
  isThresholdBreachingMetric,
  sliceIncidentTelemetry,
} from './telemetry-slicer.js';

const ALLOWED_SERVICE_SET = new Set(ALLOWED_SERVICES);
const RANK_POINTS = [3, 2, 1];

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

function isWarnLog(item) {
  return item?.type === 'LOG' && getLogLevel(item) === 'WARN';
}

function errorWeight(item) {
  const occ = Number(item?.payload?.occurrences);
  return Number.isFinite(occ) && occ > 1 ? Math.floor(occ) : 1;
}

function compareChronological(a, b) {
  const tsA = toEpochMs(a?.timestamp);
  const tsB = toEpochMs(b?.timestamp);
  if (tsA !== null && tsB !== null && tsA !== tsB) return tsA - tsB;
  if (tsA === null && tsB !== null) return 1;
  if (tsA !== null && tsB === null) return -1;
  return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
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

function normalizeDeterministicSlice(items = [], incident) {
  const seenIds = new Set();
  const valid = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id.length === 0) {
      continue;
    }
    if (seenIds.has(item.id)) continue;
    if (incident && !isWithinIncidentWindow(item, incident, DEFAULT_VERIFIER_OPTIONS)) {
      continue;
    }
    seenIds.add(item.id);
    valid.push(item);
  }
  return valid.sort(compareChronological);
}

function isSaturatedMetric(item) {
  if (!hasValidMetricValue(item)) return false;
  const metricName = String(item.payload?.metric ?? '').toLowerCase();
  const value = item.payload.value;

  if (metricName.includes('utilization')) {
    return value >= 95;
  }

  if (metricName.includes('p95') || metricName.includes('latency')) {
    const baseline = item.payload?.baseline;
    if (typeof baseline === 'number' && Number.isFinite(baseline) && baseline > 0) {
      return value >= baseline * 3;
    }
    const series = item.payload?.series;
    if (Array.isArray(series) && series.length >= 2) {
      const firstVal = series[0]?.value;
      if (typeof firstVal === 'number' && Number.isFinite(firstVal) && firstVal > 0) {
        return value >= firstVal * 3;
      }
    }
    if (isThresholdBreachingMetric(item) && item.payload.threshold > 0) {
      return value >= item.payload.threshold * 3;
    }
  }

  return false;
}

function formatUnitSuffix(unit) {
  if (unit === 'percent') return '%';
  if (typeof unit === 'string' && unit.trim()) return ` ${unit.trim()}`;
  return '';
}

function truncateText(text, maxLen = 400) {
  const str = String(text ?? '').trim();
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 3)}...`;
}

function buildChangeClaimText(changeItem) {
  const p = changeItem.payload ?? {};
  const key = p.key ?? 'unknown_key';
  if (p.oldValue !== undefined && p.newValue !== undefined) {
    return truncateText(
      `${changeItem.service} config ${key} changed from ${p.oldValue} to ${p.newValue} prior to the first error.`,
    );
  }
  return truncateText(`${changeItem.service} config ${key} changed prior to the first error.`);
}

function buildLogClaimText(logItem) {
  const level = getLogLevel(logItem) || 'LOG';
  const msg = logItem.payload?.message ?? logItem.summary ?? 'event recorded';
  return truncateText(`${logItem.service} logged ${level}: ${msg}`);
}

function buildMetricClaimText(metricItem) {
  const p = metricItem.payload ?? {};
  const metric = p.metric ?? 'metric';
  const suffix = formatUnitSuffix(p.unit);
  if (typeof p.threshold === 'number' && Number.isFinite(p.threshold)) {
    return truncateText(
      `${metricItem.service} metric ${metric} reached ${p.value}${suffix} (threshold ${p.threshold}${suffix}).`,
    );
  }
  return truncateText(`${metricItem.service} metric ${metric} recorded ${p.value}${suffix}.`);
}

/**
 * Scores candidate services deterministically using Blueprint Sec 6.2 weights:
 *  - Earliest ERROR timestamp rank: +3, +2, +1
 *  - Pre-error CHANGE passing Rule 4a & 4b on the service: +4
 *  - Metric saturation (utilization >= 95% or p95 >= 3x baseline): +2
 *  - Highest error count share within cluster (tie-breaker only, strict sole max): +1
 */
export function scoreCandidateServices({ incident, slicedEvidence = [], evidenceList = [] }) {
  const validPool = normalizeDeterministicSlice(slicedEvidence, incident).filter((item) =>
    ALLOWED_SERVICE_SET.has(item.service),
  );

  // Candidate services must have an ERROR log or a finite-threshold breaching METRIC (T1 rule).
  const candidateServices = new Set();
  const earliestErrorByService = new Map();
  const errorCountByService = new Map();
  const saturationByService = new Set();

  for (const item of validPool) {
    if (isErrorLog(item)) {
      candidateServices.add(item.service);
      const ts = toEpochMs(item.timestamp);
      if (ts !== null) {
        const prev = earliestErrorByService.get(item.service);
        if (prev === undefined || ts < prev) {
          earliestErrorByService.set(item.service, ts);
        }
      }
      errorCountByService.set(
        item.service,
        (errorCountByService.get(item.service) ?? 0) + errorWeight(item),
      );
    } else if (isThresholdBreachingMetric(item)) {
      candidateServices.add(item.service);
    }

    if (isSaturatedMetric(item)) {
      saturationByService.add(item.service);
    }
  }

  // Competition ranking by earliest ERROR timestamp (tied timestamps get identical rank points).
  const sortedErrors = [...earliestErrorByService.entries()].sort(
    (a, b) => a[1] - b[1] || a[0].localeCompare(b[0]),
  );
  const errorRankPointsMap = new Map();
  for (let i = 0; i < sortedErrors.length; i += 1) {
    let rankIndex = i;
    if (i > 0 && sortedErrors[i][1] === sortedErrors[i - 1][1]) {
      let j = i - 1;
      while (j > 0 && sortedErrors[j - 1][1] === sortedErrors[i][1]) j -= 1;
      rankIndex = j;
    }
    errorRankPointsMap.set(sortedErrors[i][0], RANK_POINTS[rankIndex] ?? 0);
  }

  // First pass: compute primary weighted scores without the tie-breaker.
  const verificationEvidence =
    evidenceList.length > 0 ? normalizeDeterministicSlice(evidenceList) : validPool;
  const preliminary = [];

  for (const service of [...candidateServices].sort()) {
    const errorRankPoints = errorRankPointsMap.get(service) ?? 0;

    // Pre-error CHANGE on `service` passing Rule 1-4b metadata + claim support (+4).
    const serviceChanges = validPool.filter(
      (item) => item.type === 'CHANGE' && item.service === service,
    );
    const passingChanges = [];
    for (const ch of serviceChanges) {
      const check = verifyCitation(
        {
          evidenceId: ch.id,
          role: 'CAUSE',
          claimText: buildChangeClaimText(ch),
        },
        {
          incident,
          evidenceList: verificationEvidence,
          rootCauseService: service,
        },
        DEFAULT_VERIFIER_OPTIONS,
      );
      if (check.metadataValid && check.claimSupported) {
        passingChanges.push(ch);
      }
    }

    const preErrorChangePoints = passingChanges.length > 0 ? 4 : 0;
    const saturationPoints = saturationByService.has(service) ? 2 : 0;
    const primaryScore = errorRankPoints + preErrorChangePoints + saturationPoints;

    preliminary.push({
      service,
      primaryScore,
      passingChangeIds: passingChanges.map((c) => c.id),
      errorRankPoints,
      preErrorChangePoints,
      saturationPoints,
      earliestErrorTs: earliestErrorByService.get(service) ?? null,
      errorCount: errorCountByService.get(service) ?? 0,
    });
  }

  // Second pass: apply +1 error-count bonus ONLY among candidates tied for highest primaryScore.
  let soleTieLeader = null;
  if (preliminary.length > 1) {
    const topPrimaryScore = Math.max(...preliminary.map((p) => p.primaryScore));
    const tiedTopGroup = preliminary.filter((p) => p.primaryScore === topPrimaryScore);
    if (tiedTopGroup.length > 1) {
      const maxGroupErrors = Math.max(...tiedTopGroup.map((p) => p.errorCount));
      const groupLeaders = tiedTopGroup.filter(
        (p) => maxGroupErrors > 0 && p.errorCount === maxGroupErrors,
      );
      if (groupLeaders.length === 1) {
        soleTieLeader = groupLeaders[0].service;
      }
    }
  }

  const scores = preliminary.map((entry) => {
    const highestErrorSharePoints = soleTieLeader === entry.service ? 1 : 0;
    const totalScore = entry.primaryScore + highestErrorSharePoints;
    return {
      service: entry.service,
      primaryScore: entry.primaryScore,
      totalScore,
      passingChangeIds: entry.passingChangeIds,
      breakdown: {
        errorRankPoints: entry.errorRankPoints,
        preErrorChangePoints: entry.preErrorChangePoints,
        saturationPoints: entry.saturationPoints,
        highestErrorSharePoints,
        earliestErrorTs: entry.earliestErrorTs,
        errorCount: entry.errorCount,
      },
    };
  });

  scores.sort(
    (a, b) =>
      b.totalScore - a.totalScore ||
      b.primaryScore - a.primaryScore ||
      a.service.localeCompare(b.service),
  );
  return scores;
}

/**
 * Default deterministic citation builder using only observed evidence items.
 */
export function buildDefaultFallbackCitations({
  topScoreEntry,
  slicedEvidence = [],
  incident,
}) {
  const orderedSlice = normalizeDeterministicSlice(slicedEvidence, incident);
  const rootService = topScoreEntry.service;
  const citations = [];
  const usedIds = new Set();

  // 1. Passing pre-error CHANGE(s) on rootService (CAUSE)
  const passingChangeSet = new Set(topScoreEntry.passingChangeIds);
  for (const item of orderedSlice) {
    if (item.type === 'CHANGE' && passingChangeSet.has(item.id) && !usedIds.has(item.id)) {
      citations.push({
        evidenceId: item.id,
        role: 'CAUSE',
        claimText: buildChangeClaimText(item),
      });
      usedIds.add(item.id);
    }
  }

  // 2. Earliest ERROR log on rootService (CAUSE)
  const firstRootError = orderedSlice.find(
    (item) => item.service === rootService && isErrorLog(item) && !usedIds.has(item.id),
  );
  if (firstRootError) {
    citations.push({
      evidenceId: firstRootError.id,
      role: 'CAUSE',
      claimText: buildLogClaimText(firstRootError),
    });
    usedIds.add(firstRootError.id);
  }

  // 3. Threshold-breaching METRIC(s) on rootService (CAUSE)
  for (const item of orderedSlice) {
    if (
      item.service === rootService &&
      isThresholdBreachingMetric(item) &&
      !usedIds.has(item.id)
    ) {
      citations.push({
        evidenceId: item.id,
        role: 'CAUSE',
        claimText: buildMetricClaimText(item),
      });
      usedIds.add(item.id);
    }
  }

  // 4. Downstream SYMPTOM citations on other affected services in blastRadius
  const blastServices = new Set(
    String(incident?.blastRadius ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => ALLOWED_SERVICE_SET.has(s) && s !== rootService),
  );

  for (const svc of [...blastServices].sort()) {
    const symptomItem = orderedSlice.find(
      (item) =>
        item.service === svc &&
        (isErrorLog(item) || isWarnLog(item) || isThresholdBreachingMetric(item)) &&
        !usedIds.has(item.id),
    );
    if (!symptomItem) continue;

    citations.push({
      evidenceId: symptomItem.id,
      role: 'SYMPTOM',
      claimText:
        symptomItem.type === 'METRIC'
          ? buildMetricClaimText(symptomItem)
          : buildLogClaimText(symptomItem),
    });
    usedIds.add(symptomItem.id);
  }

  return citations;
}

function buildTemplatedHypothesis({ topScoreEntry, verifiedResult, slicedEvidence, incident }) {
  const svc = topScoreEntry.service;
  const passingChanges = slicedEvidence.filter(
    (e) => e.type === 'CHANGE' && topScoreEntry.passingChangeIds.includes(e.id),
  );
  const validCauseIds = verifiedResult.detailed
    .filter((c) => c.role === 'CAUSE' && c.metadataValid && c.claimSupported)
    .map((c) => c.evidenceId);

  const parts = [];
  if (passingChanges.length > 0) {
    const ch = passingChanges[0];
    const key = ch.payload?.key ?? 'configuration';
    const transition =
      ch.payload?.oldValue !== undefined && ch.payload?.newValue !== undefined
        ? ` from ${ch.payload.oldValue} to ${ch.payload.newValue}`
        : '';
    parts.push(
      `Deterministic fallback identified ${svc} as the likely root-cause service (score ${topScoreEntry.totalScore}) following pre-error change ${ch.id} (${key}${transition}).`,
    );
  } else {
    parts.push(
      `Deterministic fallback identified ${svc} as the likely root-cause service (score ${topScoreEntry.totalScore}) based on earliest error onset and corroborated threshold-breaching telemetry.`,
    );
  }

  const blastList = String(incident?.blastRadius ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => ALLOWED_SERVICE_SET.has(s) && s !== svc);

  if (blastList.length > 0) {
    parts.push(`Downstream impact observed across ${blastList.join(', ')}.`);
  }
  if (validCauseIds.length > 0) {
    parts.push(`Grounded in verified evidence: ${validCauseIds.join(', ')}.`);
  }

  return parts.join(' ');
}

function buildAbstentionResult({
  uncertainty,
  citations = [],
  detailed = [],
  abstention,
  scores = [],
  latencyMs,
}) {
  return {
    provider: 'NON_AI_FALLBACK',
    status: 'INSUFFICIENT_EVIDENCE',
    rootCauseService: null,
    hypothesis: null,
    uncertainty,
    tokensUsed: null,
    latencyMs,
    citations,
    verificationDetail: {
      detailed,
      abstention,
      supportIssues: abstention?.supportIssues ?? [],
    },
    scores,
  };
}

/**
 * Runs deterministic non-AI fallback analysis and verifies all generated citations.
 * Never returns executable remediation commands and never sets `tokensUsed` to a number.
 */
export function runDeterministicFallback({
  incident,
  evidenceList,
  slicedEvidence,
  fallbackReason = 'Fallback requested',
  buildCitations = buildDefaultFallbackCitations,
  now = () => performance.now(),
}) {
  const started = now();
  const elapsedMs = () => Math.max(1, Math.round(now() - started));

  if (!incident || typeof incident !== 'object') {
    throw new TypeError('incident object is required');
  }

  const rawPool = Array.isArray(evidenceList)
    ? evidenceList
    : Array.isArray(slicedEvidence)
    ? slicedEvidence
    : [];
  const cleanPool = normalizeDeterministicSlice(rawPool);

  let effectiveSlice = Array.isArray(slicedEvidence)
    ? normalizeDeterministicSlice(slicedEvidence, incident)
    : null;
  if (!effectiveSlice) {
    const slicerResult = sliceIncidentTelemetry({ incident, evidence: rawPool });
    effectiveSlice = slicerResult.slicedEvidence;
  }

  // 1. Score candidate services using Blueprint Sec 6.2 rules.
  const scores = scoreCandidateServices({
    incident,
    slicedEvidence: effectiveSlice,
    evidenceList: cleanPool,
  });

  // T1 check: no ERROR log and no finite-threshold breaching metric in slice window.
  if (scores.length === 0) {
    const verification = verifyInvestigationCitations([], {
      incident,
      evidenceList: cleanPool,
      rootCauseService: null,
    });
    return buildAbstentionResult({
      uncertainty: `Non-AI fallback (${fallbackReason}) abstained under T1: no ERROR logs or threshold-breaching metrics were found for any allowed service inside the slice window. Collect service error logs, threshold-configured metrics, and recent config changes.`,
      citations: verification.citations,
      detailed: verification.detailed,
      abstention: verification.abstention,
      scores,
      latencyMs: elapsedMs(),
    });
  }

  // Tie check (Blueprint Sec 6.2: ties produce INSUFFICIENT_EVIDENCE rather than a coin flip).
  if (scores.length >= 2 && scores[0].totalScore === scores[1].totalScore) {
    const tiedServices = scores
      .filter((s) => s.totalScore === scores[0].totalScore)
      .map((s) => s.service);
    const verification = verifyInvestigationCitations([], {
      incident,
      evidenceList: cleanPool,
      rootCauseService: null,
    });
    return buildAbstentionResult({
      uncertainty: `Non-AI fallback (${fallbackReason}) abstained due to an equal deterministic score tie (${scores[0].totalScore} pts) between ${tiedServices.join(' and ')}. Additional causal telemetry (such as pre-error config changes or earliest error ordering) is required.`,
      citations: verification.citations,
      detailed: verification.detailed,
      abstention: verification.abstention,
      scores,
      latencyMs: elapsedMs(),
    });
  }

  const topScoreEntry = scores[0];
  const candidateCitations = buildCitations({
    topScoreEntry,
    slicedEvidence: effectiveSlice,
    evidenceList: cleanPool,
    incident,
    scores,
  });

  // 2. Run independent metadata + claim-support verification and T1/T2/T3 checks.
  const verifiedResult = verifyInvestigationCitations(candidateCitations, {
    incident,
    evidenceList: cleanPool,
    rootCauseService: topScoreEntry.service,
  });

  if (verifiedResult.abstention.shouldAbstain) {
    const triggerList = verifiedResult.abstention.triggers.join(', ');
    const supportNote =
      verifiedResult.abstention.supportIssues.length > 0
        ? ` Claim-support issues: ${verifiedResult.abstention.supportIssues.join('; ')}.`
        : '';

    // When abstaining, re-verify only SYMPTOM citations with rootCauseService: null so no
    // unverified CAUSE claim is associated with a null root cause.
    const symptomOnlyCandidates = candidateCitations.filter((c) => c.role === 'SYMPTOM');
    const abstainedVerification = verifyInvestigationCitations(symptomOnlyCandidates, {
      incident,
      evidenceList: cleanPool,
      rootCauseService: null,
    });

    return buildAbstentionResult({
      uncertainty: `Non-AI fallback (${fallbackReason}) abstained (${triggerList}): available verified and claim-supported evidence is insufficient to confirm a root cause.${supportNote} Collect corroborating metric/change telemetry before diagnosing.`,
      citations: abstainedVerification.citations,
      detailed: verifiedResult.detailed,
      abstention: verifiedResult.abstention,
      scores,
      latencyMs: elapsedMs(),
    });
  }

  const hypothesis = buildTemplatedHypothesis({
    topScoreEntry,
    verifiedResult,
    slicedEvidence: effectiveSlice,
    incident,
  });

  const supportNote =
    verifiedResult.abstention.supportIssues.length > 0
      ? ` Note: flagged unsupported claim(s): ${verifiedResult.abstention.supportIssues.join('; ')}.`
      : '';

  return {
    provider: 'NON_AI_FALLBACK',
    status: 'HYPOTHESIS',
    rootCauseService: topScoreEntry.service,
    hypothesis,
    uncertainty: `Deterministic non-AI fallback (${fallbackReason}): consistent with verified telemetry, not proven. Generated without Gemini using Blueprint Sec 6.2 weighted scoring.${supportNote}`,
    tokensUsed: null,
    latencyMs: elapsedMs(),
    citations: verifiedResult.citations,
    verificationDetail: {
      detailed: verifiedResult.detailed,
      abstention: verifiedResult.abstention,
      supportIssues: verifiedResult.abstention.supportIssues,
    },
    scores,
  };
}
