import { Prisma, type PrismaClient } from '@prisma/client';
import { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import { isIncidentId, sortEvaluationRuns } from './helpers';

type InvestigationWithCitations = Prisma.InvestigationGetPayload<{
  include: { citations: true };
}>;

/**
 * The AI engine (owner: Dharmendra) runs the investigation and stores it (investigation, citations,
 * proposed actions) in the database for `incidentId`. `forceFallback` is the demo switch: skip Gemini
 * and use NON_AI_FALLBACK.
 */
export type InvestigationEngine = (
  incidentId: string,
  options: { forceFallback: boolean },
) => Promise<void>;

const citationsInOrder = { citations: { orderBy: { id: 'asc' as const } } };

const notFound = (res: Response, message: string) =>
  res.status(404).json({ error: { code: 'NOT_FOUND', message } });

const validationError = (res: Response, message: string) =>
  res.status(400).json({ error: { code: 'VALIDATION_ERROR', message } });

const invalidState = (res: Response, message: string) =>
  res.status(409).json({ error: { code: 'INVALID_STATE', message } });

function parseDisplayId(value: string, prefix: 'INV' | 'ACT'): number | null {
  const match = new RegExp(`^${prefix}-(\\d+)$`).exec(value);
  if (!match) return null;

  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

function investigationDisplayId(id: number): string {
  return `INV-${id}`;
}

function actionDisplayId(id: number): string {
  return `ACT-${String(id).padStart(3, '0')}`;
}

function serializeInvestigation(investigation: InvestigationWithCitations) {
  return {
    ...investigation,
    id: investigationDisplayId(investigation.id),
    citations: investigation.citations.map((citation) => ({
      ...citation,
      investigationId: investigationDisplayId(citation.investigationId),
    })),
  };
}

function serializeAction(action: Prisma.ActionGetPayload<object>) {
  return {
    ...action,
    id: actionDisplayId(action.id),
    investigationId: investigationDisplayId(action.investigationId),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isImmutableActionTriggerError(error: unknown): boolean {
  let message = error instanceof Error ? error.message : '';
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    message += ` ${JSON.stringify(error.meta ?? {})}`;
  }
  return /actions row \d+ is immutable once (APPROVED|BLOCKED)/i.test(message);
}

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
};

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (isRecord(error) && error.status === 400 && error.type === 'entity.parse.failed') {
    response.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON' },
    });
    return;
  }

  console.error(error);
  response.status(500).json({
    error: { code: 'INTERNAL', message: 'Internal server error' },
  });
};

export function createApiRouter(
  prisma: PrismaClient,
  investigationEngine?: InvestigationEngine,
): Router {
  const router = Router();

  router.get('/incidents', async (_request, response) => {
    const incidents = await prisma.incident.findMany({
      orderBy: { startedAt: 'desc' },
      include: {
        investigations: {
          orderBy: { id: 'desc' },
          take: 1,
          select: { status: true },
        },
      },
    });

    response.json(
      incidents.map(({ investigations, ...incident }) => ({
        ...incident,
        investigationStatus: investigations[0]?.status ?? null,
      })),
    );
  });

  router.get('/incidents/:id', async (request, response) => {
    if (!isIncidentId(request.params.id)) {
      return validationError(response, 'Invalid incident id format');
    }
    const incident = await prisma.incident.findUnique({
      where: { id: request.params.id },
      include: {
        evidence: { orderBy: [{ timestamp: 'asc' }, { id: 'asc' }] },
        investigations: {
          orderBy: { id: 'desc' },
          take: 1,
          include: citationsInOrder,
        },
        actions: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!incident) return notFound(response, `Incident ${request.params.id} not found`);

    const { evidence, investigations, actions, ...incidentFields } = incident;
    const latestInvestigation = investigations[0] ?? null;

    response.json({
      incident: incidentFields,
      evidence,
      investigation: latestInvestigation
        ? serializeInvestigation(latestInvestigation)
        : null,
      actions: actions.map(serializeAction),
    });
  });

  router.post('/incidents/:id/investigate', async (request, response) => {
    if (!isIncidentId(request.params.id)) {
      return validationError(response, 'Invalid incident id format');
    }

    const body: unknown = request.body ?? {};
    if (!isRecord(body) || (body.forceFallback !== undefined && typeof body.forceFallback !== 'boolean')) {
      return validationError(response, 'forceFallback must be a boolean');
    }
    const forceFallback = body.forceFallback === true;

    const incident = await prisma.incident.findUnique({
      where: { id: request.params.id },
    });
    if (!incident) return notFound(response, `Incident ${request.params.id} not found`);

    const findLatest = () =>
      prisma.investigation.findFirst({
        where: { incidentId: incident.id },
        orderBy: { id: 'desc' },
        include: citationsInOrder,
      });

    const respondWith = async (investigation: InvestigationWithCitations, status: 200 | 201) => {
      const actions = await prisma.action.findMany({
        where: { investigationId: investigation.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return response.status(status).json({
        investigation: serializeInvestigation(investigation),
        actions: actions.map(serializeAction),
      });
    };

    // No engine wired yet: replay the stored investigation (e.g. INV-101) so the whole UI flow
    // works. This ignores forceFallback; the X-Engine header tells the client it was a replay.
    if (!investigationEngine) {
      const existing = await findLatest();
      if (existing) {
        response.setHeader('X-Engine', 'replay');
        return respondWith(existing, 200);
      }
      return response.status(501).json({
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'AI investigation engine pending integration from /server/src/ai',
        },
      });
    }

    // Engine wired: every call runs a NEW investigation (contract: 201).
    await investigationEngine(incident.id, { forceFallback });
    const created = await findLatest();
    if (!created) {
      throw new Error('Investigation engine completed without storing an investigation');
    }
    return respondWith(created, 201);
  });

  router.post('/investigations/:id/review', async (request, response) => {
    const investigationId = parseDisplayId(request.params.id, 'INV');
    if (investigationId === null) {
      return validationError(response, 'Invalid investigation id format');
    }

    const body: unknown = request.body;
    if (
      !isRecord(body) ||
      (body.decision !== 'CONFIRM' && body.decision !== 'REJECT') ||
      typeof body.reviewedBy !== 'string' ||
      body.reviewedBy.trim().length === 0
    ) {
      return validationError(
        response,
        'decision must be CONFIRM or REJECT and reviewedBy must be non-empty',
      );
    }

    const decision = body.decision;
    const reviewedBy = body.reviewedBy.trim();
    const updated = await prisma.$transaction(async (transaction) => {
      const existing = await transaction.investigation.findUnique({
        where: { id: investigationId },
        select: { id: true, status: true },
      });
      if (!existing) return { kind: 'not-found' as const };
      if (existing.status !== 'HYPOTHESIS') return { kind: 'invalid-state' as const };

      const status = decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED';
      const result = await transaction.investigation.updateMany({
        where: { id: investigationId, status: 'HYPOTHESIS' },
        data: {
          status,
          reviewedBy,
          reviewedAt: new Date(),
        },
      });
      if (result.count !== 1) return { kind: 'invalid-state' as const };

      const investigation = await transaction.investigation.findUnique({
        where: { id: investigationId },
        include: citationsInOrder,
      });
      if (!investigation) return { kind: 'not-found' as const };
      return { kind: 'updated' as const, investigation };
    });

    if (updated.kind === 'not-found') {
      return notFound(response, `Investigation ${request.params.id} not found`);
    }
    if (updated.kind === 'invalid-state') {
      return invalidState(response, 'Investigation can only be reviewed while HYPOTHESIS');
    }

    response.json({ investigation: serializeInvestigation(updated.investigation) });
  });

  router.post('/actions/:id/decide', async (request, response) => {
    const actionId = parseDisplayId(request.params.id, 'ACT');
    if (actionId === null) return validationError(response, 'Invalid action id format');

    const body: unknown = request.body;
    if (
      !isRecord(body) ||
      (body.decision !== 'APPROVE' && body.decision !== 'BLOCK') ||
      typeof body.decidedBy !== 'string' ||
      body.decidedBy.trim().length === 0 ||
      (body.auditNote !== undefined && typeof body.auditNote !== 'string')
    ) {
      return validationError(
        response,
        'decision must be APPROVE or BLOCK and decidedBy must be non-empty',
      );
    }

    const action = await prisma.action.findUnique({
      where: { id: actionId },
      include: { investigation: true },
    });
    if (!action) return notFound(response, `Action ${request.params.id} not found`);
    if (action.approvalStatus !== 'PENDING') {
      return response.status(409).json({
        error: {
          code: 'ALREADY_DECIDED',
          message: 'Action is immutable once APPROVED or BLOCKED',
        },
      });
    }
    if (body.decision === 'APPROVE' && action.investigation.status !== 'CONFIRMED') {
      return invalidState(response, 'Action can only be approved after investigation is CONFIRMED');
    }

    try {
      const updated = await prisma.action.update({
        where: { id: action.id },
        data: {
          approvalStatus: body.decision === 'APPROVE' ? 'APPROVED' : 'BLOCKED',
          decidedBy: body.decidedBy.trim(),
          decidedAt: new Date(),
          auditNote: typeof body.auditNote === 'string' ? body.auditNote : null,
        },
      });
      return response.json({ action: serializeAction(updated) });
    } catch (error) {
      if (isImmutableActionTriggerError(error)) {
        return response.status(409).json({
          error: {
            code: 'ALREADY_DECIDED',
            message: 'Action is immutable once APPROVED or BLOCKED',
          },
        });
      }
      throw error;
    }
  });

  router.get('/evaluations', async (_request, response) => {
    // Real rows only. Never substitute the illustrative mock here: an empty table means
    // "no benchmark has been run yet", and the UI shows that state itself.
    const runs = await prisma.evaluationRun.findMany();
    response.json(sortEvaluationRuns(runs));
  });

  return router;
}
