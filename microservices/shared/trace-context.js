import { randomBytes } from 'node:crypto';

/**
 * Generates a unique distributed trace identifier matching TraceGuard's format.
 */
export const newTraceId = () => `trace-${randomBytes(4).toString('hex')}`;

/**
 * Extracts `x-trace-id` from incoming headers or generates a fresh trace ID.
 */
export function getTraceId(headers = {}) {
  const incoming = headers['x-trace-id'];
  return typeof incoming === 'string' && incoming.trim() ? incoming.trim() : newTraceId();
}

/**
 * Builds outbound HTTP headers carrying trace propagation metadata.
 */
export function traceHeaders(traceId) {
  return {
    'content-type': 'application/json',
    'x-trace-id': traceId,
  };
}
