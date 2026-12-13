# AI engine integration (Member 3)

The backend loads your engine automatically. You do not edit `backend/src/server.js`.

## How it is loaded

`backend/src/engine.js` looks for `backend/src/ai/investigator.js` when the server starts with `--engine=auto`
(`npm run backend:ai`). If the file is missing, broken or throws at runtime, the rule-based engine
(`backend/src/ai/heuristicEngine.js`, provider `NON_AI_FALLBACK`) answers instead. `npm run backend:live` uses the rule-based engine only.

## What `investigator.js` must export

```js
export function createInvestigator(prisma) {
  return async function investigate(incidentId, { forceFallback } = {}) {
    // read the incident's evidence, call Gemini, verify the citations,
    // store Investigation + Citations + Actions, set the incident status to INVESTIGATING
  };
}
```

`createInvestigator` may be a named or the default export. The controller reads the stored investigation back by itself,
so return nothing. Throw on failure: the loader then falls back.

## What to store

- `Investigation`: `provider` (`GEMINI`), `rootCauseService`, `hypothesis`, `uncertainty`, `status` (`HYPOTHESIS`, or
  `INSUFFICIENT_EVIDENCE` with no root cause and no action), `tokensUsed`, `latencyMs`, `modelName`,
  `verificationSummary` (use `summarizeVerification(citations)` from `backend/src/services/verification.service.js`).
- `Citation`: `evidenceId`, `role` (`CAUSE` or `SYMPTOM`), `claimText`, `verified`, `failedRules` (empty when verified;
  never empty when not). Keep rejected citations: the UI shows them. Rules: `NOT_FOUND`, `OUT_OF_WINDOW`,
  `OFF_TOPOLOGY`, `CAUSAL_ORDER`, `NOT_RELEVANT`.
- `Action` (only when a verified cause exists): `title` and `dryRunCommand` in the exact form
  `config set <key> <value> --service <name>-service --dry-run`. Status starts `PENDING`.

`modelName` and `verificationSummary` are internal columns: the API strips them.

## Rules the demo depends on

- Fault 5 (a silent change with no CHANGE event) must abstain: `INSUFFICIENT_EVIDENCE`, no action.
- The decoy flag change (`enable_promo_banner`, after the first error) must come back as a rejected citation.
- A rollback or restore change is never a cause.
- Missing or invalid Gemini key, timeout (about 10 to 15 s), rate limit or malformed JSON: throw, so the fallback runs.
- Redact secrets and PII before sending evidence to Gemini. This is not built yet, so use sandbox data only.

## Try it

```
npm run start:all -- --with-traffic
npm run backend:ai
npm run demo -- --fault=fault1
npm run demo -- --fault=fault5
npm test
```

Benchmark results go into `evaluation_runs` (unique on `scenarioId, mode, runIndex`: upsert on re-runs). Rows with a
`SAMPLE-` scenario id are illustrative seed data and must never be mixed with real runs.

## Contracts

API shapes are in `docs/contracts.md`.
