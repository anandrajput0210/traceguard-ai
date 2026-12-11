import { env } from '../config/env.js';

const SAFE_KEY = /^[\w.]+$/;

/**
 * Parses an action's command, e.g. "config set payment.db.pool_max 20 --service payment-service --dry-run".
 * Only this one shape is executable; anything else returns null and is never run.
 */
export function parseActionCommand(command) {
  const parts = String(command).trim().split(/\s+/);
  if (parts[0] !== 'config' || parts[1] !== 'set' || parts.length < 6 || parts[4] !== '--service') return null;
  const [, , key, rawValue, , rawService, ...rest] = parts;
  if (rest.some((flag) => flag !== '--dry-run') || !SAFE_KEY.test(key)) return null;
  const service = rawService.replace(/-service$/, '');
  if (!Object.hasOwn(env.serviceUrls, service)) return null;
  let value = rawValue;
  try {
    value = JSON.parse(rawValue);
  } catch {
    // not JSON: keep as a plain string such as v1
  }
  return { service, key, value };
}

/**
 * Validates and previews an approved action. It never mutates a microservice.
 */
export async function dryRunApprovedAction(action) {
  const parsed = parseActionCommand(action.dryRunCommand);
  if (!parsed) {
    return { status: 'SKIPPED', detail: 'Command is not a supported dry-run config change; nothing was run.' };
  }
  return {
    status: 'DRY_RUN',
    detail: 'Action approved for dry-run only; no live changes were applied.',
    command: action.dryRunCommand,
    target: `${parsed.service}-service`,
  };
}
