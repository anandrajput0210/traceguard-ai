/**
 * Checks whether a value matches the incident display ID format (e.g. INC-001).
 */
export function isIncidentId(value) {
  return typeof value === 'string' && /^INC-\d+$/.test(value);
}

/**
 * Parses a display ID like "INV-101" or "ACT-001" into a safe integer, or returns null.
 */
export function parseDisplayId(value, prefix) {
  if (typeof value !== 'string') return null;
  const match = new RegExp(`^${prefix}-(\\d+)$`).exec(value);
  if (!match) return null;

  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

/**
 * Formats a numeric investigation ID as "INV-<id>".
 */
export function investigationDisplayId(id) {
  return `INV-${id}`;
}

/**
 * Formats a numeric action ID as "ACT-<zero-padded id>".
 */
export function actionDisplayId(id) {
  return `ACT-${String(id).padStart(3, '0')}`;
}

/**
 * Computes the next live incident ID (INC-001 is the seeded fixture, so live incidents start at INC-002).
 */
export function nextIncidentId(existingIds) {
  const max = Math.max(1, ...existingIds.map((id) => Number(/^INC-(\d+)$/.exec(id)?.[1] ?? 0)));
  return `INC-${String(max + 1).padStart(3, '0')}`;
}
