export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api';

export const ENABLE_MOCK_FALLBACK =
  (import.meta.env.VITE_ENABLE_MOCK_FALLBACK ?? 'true') !== 'false';

export const POLL_INTERVAL_MS = 8000;

export const SEVERITY_META = {
  P1: {
    key: 'P1',
    code: 'P1',
    label: 'Critical',
    badgeClass: 'bg-[#B91C1C] text-white border-[#991B1B]',
    darkBadgeClass: 'bg-red-950/80 text-red-300 border-red-700/60',
    dotClass: 'bg-red-500',
  },
  P2: {
    key: 'P2',
    code: 'P2',
    label: 'High',
    badgeClass: 'bg-[#F87171] text-white border-[#EF4444]',
    darkBadgeClass: 'bg-amber-950/70 text-amber-300 border-amber-700/50',
    dotClass: 'bg-amber-400',
  },
  P3: {
    key: 'P3',
    code: 'P3',
    label: 'Low',
    badgeClass: 'bg-[#60A5FA] text-white border-[#3B82F6]',
    darkBadgeClass: 'bg-sky-950/70 text-sky-300 border-sky-700/50',
    dotClass: 'bg-sky-400',
  },
};

export const INVESTIGATION_STATUS_META = {
  UNINVESTIGATED: {
    label: 'Uninvestigated',
    lightClass: 'bg-slate-100 text-slate-600 border-slate-200',
    darkClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
  HYPOTHESIS: {
    label: 'AI Hypothesis',
    lightClass: 'bg-purple-50 text-purple-700 border-purple-200',
    darkClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  },
  INSUFFICIENT_EVIDENCE: {
    label: 'Abstained',
    lightClass: 'bg-amber-50 text-amber-700 border-amber-200',
    darkClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  CONFIRMED: {
    label: 'Confirmed',
    lightClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    darkClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  REJECTED: {
    label: 'Rejected',
    lightClass: 'bg-rose-50 text-rose-700 border-rose-200',
    darkClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

export const MICROSERVICES = [
  { id: 'order-service', key: 'order', name: 'Order Service', role: 'Checkout Orchestrator', port: 4001 },
  { id: 'payment-service', key: 'payment', name: 'Payment Service', role: 'Gateway & Billing', port: 4002 },
  { id: 'inventory-service', key: 'inventory', name: 'Inventory Service', role: 'Stock Reservation', port: 4003 },
];

// Matches microservices/shared/scenarios.js and docs/DEMO_GUIDE.md (fault1..fault5)
export const FAULT_SCENARIOS = [
  {
    id: 'fault1',
    fault: 'fault1',
    title: 'Fault 1 — DB Pool Exhaustion',
    service: 'payment-service',
    configKey: 'payment.db.pool_max',
    description: 'Shrinks payment.db.pool_max from 20 to 2 via config rollout (rollout-0412).',
    badge: 'pool_max = 2',
  },
  {
    id: 'fault2',
    fault: 'fault2',
    title: 'Fault 2 — Bad Schema Deploy',
    service: 'inventory-service',
    configKey: 'inventory.ledger.schema',
    description: 'Sets inventory.ledger.schema to v2 causing ~40% reservation failures.',
    badge: 'schema = v2',
  },
  {
    id: 'fault3',
    fault: 'fault3',
    title: 'Fault 3 — Payment Gateway Latency',
    service: 'payment-service',
    configKey: 'payment.gateway.latency_ms',
    description: 'Injects 4,000ms upstream gateway delay saturating payment DB pool.',
    badge: '4000ms Delay',
  },
  {
    id: 'fault4',
    fault: 'fault4',
    title: 'Fault 4 — Service Unavailable',
    service: 'inventory-service',
    configKey: 'inventory.accepting_traffic',
    description: 'Sets inventory.accepting_traffic=false returning HTTP 503s on /reserve.',
    badge: 'HTTP 503',
  },
  {
    id: 'fault5',
    fault: 'fault5',
    title: 'Fault 5 — Silent Drift (Abstain Test)',
    service: 'payment-service',
    configKey: 'payment.db.pool_max (silent)',
    description: 'Shrinks pool_max=2 without a CHANGE log; TraceGuard must abstain.',
    badge: 'Abstain Test',
  },
];

export const FAULT_TYPES = [
  { id: 'all', label: 'All Fault Types' },
  { id: 'DB_POOL_EXHAUSTION', label: 'DB Pool Exhaustion' },
  { id: 'BAD_CONFIG_ROLLOUT', label: 'Bad Config Rollout' },
  { id: 'UPSTREAM_LATENCY_SPIKE', label: 'Upstream Latency Spike' },
  { id: 'CASCADING_RETRY_STORM', label: 'Cascading Retry Storm' },
  { id: 'MISSING_TELEMETRY', label: 'Missing Telemetry (Abstain)' },
];

export const STORE_PRODUCTS = [
  {
    id: 'prod-ember-mug',
    sku: 'sku-apple',
    name: 'Ember Mug',
    subtitle: 'Hand-thrown stoneware',
    price: 34.0,
    variant: 'mug',
  },
  {
    id: 'prod-linen-tray',
    sku: 'sku-bread',
    name: 'Linen Tray',
    subtitle: 'Woven Belgian flax',
    price: 44.0,
    variant: 'tray',
  },
  {
    id: 'prod-cedar-board',
    sku: 'sku-milk',
    name: 'Cedar Board',
    subtitle: 'Oiled Pacific timber',
    price: 52.0,
    variant: 'board',
  },
  {
    id: 'prod-stoneware-pitcher',
    sku: 'sku-tea',
    name: 'Stoneware Pitcher',
    subtitle: 'Matte mineral glaze',
    price: 64.0,
    variant: 'pitcher',
  },
];
