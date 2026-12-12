/**
 * Structured output schema and strict runtime validator for Gemini investigation responses
 * (docs/contracts.md Sec 2; TraceGuard AI Blueprint v1.3.1).
 *
 * Ensures invalid, malformed, or out-of-contract AI output—including any attempt to inject
 * arbitrary database fields—is rejected before persistence.
 */
import { ALLOWED_SERVICES } from './evidence-verifier.js';

export const ALLOWED_INVESTIGATION_STATUSES = Object.freeze([
  'HYPOTHESIS',
  'INSUFFICIENT_EVIDENCE',
]);

export const ALLOWED_CITATION_ROLES = Object.freeze(['CAUSE', 'SYMPTOM']);

export const FIELD_LIMITS = Object.freeze({
  MAX_HYPOTHESIS_LEN: 2000,
  MAX_UNCERTAINTY_LEN: 1000,
  MAX_EVIDENCE_ID_LEN: 64,
  MIN_CLAIM_LEN: 3,
  MAX_CLAIM_LEN: 600,
  MAX_CITATIONS: 20,
  MAX_SEQUENCE_ITEMS: 12,
  MAX_SEQUENCE_ITEM_LEN: 300,
  MAX_CONTRADICTION_ITEMS: 10,
});

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'status',
  'rootCauseService',
  'hypothesis',
  'uncertainty',
  'citations',
  'causalSequence',
  'contradictoryEvidence',
]);

const ALLOWED_CITATION_KEYS = new Set(['evidenceId', 'role', 'claimText']);

const ALLOWED_SERVICE_SET = new Set(ALLOWED_SERVICES);
const ALLOWED_STATUS_SET = new Set(ALLOWED_INVESTIGATION_STATUSES);
const ALLOWED_ROLE_SET = new Set(ALLOWED_CITATION_ROLES);

/**
 * Gemini `responseSchema` compatible definition (no SDK import required).
 */
export const GEMINI_INVESTIGATION_SCHEMA = Object.freeze({
  type: 'OBJECT',
  required: ['status', 'rootCauseService', 'hypothesis', 'uncertainty', 'citations'],
  properties: {
    status: {
      type: 'STRING',
      enum: ALLOWED_INVESTIGATION_STATUSES,
    },
    rootCauseService: {
      type: 'STRING',
      nullable: true,
      enum: ALLOWED_SERVICES,
    },
    hypothesis: {
      type: 'STRING',
      nullable: true,
    },
    uncertainty: {
      type: 'STRING',
    },
    causalSequence: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    contradictoryEvidence: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    citations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['evidenceId', 'role', 'claimText'],
        properties: {
          evidenceId: { type: 'STRING' },
          role: { type: 'STRING', enum: ALLOWED_CITATION_ROLES },
          claimText: { type: 'STRING' },
        },
      },
    },
  },
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateStringList(arr, fieldName, maxItems, maxItemLen, errors) {
  if (arr === undefined) return [];
  if (!Array.isArray(arr)) {
    errors.push(`${fieldName} must be an array of strings`);
    return [];
  }
  if (arr.length > maxItems) {
    errors.push(`${fieldName} exceeds maximum length of ${maxItems}`);
    return [];
  }
  const out = [];
  for (let i = 0; i < arr.length; i += 1) {
    if (typeof arr[i] !== 'string' || arr[i].trim().length === 0) {
      errors.push(`${fieldName}[${i}] must be a non-empty string`);
      continue;
    }
    const trimmed = arr[i].trim();
    if (trimmed.length > maxItemLen) {
      errors.push(`${fieldName}[${i}] exceeds ${maxItemLen} characters`);
      continue;
    }
    out.push(trimmed);
  }
  return out;
}

/**
 * Validates a parsed Gemini investigation object against frozen contracts and bounds.
 */
export function validateInvestigationResponse(raw) {
  const errors = [];

  if (!isPlainObject(raw)) {
    return { valid: false, value: null, errors: ['Response must be a JSON object'] };
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      errors.push(`Unexpected property '${key}' is not permitted`);
    }
  }

  if (typeof raw.status !== 'string' || !ALLOWED_STATUS_SET.has(raw.status)) {
    errors.push(
      `status must be one of: ${ALLOWED_INVESTIGATION_STATUSES.join(', ')}`,
    );
  }

  const status = raw.status;

  // Validate rootCauseService nullability and enum membership.
  if (raw.rootCauseService !== null && typeof raw.rootCauseService !== 'string') {
    errors.push('rootCauseService must be a valid ServiceName string or null');
  } else if (
    typeof raw.rootCauseService === 'string' &&
    !ALLOWED_SERVICE_SET.has(raw.rootCauseService)
  ) {
    errors.push(
      `rootCauseService '${raw.rootCauseService}' must be one of: ${ALLOWED_SERVICES.join(', ')}`,
    );
  }

  if (status === 'INSUFFICIENT_EVIDENCE' && raw.rootCauseService !== null) {
    errors.push('rootCauseService must be null when status is INSUFFICIENT_EVIDENCE');
  }
  if (status === 'HYPOTHESIS' && raw.rootCauseService === null) {
    errors.push('rootCauseService must be non-null when status is HYPOTHESIS');
  }

  // Validate hypothesis nullability and length.
  let normalizedHypothesis = null;
  if (raw.hypothesis !== null && raw.hypothesis !== undefined) {
    if (typeof raw.hypothesis !== 'string') {
      errors.push('hypothesis must be a string or null');
    } else {
      const trimmed = raw.hypothesis.trim();
      if (trimmed.length > FIELD_LIMITS.MAX_HYPOTHESIS_LEN) {
        errors.push(`hypothesis exceeds ${FIELD_LIMITS.MAX_HYPOTHESIS_LEN} characters`);
      } else if (trimmed.length > 0) {
        normalizedHypothesis = trimmed;
      }
    }
  } else if (raw.hypothesis === undefined) {
    errors.push('hypothesis property is required (string or null)');
  }

  if (status === 'HYPOTHESIS' && normalizedHypothesis === null) {
    errors.push('hypothesis must be a non-empty string when status is HYPOTHESIS');
  }
  if (status === 'INSUFFICIENT_EVIDENCE' && normalizedHypothesis !== null) {
    errors.push('hypothesis must be null when status is INSUFFICIENT_EVIDENCE');
  }

  // Validate uncertainty.
  let normalizedUncertainty = '';
  if (typeof raw.uncertainty !== 'string' || raw.uncertainty.trim().length === 0) {
    errors.push('uncertainty must be a non-empty string');
  } else {
    normalizedUncertainty = raw.uncertainty.trim();
    if (normalizedUncertainty.length > FIELD_LIMITS.MAX_UNCERTAINTY_LEN) {
      errors.push(`uncertainty exceeds ${FIELD_LIMITS.MAX_UNCERTAINTY_LEN} characters`);
    }
  }

  // Validate citations array.
  const normalizedCitations = [];
  if (!Array.isArray(raw.citations)) {
    errors.push('citations must be an array');
  } else if (raw.citations.length > FIELD_LIMITS.MAX_CITATIONS) {
    errors.push(`citations exceeds maximum count of ${FIELD_LIMITS.MAX_CITATIONS}`);
  } else {
    if (status === 'HYPOTHESIS' && raw.citations.length === 0) {
      errors.push('citations must contain at least 1 citation when status is HYPOTHESIS');
    }
    for (let i = 0; i < raw.citations.length; i += 1) {
      const c = raw.citations[i];
      if (!isPlainObject(c)) {
        errors.push(`citations[${i}] must be an object`);
        continue;
      }
      for (const cKey of Object.keys(c)) {
        if (!ALLOWED_CITATION_KEYS.has(cKey)) {
          errors.push(`citations[${i}] has unexpected property '${cKey}'`);
        }
      }
      const evidenceId = typeof c.evidenceId === 'string' ? c.evidenceId.trim() : '';
      if (!evidenceId || evidenceId.length > FIELD_LIMITS.MAX_EVIDENCE_ID_LEN) {
        errors.push(
          `citations[${i}].evidenceId must be 1..${FIELD_LIMITS.MAX_EVIDENCE_ID_LEN} characters`,
        );
      }
      if (typeof c.role !== 'string' || !ALLOWED_ROLE_SET.has(c.role)) {
        errors.push(
          `citations[${i}].role must be one of: ${ALLOWED_CITATION_ROLES.join(', ')}`,
        );
      }
      const claimText = typeof c.claimText === 'string' ? c.claimText.trim() : '';
      if (
        claimText.length < FIELD_LIMITS.MIN_CLAIM_LEN ||
        claimText.length > FIELD_LIMITS.MAX_CLAIM_LEN
      ) {
        errors.push(
          `citations[${i}].claimText must be ${FIELD_LIMITS.MIN_CLAIM_LEN}..${FIELD_LIMITS.MAX_CLAIM_LEN} characters`,
        );
      }
      normalizedCitations.push({
        evidenceId,
        role: c.role,
        claimText,
      });
    }
  }

  const causalSequence = validateStringList(
    raw.causalSequence,
    'causalSequence',
    FIELD_LIMITS.MAX_SEQUENCE_ITEMS,
    FIELD_LIMITS.MAX_SEQUENCE_ITEM_LEN,
    errors,
  );
  const contradictoryEvidence = validateStringList(
    raw.contradictoryEvidence,
    'contradictoryEvidence',
    FIELD_LIMITS.MAX_CONTRADICTION_ITEMS,
    FIELD_LIMITS.MAX_SEQUENCE_ITEM_LEN,
    errors,
  );

  if (errors.length > 0) {
    return { valid: false, value: null, errors };
  }

  return {
    valid: true,
    value: {
      status,
      rootCauseService: raw.rootCauseService,
      hypothesis: normalizedHypothesis,
      uncertainty: normalizedUncertainty,
      citations: normalizedCitations,
      causalSequence,
      contradictoryEvidence,
    },
    errors: [],
  };
}

/**
 * Parses raw JSON text (or object) returned by Gemini and validates it against the schema.
 */
export function parseAndValidateInvestigationResponse(rawInput) {
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { valid: false, value: null, errors: ['Response text is empty'] };
    }
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        valid: false,
        value: null,
        errors: [`Malformed JSON: ${err instanceof Error ? err.message : 'parse error'}`],
      };
    }
    return validateInvestigationResponse(parsed);
  }

  return validateInvestigationResponse(rawInput);
}
