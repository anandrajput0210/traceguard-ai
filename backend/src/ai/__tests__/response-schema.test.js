import { describe, expect, it } from 'vitest';
import {
  GEMINI_INVESTIGATION_SCHEMA,
  parseAndValidateInvestigationResponse,
  validateInvestigationResponse,
} from '../response-schema.js';
import {
  INVESTIGATION_SYSTEM_INSTRUCTION,
  buildInvestigationPrompt,
} from '../prompts/investigation.prompt.js';

function makeValidPayload(overrides = {}) {
  return {
    status: 'HYPOTHESIS',
    rootCauseService: 'payment-service',
    hypothesis:
      'Payment Service exhausted its connection pool after payment.db.pool_max was lowered from 20 to 2.',
    uncertainty:
      'Consistent with verified evidence, not proven; coincident traffic spikes cannot be excluded.',
    causalSequence: [
      'CHANGE-007 reduced payment.db.pool_max from 20 to 2 at 10:00:00Z',
      'LOG-104 recorded connection acquisition timeout at 10:01:02Z',
    ],
    contradictoryEvidence: ['CHANGE-008 occurred after first error and is an unrelated feature flag'],
    citations: [
      {
        evidenceId: 'CHANGE-007',
        role: 'CAUSE',
        claimText: 'payment.db.pool_max was lowered from 20 to 2 before the first error.',
      },
      {
        evidenceId: 'LOG-104',
        role: 'CAUSE',
        claimText: 'Payment Service logged connection acquisition timeout at 10:01:02Z.',
      },
    ],
    ...overrides,
  };
}

describe('GEMINI_INVESTIGATION_SCHEMA & validateInvestigationResponse', () => {
  it('accepts a valid HYPOTHESIS payload and valid INSUFFICIENT_EVIDENCE abstention', () => {
    expect(GEMINI_INVESTIGATION_SCHEMA.required).toEqual([
      'status',
      'rootCauseService',
      'hypothesis',
      'uncertainty',
      'citations',
    ]);

    const validHyp = validateInvestigationResponse(makeValidPayload());
    expect(validHyp.valid).toBe(true);
    expect(validHyp.value.rootCauseService).toBe('payment-service');
    expect(validHyp.value.citations).toHaveLength(2);

    const validAbstain = validateInvestigationResponse({
      status: 'INSUFFICIENT_EVIDENCE',
      rootCauseService: null,
      hypothesis: null,
      uncertainty: 'No ERROR logs or threshold-breaching metrics found in slice window.',
      citations: [],
    });
    expect(validAbstain.valid).toBe(true);
    expect(validAbstain.value.rootCauseService).toBeNull();
    expect(validAbstain.value.hypothesis).toBeNull();
  });

  it('rejects disallowed services, invalid status/role enums, and nullability mismatches', () => {
    expect(
      validateInvestigationResponse(makeValidPayload({ rootCauseService: 'billing-service' })).valid,
    ).toBe(false);

    expect(
      validateInvestigationResponse(makeValidPayload({ status: 'CONFIRMED' })).valid,
    ).toBe(false);

    expect(
      validateInvestigationResponse(
        makeValidPayload({ status: 'INSUFFICIENT_EVIDENCE', rootCauseService: 'payment-service', hypothesis: null }),
      ).valid,
    ).toBe(false);

    expect(
      validateInvestigationResponse(
        makeValidPayload({ status: 'INSUFFICIENT_EVIDENCE', rootCauseService: null, hypothesis: 'Guessing cause' }),
      ).valid,
    ).toBe(false);

    expect(
      validateInvestigationResponse(makeValidPayload({ citations: [] })).valid,
    ).toBe(false);

    expect(
      validateInvestigationResponse(
        makeValidPayload({
          citations: [{ evidenceId: 'LOG-104', role: 'ROOT', claimText: 'Invalid role' }],
        }),
      ).valid,
    ).toBe(false);
  });

  it('rejects arbitrary AI-generated database fields and malformed JSON strings', () => {
    const withExtraField = makeValidPayload();
    withExtraField.reviewedBy = 'auto-approve';
    const resExtra = validateInvestigationResponse(withExtraField);
    expect(resExtra.valid).toBe(false);
    expect(resExtra.errors.join(' ')).toContain('reviewedBy');

    const withExtraCitationField = makeValidPayload({
      citations: [
        {
          evidenceId: 'LOG-104',
          role: 'CAUSE',
          claimText: 'Timeout occurred',
          verified: true,
        },
      ],
    });
    expect(validateInvestigationResponse(withExtraCitationField).valid).toBe(false);

    expect(parseAndValidateInvestigationResponse('{not-json').valid).toBe(false);
    expect(parseAndValidateInvestigationResponse('').valid).toBe(false);
    expect(parseAndValidateInvestigationResponse(JSON.stringify(makeValidPayload())).valid).toBe(
      true,
    );
  });
});

describe('buildInvestigationPrompt', () => {
  it('builds a grounded prompt requiring abstention over guessing and preserving evidence IDs', () => {
    expect(INVESTIGATION_SYSTEM_INSTRUCTION).toContain('INSUFFICIENT_EVIDENCE');
    expect(INVESTIGATION_SYSTEM_INSTRUCTION).toContain('better to abstain than to invent');
    expect(INVESTIGATION_SYSTEM_INSTRUCTION).toContain('payment-service');

    const { systemInstruction, userPrompt } = buildInvestigationPrompt({
      incident: {
        id: 'INC-001',
        title: 'Checkout failures',
        severity: 'P1',
        blastRadius: 'order-service, inventory-service',
        alertCount: 42,
        startedAt: '2026-12-01T10:01:02.000Z',
        detectedAt: '2026-12-01T10:03:30.000Z',
      },
      evidence: [
        {
          id: 'CHANGE-007',
          type: 'CHANGE',
          service: 'payment-service',
          traceId: null,
          timestamp: '2026-12-01T10:00:00.000Z',
          summary: 'pool_max changed from 20 to 2',
          payload: { key: 'payment.db.pool_max', oldValue: 20, newValue: 2 },
        },
      ],
      signals: {
        candidateRootCauseServices: ['payment-service'],
        firstErrorByService: {},
        metricStatuses: {},
      },
    });

    expect(systemInstruction).toBe(INVESTIGATION_SYSTEM_INSTRUCTION);
    expect(userPrompt).toContain('INC-001');
    expect(userPrompt).toContain('CHANGE-007');
    expect(userPrompt).toContain('INSUFFICIENT_EVIDENCE');
  });
});
