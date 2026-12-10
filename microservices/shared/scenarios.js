// Fault scenarios for the sandbox, shared by scripts/inject-fault.js and the backend's /api/sandbox routes.
// Pure data plus one helper. `silent: true` steps change the service WITHOUT recording a CHANGE event
// (an undocumented hotfix / config drift), which is what lets TraceGuard demonstrate abstaining.

export const DECOY = { service: 'order', key: 'enable_promo_banner', value: true, author: 'growth-team', rolloutId: 'flag-0099' };

export const SCENARIOS = {
  fault1: {
    title: 'Payment DB pool shrunk by a config rollout',
    steps: [{ service: 'payment', key: 'payment.db.pool_max', value: 2, author: 'deploy-bot', rolloutId: 'rollout-0412' }],
    expect: { rootCauseService: 'payment-service', key: 'payment.db.pool_max' },
  },
  fault2: {
    title: 'Bad deploy: inventory ledger schema v2 is incompatible with the stock table',
    steps: [{ service: 'inventory', key: 'inventory.ledger.schema', value: 'v2', author: 'deploy-bot', rolloutId: 'rollout-0501' }],
    expect: { rootCauseService: 'inventory-service', key: 'inventory.ledger.schema' },
  },
  fault3: {
    title: 'Slow upstream: payment gateway latency saturates the connection pool',
    steps: [{ service: 'payment', key: 'payment.gateway.latency_ms', value: 4000, author: 'infra-bot', rolloutId: 'gateway-cutover-17' }],
    expect: { rootCauseService: 'payment-service', key: 'payment.gateway.latency_ms' },
  },
  fault4: {
    title: 'Service unavailable: inventory stopped accepting traffic after a maintenance rollout',
    steps: [{ service: 'inventory', key: 'inventory.accepting_traffic', value: false, author: 'ops-bot', rolloutId: 'maintenance-0309' }],
    expect: { rootCauseService: 'inventory-service', key: 'inventory.accepting_traffic' },
  },
  fault5: {
    title: 'Mystery: same pool exhaustion, but nothing in the change log (should abstain)',
    steps: [{ service: 'payment', key: 'payment.db.pool_max', value: 2, silent: true }],
    expect: { rootCauseService: null, key: null },
  },
};

/** Healthy defaults, restored by `reset`. Values that are already healthy are left untouched (no event). */
export const RESETS = [
  { service: 'payment', key: 'payment.db.pool_max', value: 20 },
  { service: 'payment', key: 'payment.gateway.latency_ms', value: 0 },
  { service: 'inventory', key: 'inventory.ledger.schema', value: 'v1' },
  { service: 'inventory', key: 'inventory.accepting_traffic', value: true },
  { service: 'order', key: 'enable_promo_banner', value: false },
];
export const RESET_AUTHOR = { author: 'restore', rolloutId: 'rollback-manual' };

/**
 * Applies one step to a microservice. `urls` maps 'order' | 'payment' | 'inventory' to base URLs.
 */
export async function applyStep(urls, step, { timeoutMs = 3000 } = {}) {
  const baseUrl = urls[step.service];
  if (!baseUrl) throw new Error(`Unknown microservice: ${step.service}`);
  const res = await fetch(`${baseUrl}${step.silent ? '/admin/chaos' : '/admin/config'}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: step.key, value: step.value, author: step.author, rolloutId: step.rolloutId }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error ?? `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
