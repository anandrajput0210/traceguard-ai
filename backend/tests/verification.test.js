import { describe, expect, it } from 'vitest';
import { serializeEvaluationRun, serializeInvestigation } from '../src/services/alert.service.js';
import { summarizeVerification } from '../src/services/verification.service.js';

describe('summarizeVerification', () => {
  it('counts valid and invalid citations and failed rules', () => {
    const s = summarizeVerification([
      { verified: true, failedRules: [] },
      { verified: false, failedRules: ['CAUSAL_ORDER', 'NOT_RELEVANT'] },
      { verified: false, failedRules: ['NOT_FOUND'] },
    ]);
    expect(s.total).toBe(3);
    expect(s.valid).toBe(1);
    expect(s.invalid).toBe(2);
    expect(s.byRule.CAUSAL_ORDER).toBe(1);
    expect(s.byRule.NOT_FOUND).toBe(1);
    expect(s.byRule.OFF_TOPOLOGY).toBe(0);
  });

  it('handles no citations (abstention)', () => {
    expect(summarizeVerification([]).total).toBe(0);
  });
});

describe('internal columns stay out of the frozen API', () => {
  it('serializeInvestigation drops modelName and verificationSummary', () => {
    const out = serializeInvestigation({ id: 101, incidentId: 'INC-001', modelName: 'm', verificationSummary: { total: 1 }, citations: [] });
    expect('modelName' in out).toBe(false);
    expect('verificationSummary' in out).toBe(false);
    expect(out.id).toBe('INV-101');
  });

  it('serializeEvaluationRun drops modelName', () => {
    expect(serializeEvaluationRun({ id: 1, scenarioId: 'S1', modelName: 'm' })).toEqual({ id: 1, scenarioId: 'S1' });
  });
});
