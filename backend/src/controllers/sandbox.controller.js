import { getSandboxStatus, injectFault, resetSandbox } from '../services/sandbox.service.js';
import { isRecord, sendError, validationError } from '../utils/httpErrors.js';

/**
 * Creates Express handlers for microservice fault-injection status, triggering, and reset.
 */
export function createSandboxController() {
  return {
    async getStatus(_request, response) {
      const status = await getSandboxStatus();
      return response.json({ services: status });
    },

    async triggerFault(request, response) {
      const body = request.body ?? {};
      if (!isRecord(body)) {
        return validationError(response, 'Request body must be a JSON object');
      }
      const fault = body.fault ?? 'fault1';
      const includeDecoy = body.includeDecoy === true;
      try {
        const result = await injectFault({ fault, includeDecoy });
        return response.json(result);
      } catch (err) {
        if (err.status === 400) return validationError(response, err.message);
        return sendError(response, 502, 'SANDBOX_UNREACHABLE', err.message);
      }
    },

    async reset(_request, response) {
      try {
        const result = await resetSandbox();
        return response.json(result);
      } catch (err) {
        return sendError(response, 502, 'SANDBOX_UNREACHABLE', err.message);
      }
    },
  };
}
