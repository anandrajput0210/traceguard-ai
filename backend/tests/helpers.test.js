import { describe, expect, it } from 'vitest';
import { sortEvaluationRuns } from '../src/services/alert.service.js';
import { isIncidentId } from '../src/utils/id.js';

describe('sortEvaluationRuns', () => {
  it('sorts scenarios numerically, then mode in contract order, then runIndex', () => {
    const run = (scenarioId, mode, runIndex) => ({ scenarioId, mode, runIndex });
    const shuffled = [
      run('S10', 'TRACEGUARD', 1),
      run('S2', 'RULE_HEURISTIC', 1),
      run('S2', 'RAW_LOG_GEMINI', 2),
      run('S1', 'TRACEGUARD', 1),
      run('S2', 'TRACEGUARD', 3),
      run('S2', 'RAW_LOG_GEMINI', 1),
    ];
    expect(sortEvaluationRuns(shuffled).map((r) => `${r.scenarioId}/${r.mode}/${r.runIndex}`)).toEqual([
      'S1/TRACEGUARD/1',
      'S2/TRACEGUARD/3',
      'S2/RAW_LOG_GEMINI/1',
      'S2/RAW_LOG_GEMINI/2',
      'S2/RULE_HEURISTIC/1',
      'S10/TRACEGUARD/1',
    ]);
  });

  it('does not mutate its input', () => {
    const input = [
      { scenarioId: 'S2', mode: 'TRACEGUARD', runIndex: 1 },
      { scenarioId: 'S1', mode: 'TRACEGUARD', runIndex: 1 },
    ];
    sortEvaluationRuns(input);
    expect(input[0]?.scenarioId).toBe('S2');
  });
});

describe('isIncidentId', () => {
  it('accepts INC-001 and INC-1002, rejects garbage', () => {
    expect(isIncidentId('INC-001')).toBe(true);
    expect(isIncidentId('INC-1002')).toBe(true);
    expect(isIncidentId('banana')).toBe(false);
    expect(isIncidentId('INC-')).toBe(false);
    expect(isIncidentId('inc-001')).toBe(false);
    expect(isIncidentId('INC-001; DROP')).toBe(false);
  });
});
