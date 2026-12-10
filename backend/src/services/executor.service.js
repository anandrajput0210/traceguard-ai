import { env } from '../config/env.js';
import { setServiceConfig } from './sandbox.service.js';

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
 * Executes an APPROVED action against the sandbox microservices. Never throws.
 * The dry-run command's --dry-run flag is dropped: the human approval is what authorises the real run.
 * The change shows up as a CHANGE event (author "traceguard", rolloutId "rollback-ACT-...") in the evidence.
 */
export async function executeApprovedAction(action, decidedBy) {
  const parsed = parseActionCommand(action.dryRunCommand);
  if (!parsed) {
    return { status: 'SKIPPED', detail: 'Command is not an executable config change; nothing was run.' };
  }
  try {
    const result = await setServiceConfig(parsed.service, {
      key: parsed.key,
      value: parsed.value,
      author: `traceguard (approved by ${decidedBy})`,
      rolloutId: `rollback-${action.id}`,
    });
    return {
      status: 'APPLIED',
      detail: `${parsed.key} set to ${JSON.stringify(parsed.value)} on ${parsed.service}-service${result.changed ? '' : ' (already at that value)'}`,
      appliedAt: new Date().toISOString(),
    };
  } catch (err) {
    return { status: 'FAILED', detail: `Could not apply the change: ${err.message}` };
  }
}
