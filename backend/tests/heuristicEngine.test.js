import { describe, expect, it } from 'vitest';
import { buildInvestigation } from '../src/ai/heuristicEngine.js';

const at = (s) => new Date(`2026-12-06T10:${s}.000Z`);
const ev = (id, type, service, s, summary, payload = {}) => ({ id, type, service, timestamp: at(s), summary, payload });
const incident = { startedAt: at('01:02'), detectedAt: at('03:30') };

const fault1 = [
  ev('CHANGE-1000', 'CHANGE', 'payment-service', '00:00', 'payment.db.pool_max changed from 20 to 2 (rollout-0412)', { key: 'payment.db.pool_max', oldValue: 20, newValue: 2 }),
  ev('LOG-1001', 'LOG', 'payment-service', '01:02', 'ERROR Timeout acquiring connection from pool after 5000ms (pool_max=2, active=2, waiting=14)', { level: 'ERROR' }),
  ev('METRIC-1002', 'METRIC', 'payment-service', '01:05', 'db_pool_utilization reached 100% (threshold 95%)', { metric: 'db_pool_utilization' }),
  ev('LOG-1003', 'LOG', 'order-service', '01:10', 'ERROR checkout failed: payment-service returned 503', { level: 'ERROR' }),
  ev('CHANGE-1004', 'CHANGE', 'order-service', '02:30', 'enable_promo_banner changed from false to true (flag-0099)', { key: 'enable_promo_banner', oldValue: false, newValue: true }),
];

describe('buildInvestigation (rule-based engine)', () => {
  it('names the pool_max change as cause, rejects the decoy flag, and proposes a dry-run rollback', () => {
    const r = buildInvestigation(fault1, incident);
    expect(r.status).toBe('HYPOTHESIS');
    expect(r.rootCauseService).toBe('payment-service');
    expect(r.hypothesis).toContain('payment.db.pool_max');
    expect(r.hypothesis).toContain('order-service');
    expect(r.citations.find((c) => c.evidenceId === 'CHANGE-1000')).toMatchObject({ role: 'CAUSE', verified: true, failedRules: [] });
    const decoy = r.citations.find((c) => c.evidenceId === 'CHANGE-1004');
    expect(decoy.verified).toBe(false);
    expect(decoy.failedRules).toEqual(expect.arrayContaining(['CAUSAL_ORDER', 'NOT_RELEVANT']));
    expect(r.action.dryRunCommand).toBe('config set payment.db.pool_max 20 --service payment-service --dry-run');
  });

  it('abstains when there are errors but no change to cite', () => {
    const r = buildInvestigation(fault1.filter((e) => e.type !== 'CHANGE'), incident);
    expect(r.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(r.rootCauseService).toBeNull();
    expect(r.action).toBeNull();
  });

  it('abstains when the only change came after the errors began', () => {
    const r = buildInvestigation(fault1.filter((e) => e.id !== 'CHANGE-1000'), incident);
    expect(r.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(r.citations.find((c) => c.evidenceId === 'CHANGE-1004').failedRules).toContain('CAUSAL_ORDER');
  });

  it('abstains when there are no errors at all', () => {
    expect(buildInvestigation([fault1[0]], incident).status).toBe('INSUFFICIENT_EVIDENCE');
  });
});

describe('rollbacks and other faults', () => {
  const rollback = ev('CHANGE-0999', 'CHANGE', 'payment-service', '00:30', 'payment.db.pool_max changed from 2 to 20 (rollback-manual)', {
    key: 'payment.db.pool_max', oldValue: 2, newValue: 20, author: 'restore', rolloutId: 'rollback-manual',
  });

  it('never names an earlier rollback as the cause: a silent fault still abstains', () => {
    const r = buildInvestigation([rollback, ...fault1.filter((e) => e.type !== 'CHANGE')], incident);
    expect(r.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(r.citations.find((c) => c.evidenceId === 'CHANGE-0999')).toMatchObject({ verified: false, failedRules: ['NOT_RELEVANT'] });
  });

  it('still finds the real cause when an older rollback is in the evidence', () => {
    expect(buildInvestigation([rollback, ...fault1], incident).rootCauseService).toBe('payment-service');
  });

  it('names an inventory schema change from ledger errors (fault2)', () => {
    const r = buildInvestigation(
      [
        ev('CHANGE-2000', 'CHANGE', 'inventory-service', '00:00', 'inventory.ledger.schema changed from v1 to v2 (rollout-0501)', { key: 'inventory.ledger.schema', oldValue: 'v1', newValue: 'v2', author: 'deploy-bot', rolloutId: 'rollout-0501' }),
        ev('LOG-2001', 'LOG', 'inventory-service', '01:02', 'ERROR reserve failed: ledger schema v2 incompatible with stock table', { level: 'ERROR' }),
        ev('LOG-2002', 'LOG', 'order-service', '01:03', 'ERROR checkout failed: inventory-service 500', { level: 'ERROR' }),
      ],
      incident,
    );
    expect(r.rootCauseService).toBe('inventory-service');
    expect(r.action.dryRunCommand).toBe('config set inventory.ledger.schema v1 --service inventory-service --dry-run');
  });
});
