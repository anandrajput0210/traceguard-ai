import { decideAction as applyActionDecision } from '../services/approval.service.js';
import { alreadyDecided, invalidState, isRecord, notFound, validationError } from '../utils/httpErrors.js';

/**
 * Creates Express handlers for action approval and rejection decisions.
 */
export function createApprovalController(prisma, { dryRun } = {}) {
  return {
    async decideAction(request, response) {
      const body = request.body;
      if (
        !isRecord(body) ||
        (body.decision !== 'APPROVE' && body.decision !== 'BLOCK') ||
        typeof body.decidedBy !== 'string' ||
        body.decidedBy.trim().length === 0 ||
        (body.auditNote !== undefined && typeof body.auditNote !== 'string') ||
        (body.reason !== undefined && typeof body.reason !== 'string')
      ) {
        return validationError(
          response,
          'decision must be APPROVE or BLOCK and decidedBy must be non-empty',
        );
      }

      const result = await applyActionDecision(prisma, request.parsedId, {
        decision: body.decision,
        decidedBy: body.decidedBy.trim(),
        auditNote: body.auditNote,
        reason: body.reason?.trim(),
      });

      if (result.kind === 'not-found') {
        return notFound(response, `Action ${request.params.id} not found`);
      }
      if (result.kind === 'already-decided') {
        return alreadyDecided(response, 'Action is immutable once APPROVED_DRY_RUN or BLOCKED');
      }
      if (result.kind === 'invalid-state') {
        return invalidState(response, 'Action can only be approved after investigation is CONFIRMED');
      }
      if (dryRun && body.decision === 'APPROVE') {
        const execution = await dryRun(result.action);
        return response.json({ action: result.action, auditTrail: result.action.auditTrail, execution });
      }
      return response.json({ action: result.action, auditTrail: result.action.auditTrail });
    },
  };
}
