import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { runClusterTick } from './incident.service.js';

const SERIES_LENGTH = 12;
const BREACH_REINGEST_MS = 60_000;
/** Repeats of the same log line are merged into one evidence row for this long, then a new row starts. */
export const MERGE_WINDOW_MS = 2 * 60_000;

/**
 * Merges a later batch of the same log line into an existing row's payload (pure).
 */
export function mergeLogPayload(existing, incoming) {
  const traceIds = [...new Set([...(existing.traceIds ?? []), ...(incoming.traceIds ?? [])])];
  return {
    ...existing,
    occurrences: (Number(existing.occurrences) || 1) + (Number(incoming.occurrences) || 1),
    lastSeenAt: incoming.lastSeenAt ?? existing.lastSeenAt,
    traceIds,
    sourceSeq: Math.max(Number(existing.sourceSeq) || 0, Number(incoming.sourceSeq) || 0),
  };
}

const formatUnit = (u) => (u === 'percent' ? '%' : typeof u === 'string' ? ` ${u}` : '');

export const newNormalizeState = () => ({
  series: new Map(),
  lastBreachAt: new Map(),
});

export const defaultTargets = () => [
  { name: 'order-service', url: env.serviceUrls.order },
  { name: 'payment-service', url: env.serviceUrls.payment },
  { name: 'inventory-service', url: env.serviceUrls.inventory },
];

/**
 * Turns one /telemetry snapshot into normalized evidence rows:
 *  - logs: only WARN and ERROR are kept (INFO is noise), grouped by signature
 *  - metrics: only threshold breaches are kept (at most once per minute per metric)
 *  - changes: all kept
 * Every row carries payload.sourceSeq so ingestion resumes without duplicates.
 */
export function normalizeSnapshot(snap, state) {
  const out = [];

  const groups = new Map();
  for (const r of snap.logs ?? []) {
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
      if (tid && !g.traceIds.includes(tid)) g.traceIds.push(tid);
    }
  }

  for (const [key, g] of groups) {
    const { seq: _seq, timestamp, service: _s, level, logger, message, traceId, ...extra } = g.first;
    out.push({
      type: 'LOG',
      groupKey: `${snap.service}|${key}`,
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

  for (const r of snap.metrics ?? []) {
    const { seq, timestamp, service: _s, metric, unit: u, value, threshold, traceId, traceIds, ...extra } = r;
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
      traceId: typeof traceId === 'string' ? traceId : null,
      timestamp: new Date(timestamp),
      summary: `${metric} reached ${value}${formatUnit(u)} (threshold ${threshold}${formatUnit(u)})`,
      payload: {
        metric,
        unit: u,
        value,
        threshold,
        ...extra,
        ...(Array.isArray(traceIds) ? { traceIds } : {}),
        series: [...series],
        sourceSeq: seq,
      },
    });
  }

  for (const r of snap.changes ?? []) {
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

/**
 * Finds the highest sourceSeq already stored for a service so restarts never duplicate rows.
 */
async function resumeCursor(prisma, service) {
  const rows = await prisma.$queryRaw(
    Prisma.sql`SELECT MAX((payload->>'sourceSeq')::int) AS cursor FROM evidence_items WHERE service = ${service} AND payload ? 'sourceSeq'`,
  );
  return rows[0]?.cursor ?? 0;
}

/**
 * Polls one microservice target once and persists any new evidence items.
 */
export async function pollTargetOnce(prisma, target, state, cursors, down, open = new Map()) {
  if (!cursors.has(target.name)) cursors.set(target.name, await resumeCursor(prisma, target.name));
  const since = cursors.get(target.name) ?? 0;

  let snap;
  try {
    const res = await fetch(`${target.url}/telemetry?since=${since}`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    snap = await res.json();
  } catch (err) {
    if (!down.has(target.name)) {
      console.warn(`[ingest] ${target.name} unreachable (${err.message}); will keep retrying`);
    }
    down.add(target.name);
    return { service: target.name, ok: false, ingested: 0, error: err.message };
  }

  if (down.delete(target.name)) console.log(`[ingest] ${target.name} is back`);

  // The microservice restarted: its sequence numbers start over.
  if (snap.cursor < since) {
    cursors.set(target.name, 0);
    return { service: target.name, ok: true, ingested: 0, reset: true };
  }

  const drafts = normalizeSnapshot({ ...snap, service: target.name }, state);
  let created = 0;
  let merged = 0;
  const plain = [];
  for (const d of drafts) {
    if (d.type !== 'LOG' || !d.groupKey) {
      plain.push(d);
      continue;
    }
    // Repeats of the same log line extend the open row instead of adding one every poll.
    const prev = open.get(d.groupKey);
    if (prev && d.timestamp.getTime() - prev.startMs <= MERGE_WINDOW_MS) {
      const payload = mergeLogPayload(prev.payload, d.payload);
      await prisma.evidenceItem.update({ where: { id: prev.id }, data: { payload } });
      prev.payload = payload;
      merged += 1;
    } else {
      const row = await prisma.evidenceItem.create({
        data: {
          // id is left empty on purpose: the database trigger mints LOG-1000+
          type: d.type,
          service: d.service,
          traceId: d.traceId,
          timestamp: d.timestamp,
          summary: d.summary,
          payload: d.payload,
        },
      });
      open.set(d.groupKey, { id: row.id, startMs: d.timestamp.getTime(), payload: d.payload });
      created += 1;
    }
  }
  if (plain.length > 0) {
    await prisma.evidenceItem.createMany({
      data: plain.map((d) => ({
        // id is left empty on purpose: the database trigger mints METRIC-1000+, CHANGE-1000+
        type: d.type,
        service: d.service,
        traceId: d.traceId,
        timestamp: d.timestamp,
        summary: d.summary,
        payload: d.payload,
      })),
    });
    created += plain.length;
  }
  if (created + merged > 0) console.log(`[ingest] ${target.name}: +${created} new, ${merged} merged`);

  cursors.set(target.name, snap.cursor);
  return { service: target.name, ok: true, ingested: created, merged, cursor: snap.cursor };
}

/**
 * Starts periodic telemetry polling against the configured microservice targets.
 */
export function startPoller(prisma, targets = defaultTargets(), intervalMs = env.ingestPollMs) {
  const state = newNormalizeState();
  const cursors = new Map();
  const down = new Set();
  const open = new Map(); // newest evidence row per log group, so repeats merge into it
  let busy = false;

  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      for (const target of targets) {
        await pollTargetOnce(prisma, target, state, cursors, down, open);
      }
    } catch (err) {
      console.error('[ingest] poll failed', err);
    } finally {
      busy = false;
    }
  }, intervalMs);

  return () => clearInterval(timer);
}

/**
 * Starts periodic clustering alongside telemetry polling. Returns a stop function.
 */
export function startIngestion(prisma) {
  const pollMs = env.ingestPollMs;
  const clusterMs = env.clusterIntervalMs;
  console.log(`[ingest] polling microservices every ${pollMs} ms, clustering every ${clusterMs} ms`);
  const stopPoller = startPoller(prisma, defaultTargets(), pollMs);

  let busy = false;
  const clusterTimer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runClusterTick(prisma);
    } catch (err) {
      console.error('[cluster] tick failed', err);
    } finally {
      busy = false;
    }
  }, clusterMs);

  return () => {
    stopPoller();
    clearInterval(clusterTimer);
  };
}

/**
 * Runs a single synchronous telemetry poll + clustering pass across all default targets.
 */
export async function runIngestCycle(prisma, targets = defaultTargets()) {
  const state = newNormalizeState();
  const cursors = new Map();
  const down = new Set();
  const results = [];
  for (const target of targets) {
    results.push(await pollTargetOnce(prisma, target, state, cursors, down));
  }
  const clusterResult = await runClusterTick(prisma);
  return { targets: results, cluster: clusterResult };
}

/**
 * Returns live cursor and evidence count summary from the database.
 */
export async function getTelemetrySummary(prisma) {
  const [totalEvidence, unassignedEvidence, incidents] = await Promise.all([
    prisma.evidenceItem.count(),
    prisma.evidenceItem.count({ where: { incidentId: null } }),
    prisma.incident.count(),
  ]);
  return {
    targets: defaultTargets(),
    totalEvidence,
    unassignedEvidence,
    incidents,
  };
}
