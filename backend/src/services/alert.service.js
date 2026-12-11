import { actionDisplayId, investigationDisplayId } from '../utils/id.js';

const MODE_RANK = { TRACEGUARD: 0, RAW_LOG_GEMINI: 1, RULE_HEURISTIC: 2 };
const SYMPTOM_METRICS = new Set(['error_rate', 'p95_latency_ms', 'failed_checkout_rate']);

function scenarioNumber(scenarioId) {
  const n = Number(scenarioId.replace(/^\D+/, ''));
  return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
}

/**
 * Contract order for GET /api/evaluations: scenario number, then mode
 * (TRACEGUARD, RAW_LOG_GEMINI, RULE_HEURISTIC), then runIndex. Returns a new array.
 */
export function sortEvaluationRuns(runs) {
  return [...runs].sort(
    (a, b) =>
      scenarioNumber(a.scenarioId) - scenarioNumber(b.scenarioId) ||
      (MODE_RANK[a.mode] ?? 99) - (MODE_RANK[b.mode] ?? 99) ||
      a.runIndex - b.runIndex,
  );
}

export const isErrorLog = (e) => e.type === 'LOG' && e.payload?.level === 'ERROR';
export const isWarnLog = (e) => e.type === 'LOG' && e.payload?.level === 'WARN';
export const isMetricBreach = (e) => e.type === 'METRIC';

/**
 * An alert is an ERROR log or a metric threshold breach.
 */
export const isAlert = (e) => isErrorLog(e) || isMetricBreach(e);

/**
 * Symptom metrics start an incident; saturation metrics (e.g. db_pool_utilization) provide context only.
 */
export const isSymptomBreach = (e) =>
  isMetricBreach(e) && SYMPTOM_METRICS.has(String(e.payload?.metric));

/**
 * Services exhibiting symptoms (ERROR/WARN logs or metric breaches; CHANGE events do not count).
 */
export function affectedServices(rows) {
  return [...new Set(rows.filter((e) => isAlert(e) || isWarnLog(e)).map((e) => e.service))].sort();
}

/**
 * Serializes an Investigation record with display IDs ("INV-101") for API responses.
 */
export function serializeInvestigation(investigation) {
  // modelName and verificationSummary are internal columns: the frozen API contract does not include them.
  const { modelName: _modelName, verificationSummary: _verificationSummary, ...contractFields } = investigation;
  return {
    ...contractFields,
    id: investigationDisplayId(investigation.id),
    citations: (investigation.citations ?? []).map((citation) => ({
      ...citation,
      investigationId: investigationDisplayId(citation.investigationId),
    })),
  };
}

/**
 * Serializes an Action record with display IDs ("ACT-001", "INV-101") for API responses.
 */
export function serializeAction(action) {
  return {
    ...action,
    id: actionDisplayId(action.id),
    investigationId: investigationDisplayId(action.investigationId),
  };
}

/**
 * Serializes an EvaluationRun for GET /api/evaluations (drops the internal modelName column).
 */
export function serializeEvaluationRun(run) {
  const { modelName: _modelName, ...contractFields } = run;
  return contractFields;
}
