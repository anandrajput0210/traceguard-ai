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
  const baseUrl = env.serviceUrls[service];
  if (!baseUrl) {
    throw new Error(`Unknown microservice: ${service}`);
  }
  const res = await fetch(`${baseUrl}/admin/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, value, author, rolloutId }),
    signal: AbortSignal.timeout(3000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error ?? `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/**
 * Injects Fault 1 (`payment.db.pool_max` 20 -> 2, optionally followed by a decoy flag).
 */
export async function injectFault({ fault = 'fault1', includeDecoy = false } = {}) {
  if (fault !== 'fault1') {
    const err = new Error(`Unsupported fault scenario: ${fault}`);
    err.status = 400;
    throw err;
  }
  const primary = await setServiceConfig('payment', {
    key: 'payment.db.pool_max',
    value: 2,
    author: 'deploy-bot',
    rolloutId: 'rollout-0412',
  });
  let decoy = null;
  if (includeDecoy) {
    decoy = await setServiceConfig('order', {
      key: 'enable_promo_banner',
      value: true,
      author: 'growth-team',
      rolloutId: 'flag-0099',
    });
  }
  return { fault, primary, decoy };
}

/**
 * Restores all microservice fault configs back to healthy defaults.
 */
export async function resetSandbox() {
  const payment = await setServiceConfig('payment', {
    key: 'payment.db.pool_max',
    value: 20,
    author: 'restore',
    rolloutId: 'rollback-0412',
  });
  const order = await setServiceConfig('order', {
    key: 'enable_promo_banner',
    value: false,
    author: 'restore',
    rolloutId: 'flag-0099-off',
  });
  return { payment, order };
}
