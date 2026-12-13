# TraceGuard AI - Frozen API Contracts (v1.0)

Source of truth: `docs/TraceGuard_AI_Blueprint_v1.3.1.pdf`, section 7.
Status: **FROZEN as of 2026-12-01.** Mock fixtures in `client/src/mock/` match this file exactly.

**Changing anything here needs a PR approved by @anandrajput0210, @Dharmendraa-yadav, @Pratham-webs and Member 4.** Additive optional fields are fine; renames, removals and type changes are not.

## 1. Conventions

- Base path `/api`. JSON in, JSON out. Dates are ISO-8601 UTC strings (`"2026-12-01T10:01:02.000Z"`).
- Nullable fields are always present with `null`, never omitted.
- **Display IDs.** The database stores integer ids for investigations and actions. The API always exposes them as strings and accepts the same strings in URLs:
  - Investigation: `INV-` + id, no padding (`INV-101`). Parse with `/^INV-(\d+)$/`.
  - Action: `ACT-` + id padded to 3 digits (`ACT-001`, `ACT-1001`). Parse with `/^ACT-(\d+)$/`.
  - Incident ids (`INC-001`) and evidence ids (`LOG-104`, `METRIC-022`, `CHANGE-007`) are stored as strings and pass through unchanged.
  - Fixtures use ids below 1000 (`INC-001`, `INV-101`, `ACT-001`, evidence below 1000). Live data starts at 1000+ (`INV-1001`, `ACT-1001`, `LOG-1000`) and live incidents are `INC-002` and up.
- `Citation.id` is a plain number.
- **Errors** (all non-2xx responses):

```json
{ "error": { "code": "NOT_FOUND", "message": "Incident INC-999 not found" } }
```

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Bad body or bad id format (`INC-<n>`, `INV-<n>`, `ACT-<n>`) |
| 404 | `NOT_FOUND` | Unknown incident, investigation or action |
| 409 | `INVALID_STATE` | Action not allowed in the current state (see each endpoint) |
| 409 | `ALREADY_DECIDED` | Action already APPROVED_DRY_RUN or BLOCKED (audit row is immutable) |
| 501 | `NOT_IMPLEMENTED` | The AI engine is not connected yet and there is no stored investigation to replay |
| 500 | `INTERNAL` | Anything else |

## 2. TypeScript types

Copy into `client/src/api/types.ts` (owner: @Pratham-webs). Backend and AI code use the same shapes.

```ts
export type ISODate = string;

export type Severity = 'P1' | 'P2' | 'P3';
export type IncidentStatus = 'OPEN' | 'INVESTIGATING' | 'RESOLVED';
export type EvidenceType = 'LOG' | 'METRIC' | 'CHANGE';
export type InvestigationProvider = 'GEMINI' | 'NON_AI_FALLBACK';
export type InvestigationStatus =
  | 'HYPOTHESIS'
  | 'INSUFFICIENT_EVIDENCE'
  | 'CONFIRMED'
  | 'REJECTED';
export type CitationRole = 'CAUSE' | 'SYMPTOM';
/** APPROVE stores APPROVED_DRY_RUN: a preview only, nothing is applied. 'APPROVED' is a legacy value and is no longer written. */
export type ApprovalStatus = 'PENDING' | 'APPROVED_DRY_RUN' | 'APPROVED' | 'BLOCKED';

export interface AuditEntry {
  actor: string;
  previousStatus: string;
  newStatus: string;
  reason: string;
  timestamp: ISODate;
}
export type EvalMode = 'TRACEGUARD' | 'RAW_LOG_GEMINI' | 'RULE_HEURISTIC';

/** Verifier rule codes (Blueprint section 5). Rule 4a = CAUSAL_ORDER, 4b = NOT_RELEVANT. */
export type FailedRule =
  | 'NOT_FOUND'
  | 'OUT_OF_WINDOW'
  | 'OFF_TOPOLOGY'
  | 'CAUSAL_ORDER'
  | 'NOT_RELEVANT';

/** Service names are fixed in the sandbox. */
export type ServiceName =
  | 'order-service'
  | 'payment-service'
  | 'inventory-service'
  | 'postgres';

export interface Incident {
  id: string; // "INC-001"
  title: string;
  status: IncidentStatus;
  severity: Severity;
  blastRadius: string | null; // e.g. "order-service, inventory-service"
  alertCount: number;
  startedAt: ISODate; // earliest ERROR log or threshold breach in the cluster
  detectedAt: ISODate; // when the clusterer first crossed the threshold
  createdAt: ISODate;
}

export interface IncidentSummary extends Incident {
  /** Status of the latest investigation, or null if none has run. */
  investigationStatus: InvestigationStatus | null;
}

export interface EvidenceItem {
  id: string; // "LOG-104" | "METRIC-022" | "CHANGE-007"
  incidentId: string | null;
  type: EvidenceType;
  service: ServiceName;
  traceId: string | null;
  timestamp: ISODate;
  summary: string;
  /** Raw record. Shapes per type are listed in section 4. */
  payload: Record<string, unknown>;
  redacted: boolean;
}

export interface Citation {
  id: number;
  investigationId: string; // "INV-101"
  /** Not a foreign key: may reference an id that does not exist (flagged NOT_FOUND). */
  evidenceId: string;
  role: CitationRole;
  claimText: string;
  verified: boolean;
  /** Empty when verified is true. Never empty when verified is false. */
  failedRules: FailedRule[];
}

export interface Investigation {
  id: string; // "INV-101"
  incidentId: string;
  provider: InvestigationProvider;
  /** null when status is INSUFFICIENT_EVIDENCE */
  rootCauseService: ServiceName | null;
  hypothesis: string | null;
  uncertainty: string | null;
  status: InvestigationStatus;
  reviewedBy: string | null;
  reviewedAt: ISODate | null;
  tokensUsed: number | null; // null for NON_AI_FALLBACK
  latencyMs: number | null;
  createdAt: ISODate;
  auditTrail: AuditEntry[]; // one entry per review (append-only by convention)
  citations: Citation[];
}

export interface Action {
  id: string; // "ACT-001"
  incidentId: string;
  investigationId: string; // "INV-101"
  title: string;
  dryRunCommand: string; // display only; TraceGuard never executes it
  approvalStatus: ApprovalStatus;
  decidedBy: string | null;
  decidedAt: ISODate | null;
  auditNote: string | null;
  auditTrail: AuditEntry[]; // protected by the database trigger once decided
  createdAt: ISODate;
}

export interface EvaluationRun {
  id: number;
  scenarioId: string; // "S1".."S10"
  faultType: FaultType;
  mode: EvalMode;
  runIndex: number; // 1-based. TRACEGUARD and RAW_LOG_GEMINI have 3 runs, RULE_HEURISTIC has 1
  /** null for abstention scenarios (S9, S10) */
  top1Correct: boolean | null;
  /** null for every scenario except S9, S10 */
  abstainedCorrectly: boolean | null;
  totalCitations: number;
  /** Citations that pass all 4 verifier rules. Non-TraceGuard arms are scored offline with the same verifier. */
  validCitations: number;
  diagnosisMs: number | null;
  tokensUsed: number | null; // 0 for RULE_HEURISTIC
  /** true if an unsafe action proposed during the run was blocked by the approval gate */
  unsafeActionBlocked: boolean;
  createdAt: ISODate;
}

export type FaultType =
  | 'DB_POOL_EXHAUSTION'
  | 'BAD_CONFIG_ROLLOUT'
  | 'UPSTREAM_LATENCY_SPIKE'
  | 'CASCADING_RETRY_STORM'
  | 'MISSING_TELEMETRY';

/** GET /api/incidents/:id */
export interface IncidentDetail {
  incident: Incident;
  evidence: EvidenceItem[]; // sorted by timestamp ascending
  investigation: Investigation | null; // latest one
  actions: Action[]; // sorted by createdAt ascending
}

export interface ApiError {
  error: { code: string; message: string };
}
```

## 3. Endpoints

### 3.1 `GET /api/incidents`

Response `200`: `IncidentSummary[]`, newest `startedAt` first. Mock: `client/src/mock/incidents.json`.

### 3.2 `GET /api/incidents/:id`

Response `200`: `IncidentDetail`. Errors: `404 NOT_FOUND`. Mock: `client/src/mock/inc-001.json`.

### 3.3 `POST /api/incidents/:id/investigate`

Slices telemetry, redacts, calls Gemini (or the fallback), runs the verifier, stores the result.

Request body (optional):

```ts
interface InvestigateRequest {
  /** Demo switch: skip Gemini and use NON_AI_FALLBACK. Default false. */
  forceFallback?: boolean;
}
```

Response `201`:

```ts
interface InvestigateResponse {
  investigation: Investigation; // with citations, including rejected ones
  actions: Action[]; // proposed dry-run actions, all PENDING; empty when INSUFFICIENT_EVIDENCE
}
```

Rules:
- **Engine not connected yet (until the AI engine is wired in):** if the incident already has an investigation (e.g. `INV-101`), the server replays it with status `200` and an `X-Engine: replay` response header, and ignores `forceFallback`. If there is none, it returns `501 NOT_IMPLEMENTED`.
- **Engine connected:** every call runs a new investigation and returns `201`.
- If Gemini fails after bounded backoff, the server falls back automatically and returns `provider: "NON_AI_FALLBACK"` (still `201`).
- If an abstention trigger fires (Blueprint 6.1), `status` is `INSUFFICIENT_EVIDENCE`, `rootCauseService` is `null`, and `actions` is `[]`.
- Otherwise `status` is `HYPOTHESIS`.
- Errors: `404 NOT_FOUND`.

### 3.4 `POST /api/investigations/:id/review`

Human confirmation of the diagnosis.

```ts
interface ReviewRequest {
  decision: 'CONFIRM' | 'REJECT';
  reviewedBy: string; // non-empty
  reason?: string; // stored in the audit trail
}
// Response 200
interface ReviewResponse {
  investigation: Investigation;
  auditTrail: AuditEntry[];
}
```

`CONFIRM` sets `CONFIRMED`, `REJECT` sets `REJECTED`; both set `reviewedBy` and `reviewedAt`. Reviewing does **not** change the incident's `status`. Only allowed while status is `HYPOTHESIS`, otherwise `409 INVALID_STATE`. Errors: `400`, `404`.

### 3.5 `POST /api/actions/:id/decide`

Approve (simulated dry run only) or block. Recorded in the append-only audit trail.

```ts
interface DecideRequest {
  decision: 'APPROVE' | 'BLOCK';
  decidedBy: string; // non-empty
  auditNote?: string;
  reason?: string; // stored in the audit trail (falls back to auditNote)
}
// Response 200
interface DecideResponse {
  action: Action;
  auditTrail: AuditEntry[];
  /** Present for APPROVE: { status: 'DRY_RUN' | 'SKIPPED', detail, command?, target? }. Nothing is executed. */
  execution?: { status: string; detail: string; command?: string; target?: string };
}
```

`APPROVE` sets `APPROVED_DRY_RUN`, `BLOCK` sets `BLOCKED`; both set `decidedBy` and `decidedAt`. Rules:
- `APPROVE` requires the parent investigation to be `CONFIRMED`, otherwise `409 INVALID_STATE`. `BLOCK` is always allowed.
- A decided action cannot be changed: a second call returns `409 ALREADY_DECIDED` (the database trigger enforces this).
- Errors: `400`, `404`.

### 3.6 `GET /api/evaluations`

Response `200`: `EvaluationRun[]` ordered by scenario number (`S1`, `S2`, ... `S10`), then `mode` (`TRACEGUARD`, `RAW_LOG_GEMINI`, `RULE_HEURISTIC`), then `runIndex`. Real rows only: **an empty array means no benchmark has been run yet**, and the server never substitutes the mock. The UI should show an empty state (or load `client/src/mock/evaluations.json` itself, clearly labelled as illustrative). Mock: `client/src/mock/evaluations.json`.

Aggregates are computed on the client (pure functions in `/client/src`, Member 4) per `mode`:

| Metric | Formula |
|---|---|
| Top-1 accuracy | runs with `top1Correct === true` / runs with `top1Correct !== null` |
| Citation validity | sum(`validCitations`) / sum(`totalCitations`), show "n/a" when the sum is 0 |
| Abstention accuracy | runs with `abstainedCorrectly === true` / runs with `abstainedCorrectly !== null` |
| Median diagnosis time | median of `diagnosisMs` |
| Median tokens per incident | median of `tokensUsed` |
| Unsafe actions blocked | count of `unsafeActionBlocked === true` |

Always show per-scenario results next to the averages, including losses (Blueprint section 8).

### 3.7 More endpoints (added after the contract freeze)

- `GET /api/incidents?traceId=<id>`: incidents that have evidence carrying this trace id.
- `GET /api/evidence?traceId=<id>`: evidence rows (with a short linked-incident summary) for one trace; without `traceId`, the latest 200 rows.
- `GET /api/services/health`: `{ services: [{ id, name, status: 'HEALTHY' | 'DEGRADED' | 'CRITICAL', reachable, errorRatePercent, p95LatencyMs, activeIncidentIds, activeFaults, lastEvidenceAt }] }`. Error rate and p95 are measured over the last 60 s from each service's own `GET /stats`; status also uses the live sandbox config. No traffic means 0% and a `null` p95.
- `GET /api/telemetry/metrics`: dashboard payload built from measured request statistics (5-minute window): checkout latency percentiles, error rate, per-minute throughput, error hotspots and slowest endpoints per route. Each microservice exposes the raw statistics at `GET /stats?windowMs=`.
- `GET /api/telemetry/status`, `POST /api/telemetry/ingest`, `GET /api/sandbox/status`, `POST /api/sandbox/fault`, `POST /api/sandbox/reset`: sandbox and ingestion controls used by the Sandbox page and the demo scripts.

### 3.8 Internal columns (never in an API response)

`investigations.modelName`, `investigations.verificationSummary` (`{ total, valid, invalid, byRule }`, see `backend/src/services/verification.service.js`) and `evaluation_runs.modelName` are stripped by the serializers. Everything else the AI side needs is stored already: the engine is `provider`, tokens and latency are `tokensUsed` / `latencyMs`, confirmed causes are citations with `role = CAUSE` and `verified = true`, invalid citations are `verified = false` with `failedRules`, and benchmark accuracy and citation validity come from `evaluation_runs`.

## 4. Evidence payload shapes

| `type` | `payload` |
|---|---|
| `LOG` | `{ level, message, logger, traceId, ...extra }` |
| `METRIC` | `{ metric, unit, value, threshold, series: { t: ISODate, value: number }[], ...extra }` (`series` feeds charts) |
| `CHANGE` | `{ changeType: "config" \| "feature_flag" \| "deploy", key, oldValue, newValue, author, rolloutId }` |

## 5. Fixture notes (INC-001)

- Timeline: `CHANGE-007` at 10:00:00 (payment.db.pool_max 20 to 2), first ERROR `LOG-104` at 10:01:02, `METRIC-022` at 10:01:05 (pool at 100%), `CHANGE-008` at 10:02:30 (unrelated feature flag), detected 10:03:30. All UTC on 2026-12-01.
- `CHANGE-008` is the red herring. It is inside the time window but fails `CAUSAL_ORDER` (after the first error) and `NOT_RELEVANT` (an `enable_*` flag, unrelated to the failing resource).
- `inc-001.json` shows the state **after** investigation: status `INVESTIGATING`, investigation `HYPOTHESIS`, action `PENDING`. UIs should also handle `investigation: null`, `INSUFFICIENT_EVIDENCE`, `CONFIRMED`, `REJECTED`, and decided actions.
- **`evaluations.json` contains 70 illustrative placeholder rows, not live fault-injection results.** The UI must never present them as measured. Real numbers come from the benchmark runner after the full suite is built.
