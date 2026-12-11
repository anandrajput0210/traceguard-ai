import { describe, expect, it } from 'vitest';
import { planClustering } from '../src/services/incident.service.js';
import { mergeLogPayload, newNormalizeState, normalizeSnapshot } from '../src/services/telemetry.service.js';
import { nextIncidentId } from '../src/utils/id.js';

const at = (s) => new Date(`2026-12-06T10:${s}.000Z`);
const iso = (s) => at(s).toISOString();

function snapshot(partial) {
  return { service: 'payment-service', cursor: 0, logs: [], metrics: [], changes: [], ...partial };
}

describe('normalizeSnapshot', () => {
  it('keeps WARN/ERROR only and groups repeats into one row with occurrences', () => {
    const log = (seq, level, message, traceId, s) => ({
      seq,
      timestamp: iso(s),
      service: 'payment-service',
      level,
      logger: 'payment.db.pool',
      message,
      traceId,
    });
    const rows = normalizeSnapshot(
      snapshot({
        logs: [
          log(1, 'INFO', 'payment authorized pay-1', 't0', '00:00'),
          log(2, 'ERROR', 'Timeout after 5000ms (pool_max=2, active=2, waiting=6)', 't1', '00:01'),
          log(3, 'ERROR', 'Timeout after 5000ms (pool_max=2, active=2, waiting=9)', 't2', '00:02'),
          log(4, 'ERROR', 'Timeout after 5000ms (pool_max=2, active=2, waiting=12)', 't3', '00:03'),
        ],
      }),
      newNormalizeState(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.timestamp.toISOString()).toBe(iso('00:01'));
    expect(rows[0]?.traceId).toBe('t1');
    expect(rows[0]?.payload).toMatchObject({
      level: 'ERROR',
      occurrences: 3,
      sourceSeq: 4,
      traceId: 't1',
      traceIds: ['t1', 't2', 't3'],
    });
  });

  it('stores threshold breaches with a series, at most one per minute per metric', () => {
    const state = newNormalizeState();
    const metric = (seq, value, s) => ({
      seq,
      timestamp: iso(s),
      service: 'payment-service',
      metric: 'db_pool_utilization',
      unit: 'percent',
      value,
      threshold: 95,
      poolMax: 2,
    });

    const first = normalizeSnapshot(
      snapshot({ metrics: [metric(1, 40, '00:00'), metric(2, 100, '00:05'), metric(3, 100, '00:10')] }),
      state,
    );
    expect(first).toHaveLength(1);
    expect(first[0]?.summary).toBe('db_pool_utilization reached 100% (threshold 95%)');
    expect(first[0]?.payload.series).toHaveLength(2);
    expect(normalizeSnapshot(snapshot({ metrics: [metric(4, 100, '00:20')] }), state)).toHaveLength(0);
    expect(normalizeSnapshot(snapshot({ metrics: [metric(5, 100, '01:30')] }), state)).toHaveLength(1);
  });

  it('keeps trace IDs on threshold metric evidence for trace correlation', () => {
    const rows = normalizeSnapshot(
      snapshot({
        metrics: [{
          seq: 1,
          timestamp: iso('00:05'),
          service: 'payment-service',
          metric: 'p95_latency_ms',
          unit: 'ms',
          value: 1500,
          threshold: 1000,
          traceId: 'ord-7f3a91',
          traceIds: ['ord-7f3a91', 'trace-other'],
        }],
      }),
      newNormalizeState(),
    );

    expect(rows[0]).toMatchObject({
      traceId: 'ord-7f3a91',
      payload: { traceIds: ['ord-7f3a91', 'trace-other'] },
    });
  });

  it('turns changes into CHANGE evidence matching the contract payload', () => {
    const rows = normalizeSnapshot(
      snapshot({
        changes: [
          {
            seq: 7,
            timestamp: iso('00:00'),
            service: 'payment-service',
            changeType: 'config',
            key: 'payment.db.pool_max',
            oldValue: 20,
            newValue: 2,
            author: 'deploy-bot',
            rolloutId: 'rollout-0412',
          },
        ],
      }),
      newNormalizeState(),
    );
    expect(rows[0]?.summary).toBe('payment.db.pool_max changed from 20 to 2 (rollout-0412)');
    expect(rows[0]?.payload).toMatchObject({
      changeType: 'config',
      key: 'payment.db.pool_max',
      oldValue: 20,
      newValue: 2,
      author: 'deploy-bot',
    });
  });
});

let n = 0;
const row = (type, service, s, payload) => ({
  id: `${type}-${++n}`,
  type,
  service,
  timestamp: at(s),
  payload,
});
const err = (service, s, occurrences = 1) => row('LOG', service, s, { level: 'ERROR', occurrences });

describe('planClustering', () => {
  const now = at('02:00');

  it('does nothing for a few errors or for saturation alone', () => {
    expect(planClustering([err('payment-service', '01:50', 2)], null, now).action).toBe('none');
    const saturation = row('METRIC', 'payment-service', '01:50', {
      metric: 'db_pool_utilization',
      value: 100,
      threshold: 95,
    });
    expect(planClustering([saturation], null, now).action).toBe('none');
  });

  it('creates one incident from an error burst and pulls in the earlier CHANGE', () => {
    const change = row('CHANGE', 'payment-service', '00:50', { key: 'payment.db.pool_max' });
    const latency = row('METRIC', 'order-service', '01:05', {
      metric: 'p95_latency_ms',
      value: 1100,
      threshold: 1000,
    });
    const plan = planClustering(
      [change, latency, err('payment-service', '01:15', 20), err('order-service', '01:16', 20)],
      null,
      now,
    );
    expect(plan.action).toBe('create');
    if (plan.action !== 'create') return;
    expect(plan.draft.startedAt.toISOString()).toBe(iso('01:05'));
    expect(plan.draft.detectedAt).toEqual(now);
    expect(plan.draft.severity).toBe('P1');
    expect(plan.draft.blastRadius).toBe('order-service, payment-service');
    expect(plan.draft.alertCount).toBe(3); // 2 error groups + 1 latency breach (distinct signals, not raw log lines)
    expect(plan.evidenceIds).toContain(change.id);
  });

  it('a single affected service is P2', () => {
    const plan = planClustering([err('payment-service', '01:30', 10)], null, now);
    expect(plan.action === 'create' && plan.draft.severity).toBe('P2');
  });

  it('attaches later evidence (e.g. the decoy flag change) to the active incident', () => {
    const flag = row('CHANGE', 'order-service', '01:55', { key: 'enable_promo_banner' });
    const active = { id: 'INC-002', startedAt: at('01:05'), lastEvidenceAt: at('01:58') };
    const plan = planClustering([flag, err('order-service', '01:59', 4)], active, now);
    expect(plan).toMatchObject({ action: 'attach', incidentId: 'INC-002', newAlerts: 1 });
  });

  it('starts a new incident once the previous one has been quiet for over 5 minutes', () => {
    const stale = { id: 'INC-002', startedAt: at('00:00'), lastEvidenceAt: at('00:30') };
    const later = at('09:00');
    const plan = planClustering(
      [row('LOG', 'payment-service', '08:55', { level: 'ERROR', occurrences: 10 })],
      stale,
      later,
    );
    expect(plan.action).toBe('create');
  });
});

describe('nextIncidentId', () => {
  it('starts at INC-002 (INC-001 is the fixture) and increments', () => {
    expect(nextIncidentId([])).toBe('INC-002');
    expect(nextIncidentId(['INC-001'])).toBe('INC-002');
    expect(nextIncidentId(['INC-001', 'INC-002', 'INC-007'])).toBe('INC-008');
  });
});

describe('log merging', () => {
  it('gives LOG drafts a groupKey that ignores numbers, so repeats can be merged', () => {
    const log = (seq, message) => ({ seq, timestamp: iso('00:01'), service: 'payment-service', level: 'ERROR', logger: 'x', message, traceId: `t${seq}` });
    const a = normalizeSnapshot(snapshot({ logs: [log(1, 'waiting=6')] }), newNormalizeState());
    const b = normalizeSnapshot(snapshot({ logs: [log(9, 'waiting=12')] }), newNormalizeState());
    expect(a[0].groupKey).toBe(b[0].groupKey);
  });

  it('mergeLogPayload adds occurrences, keeps max seq, updates lastSeenAt and retains trace IDs', () => {
    const merged = mergeLogPayload(
      { occurrences: 3, lastSeenAt: 'a', traceIds: ['1', '2', '3'], sourceSeq: 10, level: 'ERROR' },
      { occurrences: 4, lastSeenAt: 'b', traceIds: ['3', '4', '5', '6'], sourceSeq: 25 },
    );
    expect(merged).toMatchObject({ occurrences: 7, lastSeenAt: 'b', sourceSeq: 25, level: 'ERROR' });
    expect(merged.traceIds).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});
