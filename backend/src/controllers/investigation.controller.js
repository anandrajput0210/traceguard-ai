import { serializeAction, serializeEvaluationRun, serializeInvestigation, sortEvaluationRuns } from '../services/alert.service.js';
import { reviewInvestigation as applyInvestigationReview } from '../services/approval.service.js';
import { invalidState, isRecord, notFound, sendError, validationError } from '../utils/httpErrors.js';

const citationsInOrder = { citations: { orderBy: { id: 'asc' } } };

/**
 * Creates Express handlers for investigations, investigation reviews, and evaluation runs.
 */
export function createInvestigationController(prisma, investigationEngine) {
  return {
    async investigateIncident(request, response) {
      const body = request.body ?? {};
      if (!isRecord(body) || (body.forceFallback !== undefined && typeof body.forceFallback !== 'boolean')) {
        return validationError(response, 'forceFallback must be a boolean');
      }
      const forceFallback = body.forceFallback === true;

      const incident = await prisma.incident.findUnique({
        where: { id: request.params.id },
      });
      if (!incident) {
        return notFound(response, `Incident ${request.params.id} not found`);
      }

      const findLatest = () =>
        prisma.investigation.findFirst({
          where: { incidentId: incident.id },
          orderBy: { id: 'desc' },
          include: citationsInOrder,
        });

      const respondWith = async (investigation, status) => {
        const actions = await prisma.action.findMany({
          where: { investigationId: investigation.id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        return response.status(status).json({
          investigation: serializeInvestigation(investigation),
          actions: actions.map(serializeAction),
        });
      };

      // No AI engine wired yet: replay the stored investigation (e.g. INV-101) so the UI flow works.
      if (!investigationEngine) {
        const existing = await findLatest();
        if (existing) {
          response.setHeader('X-Engine', 'replay');
          return respondWith(existing, 200);
        }
        return sendError(
          response,
          501,
          'NOT_IMPLEMENTED',
          'AI investigation engine pending integration from /backend/src/ai',
        );
      }

      await investigationEngine(incident.id, { forceFallback });
      const created = await findLatest();
      if (!created) {
        throw new Error('Investigation engine completed without storing an investigation');
      }
      return respondWith(created, 201);
    },

    async reviewInvestigation(request, response) {
      const body = request.body;
      if (
        !isRecord(body) ||
        (body.decision !== 'CONFIRM' && body.decision !== 'REJECT') ||
        typeof body.reviewedBy !== 'string' ||
        body.reviewedBy.trim().length === 0 ||
        (body.reason !== undefined && typeof body.reason !== 'string')
      ) {
        return validationError(
          response,
          'decision must be CONFIRM or REJECT and reviewedBy must be non-empty',
        );
      }

      const updated = await applyInvestigationReview(prisma, request.parsedId, {
        decision: body.decision,
        reviewedBy: body.reviewedBy.trim(),
        reason:
          body.reason?.trim() ||
          `Investigation ${body.decision === 'CONFIRM' ? 'confirmed' : 'rejected'} by reviewer`,
      });

      if (updated.kind === 'not-found') {
        return notFound(response, `Investigation ${request.params.id} not found`);
      }
      if (updated.kind === 'invalid-state') {
        return invalidState(response, 'Investigation can only be reviewed while HYPOTHESIS');
      }
      return response.json({
        investigation: updated.investigation,
        auditTrail: updated.investigation.auditTrail,
      });
    },

    async listEvaluations(_request, response) {
      const runs = await prisma.evaluationRun.findMany();
      return response.json(sortEvaluationRuns(runs).map(serializeEvaluationRun));
    },
  };
}
