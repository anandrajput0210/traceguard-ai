import { describe, expect, it, vi } from 'vitest';
import { createApprovalController } from '../src/controllers/approval.controller.js';

// Stubbed Prisma: no database needed. Proves the human-in-the-loop rules around dry-run approval.
function setup({ approvalStatus = 'PENDING', investigationStatus = 'CONFIRMED', dryRun = vi.fn(async () => ({ status: 'DRY_RUN' })) } = {}) {
  const action = { id: 1001, investigationId: 1001, approvalStatus, dryRunCommand: 'config set payment.db.pool_max 20 --service payment-service --dry-run', investigation: { status: investigationStatus } };
  const prisma = {
    action: {
      findUnique: vi.fn(async () => action),
      update: vi.fn(async ({ data }) => ({ ...action, ...data })),
    },
  };
  const controller = createApprovalController(prisma, { dryRun });
  const response = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const decide = (body) => controller.decideAction({ body, params: { id: 'ACT-1001' }, parsedId: 1001 }, response);
  return { prisma, dryRun, response, decide };
}

describe('approval safety', () => {
  it('never executes anything for BLOCK', async () => {
    const t = setup();
    await t.decide({ decision: 'BLOCK', decidedBy: 'anand' });
    expect(t.response.body.action.approvalStatus).toBe('BLOCKED');
    expect(t.dryRun).not.toHaveBeenCalled();
  });

  it('never executes when APPROVE is refused (investigation not CONFIRMED)', async () => {
    const t = setup({ investigationStatus: 'HYPOTHESIS' });
    await t.decide({ decision: 'APPROVE', decidedBy: 'anand' });
    expect(t.response.statusCode).toBe(409);
    expect(t.prisma.action.update).not.toHaveBeenCalled();
    expect(t.dryRun).not.toHaveBeenCalled();
  });

  it('never executes (or updates) an action that was already decided', async () => {
    const t = setup({ approvalStatus: 'APPROVED_DRY_RUN' });
    await t.decide({ decision: 'APPROVE', decidedBy: 'anand' });
    expect(t.response.statusCode).toBe(409);
    expect(t.prisma.action.update).not.toHaveBeenCalled();
    expect(t.dryRun).not.toHaveBeenCalled();
  });

  it('records APPROVED_DRY_RUN and reports a preview after the decision is stored', async () => {
    const t = setup();
    await t.decide({ decision: 'APPROVE', decidedBy: 'anand' });
    expect(t.response.body.action.approvalStatus).toBe('APPROVED_DRY_RUN');
    expect(t.dryRun).toHaveBeenCalledTimes(1);
    expect(t.prisma.action.update.mock.invocationCallOrder[0]).toBeLessThan(t.dryRun.mock.invocationCallOrder[0]);
    expect(t.response.body.execution.status).toBe('DRY_RUN');
  });

  it('does not require a dry-run reporter to record an approval', async () => {
    const prisma = { action: { findUnique: async () => ({ id: 1, approvalStatus: 'PENDING', investigation: { status: 'CONFIRMED' } }), update: async ({ data }) => ({ id: 1, investigationId: 1, ...data }) } };
    const controller = createApprovalController(prisma, {});
    const response = { body: null, status() { return this; }, json(b) { this.body = b; return this; } };
    await controller.decideAction({ body: { decision: 'APPROVE', decidedBy: 'a' }, params: { id: 'ACT-1' }, parsedId: 1 }, response);
    expect(response.body.execution).toBeUndefined();
  });
});
