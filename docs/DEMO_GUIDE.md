# Demo guide

## Start everything

```bash
docker compose up -d --build        # postgres + the 3 microservices + traffic (or: npm run start:all -- --with-traffic)
npm run prisma:seed
npm run backend:live                # API + telemetry ingest + clustering + rule-based engine
```

## One-command demo

```bash
npm run demo                              # fault1: inject, wait for the incident, investigate, print the result
npm run demo -- --fault=fault3            # choose fault1..fault5
npm run demo -- --fault=fault2 --approve  # also confirm + approve the dry-run fix (a preview; nothing is applied)
npm run demo:reset                        # restore healthy config
```

Approving is a dry run, so it does not resolve the incident. An incident with evidence in the last 5 minutes absorbs new
errors: after `demo:reset`, wait about 5 minutes before the next fault (the script waits for you), or start from a fresh database.

## Fault scenarios

| Fault | What changes | Expected result |
|---|---|---|
| `fault1` | `payment.db.pool_max` 20 -> 2 (config rollout) | cause: payment-service pool size |
| `fault2` | `inventory.ledger.schema` v1 -> v2 (bad deploy), ~40% of reservations fail | cause: inventory-service schema |
| `fault3` | `payment.gateway.latency_ms` 0 -> 4000 (slow upstream), saturates the payment pool | cause: payment gateway latency (not the pool size) |
| `fault4` | `inventory.accepting_traffic` true -> false (maintenance rollout), 503s | cause: inventory-service traffic flag |
| `fault5` | pool_max 20 -> 2 with **no change event** | abstains: INSUFFICIENT_EVIDENCE |

Every scenario is followed (after `--decoy-after` seconds, default 20) by the decoy `enable_promo_banner` flag change on order-service.
It happens after the first error and is unrelated, so the investigation rejects it (`CAUSAL_ORDER + NOT_RELEVANT`).
Reset changes (author `restore`) and TraceGuard's own rollback (`rollback-ACT-...`) are never treated as causes.

## Approval is a dry run

`POST /api/actions/:id/decide` with `APPROVE` stores `APPROVED_DRY_RUN`, appends an audit entry and returns
`{ action, auditTrail, execution: { status: DRY_RUN | SKIPPED, detail, command, target } }`. Nothing is applied to the sandbox:
the preview shows what the rollback would do. `BLOCK` stores `BLOCKED`. Decided actions are immutable (database trigger).

## Honest limits

- The microservices and the payment DB pool are simulated.
- The engine is rule-based (provider `NON_AI_FALLBACK`); the Gemini engine plugs into the same slot.
- Approval never changes a service: it records the decision and previews the command (dry run only).

## Recording-day runbook (one continuous take, no cuts)

Before the call (30 min):
1. `docker compose up -d postgres`, `npm run prisma:migrate`, `npm run prisma:seed -- --with-investigation`.
2. `npm run start:all -- --with-traffic`, then `npm run backend:live` (or `npm run backend:ai` once the AI engine is merged), then `npm run dev:client`.
3. `frontend/.env`: `VITE_ENABLE_MOCK_FALLBACK=false`. The sidebar must say "Live Backend".
4. `npm run demo:reset`, then wait 6 minutes with traffic running so no earlier incident is active.
5. Take a database snapshot: `docker exec traceguard-postgres pg_dump -U traceguard traceguard > good.sql`.
6. Rehearse the whole flow once. Keep a screen recording of a clean run as a backup (not as a substitute).

During the demo (2 to 3 minutes):
1. Sandbox page: inject Fault 1. Say what changed (payment pool 20 to 2).
2. Incidents page: the incident appears in 5 to 30 s (many alerts, one incident). Open it, click investigate.
3. Show the verified cause, open one evidence item, and the rejected decoy with its rule. Say the status is HYPOTHESIS.
4. Confirm the investigation, then approve the action: show the dry-run preview and the audit trail.
5. If time remains, show an earlier Fault 5 incident that abstained (insufficient evidence). Run it before the call, not live.
Avoid the Dashboard page's latency charts: they are derived, not measured.
