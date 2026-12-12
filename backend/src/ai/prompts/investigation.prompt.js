/**
 * Structured investigation prompt builder for TraceGuard AI.
 *
 * Instructs Gemini to reason strictly over supplied redacted telemetry, distinguish
 * root causes from symptoms, cite original evidence IDs, and abstain rather than guess.
 */
import { ALLOWED_SERVICES } from '../evidence-verifier.js';

export const INVESTIGATION_SYSTEM_INSTRUCTION = `You are TraceGuard AI, a production microservices incident investigation assistant.

Your task is to analyze ONLY the structured incident telemetry provided in the prompt and produce a machine-readable JSON investigation result.

STRICT RULES:
1. Ground every claim strictly in the supplied telemetry items. NEVER invent evidence IDs, service names, configuration changes, metrics, timestamps, or root-cause claims.
2. Allowed service names are strictly: ${ALLOWED_SERVICES.join(', ')}.
3. Distinguish root causes from downstream symptoms:
   - Use citation role "CAUSE" ONLY for direct causal or root-cause evidence on the root-cause service or its direct dependency/dependent.
   - Use citation role "SYMPTOM" for downstream impact or blast-radius evidence on affected services.
4. Cite exact original evidence IDs (e.g. "CHANGE-007", "LOG-104", "METRIC-022") in citations[].evidenceId.
5. Reconstruct the chronological causal sequence (causalSequence) and explicitly note any contradictory, post-error, or unrelated evidence (contradictoryEvidence).
6. State uncertainty honestly in "uncertainty". Remember: verified evidence supports a hypothesis; it does not prove causation.
7. ABSTENTION RULE: It is ALWAYS better to abstain than to invent a root cause. If telemetry is missing, lacks corroborating evidence types, or cannot support a single root-cause service without guessing:
   - Set "status" to "INSUFFICIENT_EVIDENCE"
   - Set "rootCauseService" to null
   - Set "hypothesis" to null
   - Explain in "uncertainty" what telemetry is missing or contradictory.
8. Do NOT propose shell commands, remediation actions, or extra fields outside the required JSON schema.
9. Output ONLY valid JSON matching the schema.`;

function formatIso(value) {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? '');
}

function sanitizeEvidenceForPrompt(evidence = []) {
  return evidence.map((item) => ({
    id: item.id,
    type: item.type,
    service: item.service,
    traceId: item.traceId ?? null,
    timestamp: formatIso(item.timestamp),
    summary: item.summary,
    payload: item.payload ?? {},
  }));
}

/**
 * Builds the system instruction and user prompt for a sliced, redacted incident bundle.
 */
export function buildInvestigationPrompt({ incident, evidence = [], signals = null }) {
  if (!incident || typeof incident !== 'object') {
    throw new TypeError('incident object is required to build investigation prompt');
  }

  const promptContext = {
    incident: {
      id: incident.id,
      title: incident.title,
      severity: incident.severity,
      blastRadius: incident.blastRadius ?? null,
      alertCount: incident.alertCount ?? 0,
      startedAt: formatIso(incident.startedAt),
      detectedAt: formatIso(incident.detectedAt),
    },
    telemetrySignals: signals
      ? {
          candidateRootCauseServices: signals.candidateRootCauseServices ?? [],
          firstErrorByService: signals.firstErrorByService ?? {},
          metricStatuses: signals.metricStatuses ?? {},
        }
      : null,
    evidenceCount: evidence.length,
    evidence: sanitizeEvidenceForPrompt(evidence),
  };

  const userPrompt = [
    'Investigate the following incident using ONLY the supplied evidence items below.',
    'Return a single JSON object with keys: status, rootCauseService, hypothesis, uncertainty, causalSequence, contradictoryEvidence, citations.',
    'If evidence is insufficient or contradictory, return status="INSUFFICIENT_EVIDENCE", rootCauseService=null, hypothesis=null.',
    '',
    'INCIDENT_TELEMETRY_JSON:',
    JSON.stringify(promptContext, null, 2),
  ].join('\n');

  return {
    systemInstruction: INVESTIGATION_SYSTEM_INSTRUCTION,
    userPrompt,
  };
}
