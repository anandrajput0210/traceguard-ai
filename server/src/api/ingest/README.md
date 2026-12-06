# Sandbox ingestion and clustering

`npm run server:live` = the API plus two background loops (owner: @anandrajput0210):

1. **Poller** (every 3 s, `INGEST_POLL_MS`): `GET /telemetry?since=<cursor>` on each sandbox service
   (`ORDER_URL`, `PAYMENT_URL`, `INVENTORY_URL`, default localhost 4001-4003) and stores evidence:
   - logs: only WARN/ERROR, repeats grouped into one row (`payload.occurrences`, `lastSeenAt`, `traceIds`)
   - metrics: only threshold breaches, at most one per minute per metric, with a `series` for charts
   - changes: all of them
   IDs (`LOG-1000+`, `METRIC-1000+`, `CHANGE-1000+`) are minted by the database trigger. Each row has
   `payload.sourceSeq`, so a restart resumes from the highest stored value without duplicates.
2. **Clusterer** (every 10 s, `CLUSTER_INTERVAL_MS`), Blueprint 4.2:
   - 5+ ERROR log lines in 60 s with no active incident creates `INC-002` and up
   - `startedAt` = earliest ERROR log or symptom breach (error rate, latency, failed checkouts); pool saturation does not count
   - `detectedAt` = when the clusterer noticed; `alertCount` = ERROR lines + metric breaches
   - LOG/METRIC evidence from 5 min before `startedAt` and CHANGE events from 60 min before are attached (`incidentId`)
   - later evidence joins the incident while it received evidence in the last 5 minutes (one incident, not many)

Run order: `docker compose up -d --build` (or the four `node sandbox/...` commands), then `npm run server:live`,
then `node sandbox/inject.mjs fault1`. About 15 s after the injected change the first errors appear and an incident follows.

Limits: no automatic resolving of incidents; the title only lists affected services (it never names a root cause, that is TraceGuard's job).
The pure logic in `ingestLogic.ts` is unit-tested; the poller and clusterer need the database and are not covered by tests yet.
