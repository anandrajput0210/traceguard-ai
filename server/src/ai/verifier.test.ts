import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCitation, type VerifyInput } from './verifier';

const fixture = JSON.parse(
  readFileSync(join(process.cwd(), 'client', 'src', 'mock', 'inc-001.json'), 'utf8'),
) as {
  incident: { startedAt: string; detectedAt: string };
  evidence: VerifyInput['evidence'];
};

const baseInput: Omit<VerifyInput, 'citation'> = {
  evidence: fixture.evidence,
  incident: fixture.incident,
  suspectedService: 'payment-service',
};

describe('verifyCitation', () => {
  it.skip('flags NOT_FOUND for a citation without matching evidence', () => {
    const result = verifyCitation({
      ...baseInput,
      citation: { evidenceId: 'LOG-999', role: 'CAUSE' },
    });

    expect(result.failedRules).toContain('NOT_FOUND');
  });

  it.skip('flags OUT_OF_WINDOW for evidence outside the incident window', () => {
    const evidence = fixture.evidence.map((item) =>
      item.id === 'LOG-104' ? { ...item, timestamp: '2026-12-01T00:00:00.000Z' } : item,
    );
    const result = verifyCitation({
      ...baseInput,
      evidence,
      citation: { evidenceId: 'LOG-104', role: 'CAUSE' },
    });

    expect(result.failedRules).toContain('OUT_OF_WINDOW');
  });

  it.skip('flags OFF_TOPOLOGY for a cause citation from inventory-service', () => {
    const evidence = fixture.evidence.map((item) =>
      item.id === 'LOG-104' ? { ...item, service: 'inventory-service' } : item,
    );
    const result = verifyCitation({
      ...baseInput,
      evidence,
      citation: { evidenceId: 'LOG-104', role: 'CAUSE' },
    });

    expect(result.failedRules).toContain('OFF_TOPOLOGY');
  });

  it.skip('rejects CHANGE-008 for CAUSAL_ORDER', () => {
    const result = verifyCitation({
      ...baseInput,
      citation: { evidenceId: 'CHANGE-008', role: 'CAUSE' },
    });

    expect(result.failedRules).toContain('CAUSAL_ORDER');
  });

  it.skip('rejects CHANGE-008 for NOT_RELEVANT', () => {
    const result = verifyCitation({
      ...baseInput,
      citation: { evidenceId: 'CHANGE-008', role: 'CAUSE' },
    });

    expect(result.failedRules).toContain('NOT_RELEVANT');
  });

  it.skip('accepts CHANGE-007, LOG-104, and METRIC-022', () => {
    for (const evidenceId of ['CHANGE-007', 'LOG-104', 'METRIC-022']) {
      expect(
        verifyCitation({
          ...baseInput,
          citation: { evidenceId, role: 'CAUSE' },
        }),
      ).toEqual({ verified: true, failedRules: [] });
    }
  });
});
