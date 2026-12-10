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
npm run demo -- --fault=fault2 --approve  # also confirm + approve the fix, apply it, watch the incident resolve
npm run demo:reset                        # restore healthy config
```

An incident that was resolved through an approved action is closed, so the next fault starts a new incident at once.
After a manual `demo:reset` the old incident stays active for 5 minutes and absorbs new errors: wait before the next run.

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

## Closing the loop (approve = execute)

`POST /api/actions/:id/decide` with `APPROVE` now also runs the approved action against the sandbox and returns
`{ action, execution: { status: APPLIED | FAILED | SKIPPED, detail } }`. Only commands of the form
`config set <key> <value> --service <name>` run; anything else is SKIPPED. The change appears as a CHANGE event
(author `traceguard (approved by <name>)`). 45 s after the last error the incident becomes RESOLVED.
Disable execution with `EXECUTE_APPROVED_ACTIONS=false`. The decision itself stays append-only in the audit trail.

## Honest limits

- The microservices and the payment DB pool are simulated.
- The engine is rule-based (provider `NON_AI_FALLBACK`); the Gemini engine plugs into the same slot.
- Execution only touches the sandbox microservices.
