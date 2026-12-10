import { DECOY, RESETS, RESET_AUTHOR, SCENARIOS, applyStep } from '../../../microservices/shared/scenarios.js';
import { env } from '../config/env.js';

/**
 * Queries `/admin/config` across all configured microservices.
 */
export async function getSandboxStatus() {
  const entries = await Promise.all(
    Object.entries(env.serviceUrls).map(async ([name, url]) => {
      try {
        const res = await fetch(`${url}/admin/config`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return [name, { reachable: false, status: res.status }];
        const config = await res.json();
        return [name, { reachable: true, config }];
      } catch (err) {
        return [name, { reachable: false, error: err.message }];
      }
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * Updates a runtime config key on a microservice via `POST /admin/config`.
 */
export async function setServiceConfig(service, { key, value, author, rolloutId }) {
  if (!env.serviceUrls[service]) throw new Error(`Unknown microservice: ${service}`);
  return applyStep(env.serviceUrls, { service, key, value, author, rolloutId });
}

/**
 * Injects one of the fault scenarios (fault1..fault5), optionally followed by the decoy flag change.
 */
export async function injectFault({ fault = 'fault1', includeDecoy = false } = {}) {
  const scenario = SCENARIOS[fault];
  if (!scenario) {
    const err = new Error(`Unsupported fault scenario: ${fault} (use ${Object.keys(SCENARIOS).join(', ')})`);
    err.status = 400;
    throw err;
  }
  const results = [];
  for (const step of scenario.steps) results.push(await applyStep(env.serviceUrls, step));
  const decoy = includeDecoy ? await applyStep(env.serviceUrls, DECOY) : null;
  return { fault, title: scenario.title, primary: results[0], decoy };
}

/**
 * Restores all microservice fault configs back to healthy defaults.
 */
export async function resetSandbox() {
  const results = {};
  for (const r of RESETS) results[`${r.service}:${r.key}`] = await applyStep(env.serviceUrls, { ...r, ...RESET_AUTHOR });
  return results;
}
