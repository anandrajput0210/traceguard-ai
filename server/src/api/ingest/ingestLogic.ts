// Pure logic for the sandbox ingester and the clusterer. NO imports on purpose: it is unit-tested
// without a database and can be run with plain Node against real sandbox telemetry.

// ---------- sandbox telemetry (see sandbox/README.md) ----------
export interface SandboxRecord {
  seq: number;
  timestamp: string;
  service: string;
  [key: string]: unknown;
}
export interface SandboxSnapshot {
  service: string;
  cursor: number;
  logs: SandboxRecord[];
  metrics: SandboxRecord[];
  changes: SandboxRecord[];
}

export interface EvidenceDraft {
  type: 'LOG' | 'METRIC' | 'CHANGE';
  service: string;
  traceId: string | null;
  timestamp: Date;
  summary: string;
  payload: Record<string, unknown>;
}

export interface NormalizeState {
  /** last samples per "service|metric", used as the chart series on a breach */
  series: Map<string, Array<{ t: string; value: number }>>;
  /** last time a breach of "service|metric" was stored (throttle) */
  lastBreachAt: Map<string, number>;
}
export const newNormalizeState = (): NormalizeState => ({ series: new Map(), lastBreachAt: new Map() });

const SERIES_LENGTH = 12;
const BREACH_REINGEST_MS = 60_000;
const unit = (u: unknown) => (u === 'percent' ? '%' : typeof u === 'string' ? ` ${u}` : '');

/**
 * Turn one /telemetry snapshot into evidence rows.
 *  - logs: only WARN and ERROR are kept (INFO is noise)
 *  - metrics: only threshold breaches are kept (at most one per minute per metric), carrying a short series for charts
 *  - changes: all kept
 * Every row carries payload.sourceSeq so ingestion can resume without duplicates.
 */
export function normalizeSnapshot(snap: SandboxSnapshot, state: NormalizeState): EvidenceDraft[] {
  const out: EvidenceDraft[] = [];

  // Repeated WARN/ERROR lines (same level, logger and message once numbers are masked) in one snapshot
  // become ONE evidence row: the first occurrence is kept as the representative (its own timestamp and
  // traceId), with payload.occurrences / lastSeenAt / traceIds added. This is how log aggregation works
  // and keeps a failure storm from flooding the table.
  const groups = new Map<string, { first: SandboxRecord; count: number; last: SandboxRecord; traceIds: string[]; maxSeq: number }>();
  for (const r of snap.logs) {
    if (r.level !== 'WARN' && r.level !== 'ERROR') continue;
    const key = `${String(r.level)}|${String(r.logger)}|${String(r.message).replace(/\d+/g, '#')}`;
    const g = groups.get(key);
    const tid = typeof r.traceId === 'string' ? r.traceId : null;
    if (!g) {
      groups.set(key, { first: r, count: 1, last: r, traceIds: tid ? [tid] : [], maxSeq: r.seq });
    } else {
      g.count += 1;
      g.last = r;
      g.maxSeq = Math.max(g.maxSeq, r.seq);
      if (tid && g.traceIds.length < 5 && !g.traceIds.includes(tid)) g.traceIds.push(tid);
    }
  }
  for (const g of groups.values()) {
    const { seq: _seq, timestamp, service: _s, level, logger, message, traceId, ...extra } = g.first;
    out.push({
      type: 'LOG',
      service: snap.service,
      traceId: typeof traceId === 'string' ? traceId : null,
      timestamp: new Date(timestamp),
      summary: `${String(level)} ${String(message)}`,
      payload: {
        level,
        message,
        logger,
        traceId: traceId ?? null,
        ...extra,
        occurrences: g.count,
        lastSeenAt: g.last.timestamp,
        traceIds: g.traceIds,
        sourceSeq: g.maxSeq,
      },
    });
  }

  for (const r of snap.metrics) {
    const { seq, timestamp, service: _s, metric, unit: u, value, threshold, ...extra } = r;
    if (typeof value !== 'number' || typeof metric !== 'string') continue;
    const key = `${snap.service}|${metric}`;
    const series = state.series.get(key) ?? [];
    series.push({ t: timestamp, value });
    if (series.length > SERIES_LENGTH) series.shift();
    state.series.set(key, series);

    if (typeof threshold !== 'number' || value < threshold) continue;
    const ts = Date.parse(timestamp);
    if (ts - (state.lastBreachAt.get(key) ?? 0) < BREACH_REINGEST_MS) continue;
    state.lastBreachAt.set(key, ts);
    out.push({
      type: 'METRIC',
      service: snap.service,
      traceId: null,
      timestamp: new Date(timestamp),
      summary: `${metric} reached ${value}${unit(u)} (threshold ${threshold}${unit(u)})`,
      payload: { metric, unit: u, value, threshold, ...extra, series: [...series], sourceSeq: seq },
    });
  }

  for (const r of snap.changes) {
    const { seq, timestamp, service: _s, changeType, key, oldValue, newValue, author, rolloutId } = r;
    out.push({
      type: 'CHANGE',
      service: snap.service,
      traceId: null,
      timestamp: new Date(timestamp),
      summary: `${String(key)} changed from ${String(oldValue)} to ${String(newValue)}${rolloutId ? ` (${String(rolloutId)})` : ''}`,
      payload: { changeType, key, oldValue, newValue, author, rolloutId, sourceSeq: seq },
    });
  }

  return out.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
}

// ---------- clustering (Blueprint 4.2) ----------
export interface EvidenceRow {
  id: string;
  type: 'LOG' | 'METRIC' | 'CHANGE';
  service: string;
  timestamp: Date;
  payload: Record<string, unknown>;
}
export interface ActiveIncident {
  id: string;
  startedAt: Date;
  /** timestamp of the newest evidence already attached */
  lastEvidenceAt: Date;
}
export interface IncidentDraft {
  title: string;
  severity: 'P1' | 'P2' | 'P3';
  blastRadius: string;
  alertCount: number;
  startedAt: Date;
  detectedAt: Date;
}
export type ClusterPlan =
  | { action: 'none' }
  | { action: 'create'; draft: IncidentDraft; evidenceIds: string[] }
  | { action: 'attach'; incidentId: string; evidenceIds: string[]; services: string[]; newAlerts: number };

export interface ClusterOptions {
  windowMs: number; // rolling window for LOG / METRIC (5 min)
  changeLookbackMs: number; // CHANGE events can be older (60 min)
  burstWindowMs: number; // ERROR burst window (60 s)
  burstThreshold: number; // ERROR logs needed in the burst window (5)
}
export const DEFAULT_CLUSTER_OPTIONS: ClusterOptions = {
  windowMs: 5 * 60_000,
  changeLookbackMs: 60 * 60_000,
  burstWindowMs: 60_000,
  burstThreshold: 5,
};

const isError = (e: EvidenceRow) => e.type === 'LOG' && e.payload.level === 'ERROR';
const isWarn = (e: EvidenceRow) => e.type === 'LOG' && e.payload.level === 'WARN';
const isBreach = (e: EvidenceRow) => e.type === 'METRIC'; // only breaches are ingested
/** An "alert" is an ERROR log or a metric breach. */
export const isAlert = (e: EvidenceRow) => isError(e) || isBreach(e);
/** One grouped ERROR row stands for payload.occurrences log lines. */
const weight = (e: EvidenceRow) => (isError(e) ? Math.max(1, Number(e.payload.occurrences) || 1) : 1);
const sumWeights = (rows: EvidenceRow[]) => rows.reduce((n, e) => n + weight(e), 0);
/** Symptom metrics start an incident; saturation metrics (db_pool_utilization) are causes/context and do not. */
const SYMPTOM_METRICS = new Set(['error_rate', 'p95_latency_ms', 'failed_checkout_rate']);
const isSymptomBreach = (e: EvidenceRow) => isBreach(e) && SYMPTOM_METRICS.has(String(e.payload.metric));

/** Services that show symptoms: ERROR/WARN logs or metric breaches (CHANGE events do not count as symptoms). */
export function affectedServices(rows: EvidenceRow[]): string[] {
  return [...new Set(rows.filter((e) => isAlert(e) || isWarn(e)).map((e) => e.service))].sort();
}

/**
 * Decide what to do with evidence that has no incident yet.
 *  - an incident with evidence in the last 5 minutes is "active": new evidence joins it (one incident, not many)
 *  - otherwise, a burst of ERROR logs (5+ log lines in 60 s, counting grouped occurrences) creates a new incident:
 *      startedAt  = earliest ERROR log or symptom breach (error rate, latency, failed checkouts); saturation does not count
 *      detectedAt = now (the clusterer crossed the threshold)
 *    and the cluster takes LOG/METRIC evidence from [startedAt - 5 min] and CHANGE events from [startedAt - 60 min].
 */
export function planClustering(
  unassigned: EvidenceRow[],
  active: ActiveIncident | null,
  now: Date,
  options: ClusterOptions = DEFAULT_CLUSTER_OPTIONS,
): ClusterPlan {
  const t = now.getTime();
  const candidates = unassigned.filter((e) =>
    e.type === 'CHANGE'
      ? e.timestamp.getTime() >= t - options.changeLookbackMs
      : e.timestamp.getTime() >= t - options.windowMs,
  );
  if (candidates.length === 0) return { action: 'none' };

  if (active && t - active.lastEvidenceAt.getTime() <= options.windowMs) {
    const joining = candidates.filter((e) =>
      e.type === 'CHANGE' ? true : e.timestamp.getTime() >= active.startedAt.getTime() - options.windowMs,
    );
    if (joining.length === 0) return { action: 'none' };
    return {
      action: 'attach',
      incidentId: active.id,
      evidenceIds: joining.map((e) => e.id),
      services: affectedServices(joining),
      newAlerts: sumWeights(joining.filter(isAlert)),
    };
  }

  const errors = candidates.filter(isError);
  const recentErrors = errors.filter((e) => e.timestamp.getTime() >= t - options.burstWindowMs);
  if (sumWeights(recentErrors) < options.burstThreshold) return { action: 'none' };

  // startedAt = earliest ERROR log or symptom-metric breach (error rate, latency, failed checkouts)
  const symptoms = [...errors, ...candidates.filter(isSymptomBreach)];
  const startedAt = new Date(Math.min(...symptoms.map((e) => e.timestamp.getTime())));
  const cluster = candidates.filter((e) =>
    e.type === 'CHANGE'
      ? e.timestamp.getTime() >= startedAt.getTime() - options.changeLookbackMs
      : e.timestamp.getTime() >= startedAt.getTime() - options.windowMs,
  );
  const services = affectedServices(cluster);
  const failedCheckoutPeak = Math.max(
    0,
    ...cluster
      .filter((e) => e.type === 'METRIC' && e.payload.metric === 'failed_checkout_rate')
      .map((e) => Number(e.payload.value) || 0),
  );

  return {
    action: 'create',
    draft: {
      title: services.length === 1 ? `Elevated errors in ${services[0]}` : `Elevated errors across ${services.join(', ')}`,
      severity: services.length >= 2 || failedCheckoutPeak >= 20 ? 'P1' : 'P2',
      blastRadius: services.join(', '),
      alertCount: sumWeights(cluster.filter(isAlert)),
      startedAt,
      detectedAt: now,
    },
    evidenceIds: cluster.map((e) => e.id),
  };
}

/** INC-001 is the fixture, so live incidents start at INC-002. */
export function nextIncidentId(existingIds: string[]): string {
  const max = Math.max(1, ...existingIds.map((id) => Number(/^INC-(\d+)$/.exec(id)?.[1] ?? 0)));
  return `INC-${String(max + 1).padStart(3, '0')}`;
}
