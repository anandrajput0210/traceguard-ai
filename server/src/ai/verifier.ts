export type FailedRule =
  | 'NOT_FOUND'
  | 'OUT_OF_WINDOW'
  | 'OFF_TOPOLOGY'
  | 'CAUSAL_ORDER'
  | 'NOT_RELEVANT';

export interface VerifyInput {
  citation: { evidenceId: string; role: 'CAUSE' | 'SYMPTOM' };
  evidence: Array<{
    id: string;
    type: 'LOG' | 'METRIC' | 'CHANGE';
    service: string;
    timestamp: string;
    payload: Record<string, unknown>;
  }>;
  incident: { startedAt: string; detectedAt: string };
  suspectedService: string;
}

export interface VerifyResult {
  verified: boolean;
  failedRules: FailedRule[];
}

export function verifyCitation(input: VerifyInput): VerifyResult {
  void input;
  throw new Error('not implemented');
}
