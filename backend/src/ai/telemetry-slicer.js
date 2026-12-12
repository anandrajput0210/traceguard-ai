/**
 * Deterministic telemetry slicing for TraceGuard AI investigations (Blueprint v1.3.1, Sec 4.2 & 6.1).
 *
 * Selects relevant, deduplicated evidence inside the incident time windows without mutating
 * original database records or input objects.
 */

export const DEFAULT_SLICE_OPTIONS = Object.freeze({
  logMetricPreWindowMs: 5 * 60_000,
  changeLookbackMs: 60 * 60_000,
  maxItems: 40,
  maxSeriesPoints: 12,
});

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

/**
 * Returns true when a METRIC item has a finite numeric observed `value`.
 */
export function hasValidMetricValue(item) {
  if (item?.type !== 'METRIC') return false;
  const value = item.payload?.value;
  return typeof value === 'number' && Number.isFinite(value);
}

function hasValidMetricThreshold(item) {
  const threshold = item?.payload?.threshold;
  return typeof threshold === 'number' && Number.isFinite(threshold);
}

/**
 * Returns true only when a METRIC evidence item has valid finite numeric `value` and `threshold`
 * fields and `value >= threshold`. Missing or invalid threshold/value never count as a breach.
 */
export function isThresholdBreachingMetric(item) {
  return (
    hasValidMetricValue(item) &&
    hasValidMetricThreshold(item) &&
    item.payload.value >= item.payload.threshold
  );
}

function collectLogTraceIds(item) {
  const ids = [];
  if (typeof item?.traceId === 'string' && item.traceId.trim()) {
    ids.push(item.traceId.trim());
  }
  if (typeof item?.payload?.traceId === 'string' && item.payload.traceId.trim()) {
    ids.push(item.payload.traceId.trim());
  }
  if (Array.isArray(item?.payload?.traceIds)) {
    for (const tid of item.payload.traceIds) {
      if (typeof tid === 'string' && tid.trim()) ids.push(tid.trim());
    }
  }
  return ids;
}

function cloneEvidenceForSlice(item, maxSeriesPoints) {
  const cloned = structuredClone(item);
  if (
    cloned.type === 'METRIC' &&
    cloned.payload &&
    Array.isArray(cloned.payload.series) &&
    cloned.payload.series.length > maxSeriesPoints
  ) {
    cloned.payload.series = cloned.payload.series.slice(-maxSeriesPoints);
  }
  return cloned;
}

function compareChronological(a, b) {
  return toEpochMs(a.timestamp) - toEpochMs(b.timestamp) || String(a.id).localeCompare(String(b.id));
}

function normalizeOptions(options = {}) {
  const merged = { ...DEFAULT_SLICE_OPTIONS, ...options };
  const maxItems = Number(merged.maxItems);
  const maxSeriesPoints = Number(merged.maxSeriesPoints);
  const logMetricPreWindowMs = Number(merged.logMetricPreWindowMs);
  const changeLookbackMs = Number(merged.changeLookbackMs);

  if (!Number.isInteger(maxItems) || maxItems < 1) {
    throw new RangeError('maxItems must be a positive integer');
  }
  if (!Number.isInteger(maxSeriesPoints) || maxSeriesPoints < 1) {
    throw new RangeError('maxSeriesPoints must be a positive integer');
  }
  if (!Number.isFinite(logMetricPreWindowMs) || logMetricPreWindowMs < 0) {
    throw new RangeError('logMetricPreWindowMs must be a non-negative number');
  }
  if (!Number.isFinite(changeLookbackMs) || changeLookbackMs < 0) {
    throw new RangeError('changeLookbackMs must be a non-negative number');
  }

  return {
    logMetricPreWindowMs,
    changeLookbackMs,
    maxItems,
    maxSeriesPoints,
  };
}

/**
 * Slices and prioritizes incident evidence deterministically.
 */
export function sliceIncidentTelemetry({ incident, evidence = [], options = {} }) {
  if (!incident || typeof incident !== 'object') {
    throw new TypeError('incident object is required');
  }
  if (!Array.isArray(evidence)) {
    throw new TypeError('evidence must be an array');
  }

  const opts = normalizeOptions(options);
  const startedAtMs = toEpochMs(incident.startedAt);
  const detectedAtMs = toEpochMs(incident.detectedAt);

  if (startedAtMs === null || detectedAtMs === null) {
    throw new RangeError('incident.startedAt and incident.detectedAt must be valid dates');
  }

  const excluded = {
    invalid: [],
    outOfWindow: [],
    duplicates: [],
    noise: [],
    capped: [],
  };

  // 1. Time-window filter (Blueprint 4.2): upper bound strictly incident.detectedAt.
  const inWindow = [];
  for (const item of evidence) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id.length === 0) {
      excluded.invalid.push({ id: item?.id ?? null, reason: 'invalid_evidence_item' });
      continue;
    }

    const ts = toEpochMs(item.timestamp);
    if (ts === null) {
      excluded.invalid.push({ id: item.id, reason: 'invalid_timestamp' });
      continue;
    }

    const lookbackMs =
      item.type === 'CHANGE' ? opts.changeLookbackMs : opts.logMetricPreWindowMs;
    const minTs = startedAtMs - lookbackMs;

    if (ts < minTs || ts > detectedAtMs) {
      excluded.outOfWindow.push({
        id: item.id,
        type: item.type,
        timestamp: item.timestamp,
      });
      continue;
    }

    inWindow.push(item);
  }

  // Sort deterministically before deduplication so the earliest ID wins consistently.
  const ordered = [...inWindow].sort(compareChronological);

  // 2. Deduplicate identical IDs and identical semantic records while preserving original IDs.
  const seenIds = new Set();
  const seenSignatures = new Set();
  const deduped = [];

  for (const item of ordered) {
    if (seenIds.has(item.id)) {
      excluded.duplicates.push({ id: item.id, reason: 'duplicate_id' });
      continue;
    }
    const ts = toEpochMs(item.timestamp);
    const sig = `${item.type}|${item.service}|${ts}|${item.traceId ?? ''}|${item.summary ?? ''}`;
    if (seenSignatures.has(sig)) {
      excluded.duplicates.push({ id: item.id, reason: 'duplicate_content' });
      continue;
    }
    seenIds.add(item.id);
    seenSignatures.add(sig);
    deduped.push(item);
  }

  // 3. Collect trace IDs from in-window ERROR and WARN logs so correlated trace context can be kept.
  const errorOrWarnTraceIds = new Set();
  for (const item of deduped) {
    if (item.type !== 'LOG') continue;
    const level = getLogLevel(item);
    if (level === 'ERROR' || level === 'WARN') {
      for (const tid of collectLogTraceIds(item)) {
        errorOrWarnTraceIds.add(tid);
      }
    }
  }

  // 4. Separate mandatory evidence from optional context and noise.
  const mandatory = [];
  const optional = [];

  for (const item of deduped) {
    if (item.type === 'CHANGE') {
      mandatory.push(item);
      continue;
    }

    if (item.type === 'LOG') {
      const level = getLogLevel(item);
      if (level === 'ERROR') {
        mandatory.push(item);
      } else if (level === 'WARN') {
        optional.push({ priority: 1, item });
      } else {
        const hasCorrelatedTrace = collectLogTraceIds(item).some((tid) =>
          errorOrWarnTraceIds.has(tid),
        );
        if (hasCorrelatedTrace) {
          optional.push({ priority: 2, item });
        } else {
          excluded.noise.push({ id: item.id, type: item.type, reason: 'uncorrelated_non_error_log' });
        }
      }
      continue;
    }

    if (item.type === 'METRIC') {
      if (!hasValidMetricValue(item)) {
        excluded.invalid.push({
          id: item.id,
          type: item.type,
          reason: 'invalid_metric_value',
        });
      } else if (isThresholdBreachingMetric(item)) {
        mandatory.push(item);
      } else {
        // Preserve below-threshold and incomplete-threshold metrics as contextual evidence.
        optional.push({ priority: 3, item });
      }
      continue;
    }

    excluded.invalid.push({ id: item.id, reason: `unsupported_type:${String(item.type)}` });
  }

  // 5. Enforce maxItems on optional items only; mandatory evidence is never silently dropped.
  const sortedOptional = [...optional].sort(
    (a, b) => a.priority - b.priority || compareChronological(a.item, b.item),
  );

  const capExceededByMandatory = mandatory.length > opts.maxItems;
  const optionalBudget = Math.max(0, opts.maxItems - mandatory.length);
  const keptOptional = sortedOptional.slice(0, optionalBudget).map((entry) => entry.item);
  const droppedOptional = sortedOptional.slice(optionalBudget).map((entry) => entry.item);

  for (const dropped of droppedOptional) {
    excluded.capped.push({ id: dropped.id, type: dropped.type, reason: 'max_items_cap' });
  }

  const keptSorted = [...mandatory, ...keptOptional].sort(compareChronological);
  const slicedEvidence = keptSorted.map((item) =>
    cloneEvidenceForSlice(item, opts.maxSeriesPoints),
  );

  // 6. Compute deterministic signal summary for T1 pre-check and downstream stages.
  const firstErrorByService = {};
  const breachedMetricsByService = {};
  const breachedMetricIds = [];
  const contextualMetricIds = [];
  const metricStatuses = {};
  const candidateServices = new Set();

  for (const item of slicedEvidence) {
    if (item.type === 'LOG' && getLogLevel(item) === 'ERROR') {
      candidateServices.add(item.service);
      if (!firstErrorByService[item.service]) {
        firstErrorByService[item.service] = {
          id: item.id,
          timestamp: item.timestamp,
          summary: item.summary,
        };
      }
    } else if (item.type === 'METRIC' && hasValidMetricValue(item)) {
      const validThreshold = hasValidMetricThreshold(item);
      const thresholdBreached = isThresholdBreachingMetric(item);

      metricStatuses[item.id] = {
        service: item.service,
        metric: item.payload?.metric ?? null,
        value: item.payload.value,
        threshold: validThreshold ? item.payload.threshold : null,
        thresholdBreached,
        status: thresholdBreached
          ? 'BREACH'
          : validThreshold
          ? 'BELOW_THRESHOLD'
          : 'MISSING_OR_INVALID_THRESHOLD',
      };

      if (thresholdBreached) {
        breachedMetricIds.push(item.id);
        candidateServices.add(item.service);
        if (!breachedMetricsByService[item.service]) {
          breachedMetricsByService[item.service] = [];
        }
        breachedMetricsByService[item.service].push({
          id: item.id,
          metric: item.payload.metric,
          value: item.payload.value,
          threshold: item.payload.threshold,
          timestamp: item.timestamp,
        });
      } else {
        contextualMetricIds.push(item.id);
      }
    }
  }

  const candidateRootCauseServices = [...candidateServices].sort();

  return {
    incident: structuredClone(incident),
    slicedEvidence,
    excluded,
    stats: {
      inputCount: evidence.length,
      keptCount: slicedEvidence.length,
      mandatoryCount: mandatory.length,
      optionalKeptCount: keptOptional.length,
      maxItems: opts.maxItems,
      capExceededByMandatory,
      droppedInvalid: excluded.invalid.length,
      droppedOutOfWindow: excluded.outOfWindow.length,
      droppedDuplicates: excluded.duplicates.length,
      droppedNoise: excluded.noise.length,
      droppedCapped: excluded.capped.length,
    },
    signals: {
      errorOrWarnTraceIds: [...errorOrWarnTraceIds].sort(),
      firstErrorByService,
      breachedMetricsByService,
      breachedMetricIds,
      contextualMetricIds,
      metricStatuses,
      candidateRootCauseServices,
      t1Triggered: candidateRootCauseServices.length === 0,
    },
  };
}

/**
 * Loads an incident and its `evidence` relation from Prisma and slices its telemetry.
 * Returns null if the incident does not exist.
 */
export async function sliceIncidentFromDb(prisma, incidentId, options = {}) {
  const record = await prisma.incident.findUnique({
    where: { id: incidentId },
    include: {
      evidence: {
        orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
      },
    },
  });

  if (!record) return null;

  const { evidence, ...incident } = record;
  return sliceIncidentTelemetry({ incident, evidence, options });
}
