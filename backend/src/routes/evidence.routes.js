import { Router } from 'express';
import { createEvidenceController } from '../controllers/evidence.controller.js';

export function createEvidenceRoutes(prisma) {
  const router = Router();
  const controller = createEvidenceController(prisma);
  router.get('/', controller.listEvidence);
  return router;
}
