import { isRecord, sendError } from '../utils/httpErrors.js';

/**
 * Express fallback handler for unmatched routes.
 */
export function notFoundHandler(_request, response) {
  return sendError(response, 404, 'NOT_FOUND', 'Route not found');
}

/**
 * Express error-handling middleware for malformed JSON bodies and unexpected errors.
 */
export function errorHandler(error, _request, response, _next) {
  if (isRecord(error) && error.status === 400 && error.type === 'entity.parse.failed') {
    return sendError(response, 400, 'VALIDATION_ERROR', 'Request body must be valid JSON');
  }

  console.error(error);
  return sendError(response, 500, 'INTERNAL', 'Internal server error');
}
