import { Router } from 'express';
import { createApprovalController } from '../controllers/approval.controller.js';
import { validateDisplayIdParam } from '../middleware/validate.js';

/**
 * Action approval routes mounted under `/api/actions`.
 */
export function createApprovalRoutes(prisma, options = {}) {
  const router = Router();
  const controller = createApprovalController(prisma, options);

  router.post('/:id/decide', validateDisplayIdParam('ACT', 'action'), controller.decideAction);

  return router;
}
