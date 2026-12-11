import { describe, expect, it } from 'vitest';
import { dryRunApprovedAction, parseActionCommand } from '../src/services/executor.service.js';
import { RECOVERY_QUIET_MS, shouldResolve } from '../src/services/incident.service.js';

describe('parseActionCommand', () => {
  it('parses the dry-run rollback command the engine proposes', () => {
    expect(parseActionCommand('config set payment.db.pool_max 20 --service payment-service --dry-run')).toEqual({
      service: 'payment',
      key: 'payment.db.pool_max',
      value: 20,
    });
  });

  it('parses booleans and plain strings', () => {
    expect(parseActionCommand('config set inventory.accepting_traffic true --service inventory-service')).toMatchObject({ value: true });
    expect(parseActionCommand('config set inventory.ledger.schema v1 --service inventory-service --dry-run')).toMatchObject({ value: 'v1' });
  });

  it('refuses anything that is not exactly that shape', () => {
    expect(parseActionCommand('kubectl rollout undo deployment/payment')).toBeNull();
    expect(parseActionCommand('config set a.b 1 --service payment-service; rm -rf /')).toBeNull();
    expect(parseActionCommand('config set a.b 1 --service unknown-service')).toBeNull();
    expect(parseActionCommand('config set a;b 1 --service payment-service')).toBeNull();
  });
});

describe('dryRunApprovedAction', () => {
  it('skips unsupported commands without applying a mutation', async () => {
    const r = await dryRunApprovedAction({ id: 'ACT-001', dryRunCommand: 'kubectl scale --replicas=3' });
    expect(r.status).toBe('SKIPPED');
  });

  it('only returns a preview for a valid dry-run command', async () => {
    const action = { id: 'ACT-001', dryRunCommand: 'config set payment.db.pool_max 20 --service payment-service --dry-run' };
    expect(await dryRunApprovedAction(action)).toMatchObject({
      status: 'DRY_RUN',
      target: 'payment-service',
      command: action.dryRunCommand,
    });
  });
});

describe('shouldResolve', () => {
  const now = new Date('2026-12-06T10:10:00.000Z');
  const ago = (ms) => new Date(now.getTime() - ms);
  it('needs an approved action and a quiet period since the last error', () => {
    expect(shouldResolve({ decidedAt: ago(RECOVERY_QUIET_MS + 1000), lastErrorAt: ago(RECOVERY_QUIET_MS + 1000), now })).toBe(true);
    expect(shouldResolve({ decidedAt: ago(10_000), lastErrorAt: ago(60_000), now })).toBe(false); // just approved
    expect(shouldResolve({ decidedAt: ago(90_000), lastErrorAt: ago(5_000), now })).toBe(false); // still failing
    expect(shouldResolve({ decidedAt: null, lastErrorAt: null, now })).toBe(false); // nothing approved
  });
});
