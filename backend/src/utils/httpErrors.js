/**
 * Returns true if value is a non-null, non-array plain object.
 */
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Sends a standardized JSON error response.
 */
export function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

export const notFound = (res, message) => sendError(res, 404, 'NOT_FOUND', message);

export const validationError = (res, message) => sendError(res, 400, 'VALIDATION_ERROR', message);

export const invalidState = (res, message) => sendError(res, 409, 'INVALID_STATE', message);

export const alreadyDecided = (res, message) => sendError(res, 409, 'ALREADY_DECIDED', message);
