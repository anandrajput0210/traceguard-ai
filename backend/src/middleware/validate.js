import { isIncidentId, parseDisplayId } from '../utils/id.js';
import { validationError } from '../utils/httpErrors.js';

/**
 * Middleware validating that `:id` matches the INC-<number> format.
 */
export function validateIncidentIdParam(request, response, next) {
  if (!isIncidentId(request.params.id)) {
    return validationError(response, 'Invalid incident id format');
  }
  return next();
}

/**
 * Returns middleware validating `:id` against a prefixed display ID (e.g. INV-101, ACT-001)
 * and attaching the parsed integer to `request.parsedId`.
 */
export function validateDisplayIdParam(prefix, label) {
  return (request, response, next) => {
    const parsed = parseDisplayId(request.params.id, prefix);
    if (parsed === null) {
      return validationError(response, `Invalid ${label} id format`);
    }
    request.parsedId = parsed;
    return next();
  };
}

/**
 * Parses an optional traceId query parameter, returning undefined after sending a validation error.
 */
export function parseTraceIdQuery(request, response) {
  const traceId = request.query.traceId;
  if (traceId === undefined) return null;
  if (typeof traceId !== 'string' || traceId.trim().length === 0 || traceId.length > 256) {
    validationError(response, 'traceId must be a non-empty string of at most 256 characters');
    return undefined;
  }
  return traceId.trim();
}
