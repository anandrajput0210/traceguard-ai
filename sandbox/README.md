# Sandbox (fault-injection testbed)

Three small services plus a load generator. This is **not** the product: it produces realistic telemetry and
changes so TraceGuard has something to investigate. Node 22 built-ins only, so there is nothing to install.

```
loadgen --> order-service :4001 --> inventory-service :4003   (reserve stock)
                                \--> payment-service   :4002   (take payment, bounded DB pool)
                                 on payment failure: inventory /release (compensating call)
```

## Run

Docker (everything, including Postgres):

```bash
docker compose up -d --build
```

Without Docker (four terminals, from the repo root):

```bash
node sandbox/services/inventory.mjs
node sandbox/services/payment.mjs
node sandbox/services/order.mjs
node sandbox/loadgen.mjs
```

## Fault 1: database pool exhaustion (mirrors fixture INC-001)

```bash
node sandbox/inject.mjs fault1             # CHANGE: payment.db.pool_max 20 -> 2, decoy flag after 150 s
node sandbox/inject.mjs fault1 --decoy-after=60
node sandbox/inject.mjs fault1 --no-decoy
node sandbox/inject.mjs reset              # restore pool_max=20 and the promo flag
node sandbox/inject.mjs status             # print each service's config
```

What happens with the default 12 checkouts/s (pool of 2 serves about 8/s): payment requests queue, about
10-15 s later they start timing out (`Timeout acquiring connection from pool after 5000ms (pool_max=2, ...)`),
`db_pool_utilization` sits at 100%, order-service checkouts fail with 502, and inventory-service logs
`reservation released after failed checkout`. The decoy `enable_promo_banner` change on order-service comes
after the first error, so TraceGuard must reject it (`CAUSAL_ORDER`, `NOT_RELEVANT`).

## Telemetry API (what the ingester polls)

Every service exposes:

| Endpoint | Purpose |
|---|---|
| `GET /health` | liveness |
| `GET /telemetry?since=<cursor>` | `{ service, now, cursor, logs[], metrics[], changes[] }`; pass the returned `cursor` as `since` next time |
| `GET /admin/config` | current config values |
| `POST /admin/config` | `{ key, value, author?, rolloutId? }`, records a CHANGE event |

Record shapes (all have `timestamp`, `service`, `seq`):
- log: `level`, `logger`, `message`, `traceId?`, extras (for pool timeouts: `poolMax`, `active`, `waiting`)
- metric: `metric`, `unit`, `value`, `threshold?`, extras. Metrics: `request_rate`, `error_rate`, `p95_latency_ms` (all services), `db_pool_utilization` (payment), `failed_checkout_rate` (order), `reservation_release_rate` (inventory)
- change: `changeType` (`config` | `feature_flag`), `key`, `oldValue`, `newValue`, `author`, `rolloutId`

One checkout has one `traceId` across order, inventory and payment logs.

## Honest limits

- The payment "database pool" is simulated in memory (fixed size, FIFO queue, acquire timeout); there is no
  real database behind the sandbox. Queueing, timeouts and cascading failures are real behaviour of the running services.
- Only Fault 1 exists so far. Faults 2-5 (bad config rollout, upstream latency, retry storm, missing telemetry) are next.
- Env: `METRIC_INTERVAL_MS` (default 5000), `LOAD_RPS` (default 12), `PORT`, `PAYMENT_URL`, `INVENTORY_URL`, `ORDER_URL`.
