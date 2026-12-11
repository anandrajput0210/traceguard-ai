import { Prisma } from '@prisma/client';
import { serializeAction, serializeInvestigation } from './alert.service.js';

const citationsInOrder = { citations: { orderBy: { id: 'asc' } } };

function isImmutableActionTriggerError(error) {
  let message = error instanceof Error ? error.message : '';
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    message += ` ${JSON.stringify(error.meta ?? {})}`;
  }
  return /actions row \d+ is immutable once (APPROVED_DRY_RUN|APPROVED|BLOCKED)/i.test(message);
}

/**
 * Reviews a HYPOTHESIS investigation (CONFIRM or REJECT).
 */
export async function reviewInvestigation(prisma, investigationId, { decision, reviewedBy, reason }) {
  const result = await prisma.$transaction(async (transaction) => {
    const existing = await transaction.investigation.findUnique({
      where: { id: investigationId },
      select: { id: true, status: true, auditTrail: true },
    });
    if (!existing) return { kind: 'not-found' };
    if (existing.status !== 'HYPOTHESIS') return { kind: 'invalid-state' };

    const status = decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED';
    const timestamp = new Date();
    const auditEntry = {
      actor: reviewedBy,
      previousStatus: existing.status,
      newStatus: status,
      reason:
        reason?.trim() ||
        `Investigation ${decision === 'CONFIRM' ? 'confirmed' : 'rejected'} by reviewer`,
      timestamp: timestamp.toISOString(),
    };
    const auditTrail = [...(Array.isArray(existing.auditTrail) ? existing.auditTrail : []), auditEntry];
    const updatedRows = await transaction.investigation.updateMany({
      where: { id: investigationId, status: 'HYPOTHESIS' },
      data: {
        status,
        reviewedBy,
        reviewedAt: timestamp,
        auditTrail,
      },
    });
    if (updatedRows.count !== 1) return { kind: 'invalid-state' };

    const investigation = await transaction.investigation.findUnique({
      where: { id: investigationId },
      include: citationsInOrder,
    });
    if (!investigation) return { kind: 'not-found' };
    return { kind: 'updated', investigation: serializeInvestigation(investigation) };
  });

  return result;
}

/**
 * Records a final human decision (APPROVE or BLOCK) on a pending action.
 * Enforces the CONFIRMED investigation prerequisite and DB append-only audit immutability.
 */
export async function decideAction(prisma, actionId, { decision, decidedBy, auditNote, reason }) {
  const action = await prisma.action.findUnique({
    where: { id: actionId },
    include: { investigation: true },
  });
  if (!action) return { kind: 'not-found' };
  if (action.approvalStatus !== 'PENDING') return { kind: 'already-decided' };
  if (decision === 'APPROVE' && action.investigation.status !== 'CONFIRMED') {
    return { kind: 'invalid-state' };
  }

  try {
    const status = decision === 'APPROVE' ? 'APPROVED_DRY_RUN' : 'BLOCKED';
    const timestamp = new Date();
    const auditEntry = {
      actor: decidedBy,
      previousStatus: action.approvalStatus,
      newStatus: status,
      reason:
        reason?.trim() ||
        auditNote?.trim() ||
        (decision === 'APPROVE' ? 'Action approved by operator' : 'Action blocked by operator'),
      timestamp: timestamp.toISOString(),
    };
    const updated = await prisma.action.update({
      where: { id: action.id },
      data: {
        approvalStatus: status,
        decidedBy,
        decidedAt: timestamp,
        auditNote: typeof auditNote === 'string' ? auditNote : null,
        auditTrail: [...(Array.isArray(action.auditTrail) ? action.auditTrail : []), auditEntry],
      },
    });
    return { kind: 'updated', action: serializeAction(updated) };
  } catch (error) {
    if (isImmutableActionTriggerError(error)) {
      return { kind: 'already-decided' };
    }
    throw error;
  }
}
