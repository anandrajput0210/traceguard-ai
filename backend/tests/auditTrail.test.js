import { describe, expect, it, vi } from 'vitest';
import { decideAction, reviewInvestigation } from '../src/services/approval.service.js';

describe('approval audit trail', () => {
  it('persists and returns an investigation review entry', async () => {
    const existing = { id: 101, status: 'HYPOTHESIS', auditTrail: [] };
    const transaction = {
      investigation: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(existing)
          .mockImplementationOnce(async () => ({
            ...existing,
            status: 'CONFIRMED',
            citations: [],
            auditTrail: transaction.investigation.updateMany.mock.calls[0][0].data.auditTrail,
          })),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    };
    const prisma = { $transaction: vi.fn((work) => work(transaction)) };

    const result = await reviewInvestigation(prisma, 101, {
      decision: 'CONFIRM',
      reviewedBy: 'reviewer-1',
      reason: 'Evidence independently verified',
    });
    const entry = transaction.investigation.updateMany.mock.calls[0][0].data.auditTrail[0];

    expect(entry).toMatchObject({
      actor: 'reviewer-1',
      previousStatus: 'HYPOTHESIS',
      newStatus: 'CONFIRMED',
      reason: 'Evidence independently verified',
    });
    expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
    expect(result.investigation.auditTrail).toEqual([entry]);
  });

  it('persists and returns an action decision entry without changing live infrastructure', async () => {
    const action = {
      id: 1001,
      incidentId: 'INC-001',
      investigationId: 101,
      approvalStatus: 'PENDING',
      auditTrail: [],
      dryRunCommand: 'config set payment.db.pool_max 20 --service payment-service --dry-run',
      investigation: { status: 'CONFIRMED' },
    };
    const prisma = {
      action: {
        findUnique: vi.fn(async () => action),
        update: vi.fn(async ({ data }) => ({ ...action, ...data })),
      },
    };

    const result = await decideAction(prisma, 1001, {
      decision: 'APPROVE',
      decidedBy: 'operator-1',
      reason: 'Approved for a dry-run preview',
    });
    const entry = prisma.action.update.mock.calls[0][0].data.auditTrail[0];

    expect(result.action.approvalStatus).toBe('APPROVED_DRY_RUN');
    expect(entry).toMatchObject({
      actor: 'operator-1',
      previousStatus: 'PENDING',
      newStatus: 'APPROVED_DRY_RUN',
      reason: 'Approved for a dry-run preview',
    });
    expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
    expect(result.action.auditTrail).toEqual([entry]);
    expect(prisma.action.update).toHaveBeenCalledTimes(1);
  });
});
