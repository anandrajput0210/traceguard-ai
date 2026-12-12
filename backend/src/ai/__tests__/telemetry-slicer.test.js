import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  isThresholdBreachingMetric,
  sliceIncidentFromDb,
  sliceIncidentTelemetry,
} from '../telemetry-slicer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const inc001Fixture = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'fixtures', 'inc-001.json'), 'utf8'),
);

const t = (hhmmss) => `2026-12-01T${hhmmss}.000Z`;

function makeIncident(overrides = {}) {
  return {
    id: 'INC-100',
    title: 'Payment errors',
    status: 'OPEN',
    severity: 'P1',
    blastRadius: 'order-service, payment-service',
    alertCount: 12,
    startedAt: t('10:01:00'),
    detectedAt: t('10:04:00'),
    createdAt: t('10:04:01'),
    ...overrides,
  };
}

describe('isThresholdBreachingMetric', () => {
  it('returns true only when numeric finite value >= numeric finite threshold', () => {
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'db_pool_utilization', value: 95, threshold: 95 },
      }),
    ).toBe(true);
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'db_pool_utilization', value: 100, threshold: 95 },
      }),
    ).toBe(true);
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'db_pool_utilization', value: 90, threshold: 95 },
      }),
    ).toBe(false);
  });

  it('returns false when threshold or value is missing, null, or invalid', () => {
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'request_rate', value: 120 },
      }),
    ).toBe(false);
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'request_rate', value: 120, threshold: null },
      }),
    ).toBe(false);
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'request_rate', value: '120', threshold: 100 },
      }),
    ).toBe(false);
    expect(
      isThresholdBreachingMetric({
        type: 'METRIC',
        payload: { metric: 'request_rate', value: Number.NaN, threshold: 100 },
      }),
    ).toBe(false);
    expect(
      isThresholdBreachingMetric({
        type: 'LOG',
        payload: { value: 100, threshold: 95 },
      }),
    ).toBe(false);
  });
});

describe('sliceIncidentTelemetry', () => {
  it('retains INC-001 fixture evidence in chronological order without mutating inputs', () => {
    const snapshotBefore = JSON.stringify(inc001Fixture);
    const result = sliceIncidentTelemetry({
      incident: inc001Fixture.incident,
      evidence: inc001Fixture.evidence,
    });

    expect(result.slicedEvidence.map((e) => e.id)).toEqual([
      'CHANGE-007',
      'LOG-104',
      'METRIC-022',
      'CHANGE-008',
    ]);
    expect(result.signals.t1Triggered).toBe(false);
    expect(result.signals.candidateRootCauseServices).toEqual(['payment-service']);
    expect(result.signals.firstErrorByService['payment-service'].id).toBe('LOG-104');
    expect(result.signals.breachedMetricsByService['payment-service']).toHaveLength(1);
    expect(JSON.stringify(inc001Fixture)).toBe(snapshotBefore);
  });

  it('enforces 60m CHANGE lookback, 5m LOG/METRIC pre-window, and strict detectedAt upper bound', () => {
    const incident = makeIncident();
    const evidence = [
      {
        id: 'CHANGE-TOO-OLD',
        type: 'CHANGE',
        service: 'payment-service',
        traceId: null,
        timestamp: t('09:00:59'),
        summary: 'too old change',
        payload: { key: 'payment.db.pool_max' },
      },
      {
        id: 'CHANGE-IN-WINDOW',
        type: 'CHANGE',
        service: 'payment-service',
        traceId: null,
        timestamp: t('09:01:00'),
        summary: '60m boundary change',
        payload: { key: 'payment.db.pool_max' },
      },
      {
        id: 'LOG-TOO-OLD',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-1',
        timestamp: t('09:55:59'),
        summary: 'ERROR old log',
        payload: { level: 'ERROR', message: 'old' },
      },
      {
        id: 'LOG-IN-WINDOW',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-1',
        timestamp: t('09:56:00'),
        summary: 'ERROR boundary log',
        payload: { level: 'ERROR', message: 'in window' },
      },
      {
        id: 'METRIC-AFTER-DETECTED',
        type: 'METRIC',
        service: 'payment-service',
        traceId: null,
        timestamp: t('10:04:01'),
        summary: 'after detectedAt',
        payload: { metric: 'db_pool_utilization', value: 100, threshold: 95 },
      },
    ];

    const result = sliceIncidentTelemetry({ incident, evidence });

    expect(result.slicedEvidence.map((e) => e.id)).toEqual(['CHANGE-IN-WINDOW', 'LOG-IN-WINDOW']);
    expect(result.excluded.outOfWindow.map((e) => e.id)).toEqual([
      'CHANGE-TOO-OLD',
      'LOG-TOO-OLD',
      'METRIC-AFTER-DETECTED',
    ]);
    expect(result.stats.droppedOutOfWindow).toBe(3);
  });

  it('filters uncorrelated INFO logs and invalid metric values while preserving valid contextual metrics and marking breaches separately', () => {
    const incident = makeIncident();
    const evidence = [
      {
        id: 'LOG-INFO-NOISE',
        type: 'LOG',
        service: 'order-service',
        traceId: 'trace-healthy',
        timestamp: t('10:01:10'),
        summary: 'INFO checkout ok',
        payload: { level: 'INFO', message: 'checkout ok' },
      },
      {
        id: 'LOG-INFO-CORRELATED',
        type: 'LOG',
        service: 'order-service',
        traceId: 'trace-fail-2',
        timestamp: t('10:01:12'),
        summary: 'INFO started checkout',
        payload: { level: 'INFO', message: 'started checkout', traceId: 'trace-fail-2' },
      },
      {
        id: 'LOG-WARN-GROUPED',
        type: 'LOG',
        service: 'inventory-service',
        traceId: 'trace-fail-1',
        timestamp: t('10:01:20'),
        summary: 'WARN reservation released',
        payload: { level: 'WARN', message: 'released', traceIds: ['trace-fail-1', 'trace-fail-2'] },
      },
      {
        id: 'LOG-ERROR',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-fail-1',
        timestamp: t('10:01:15'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR', message: 'pool timeout' },
      },
      {
        id: 'METRIC-HEALTHY',
        type: 'METRIC',
        service: 'order-service',
        traceId: null,
        timestamp: t('10:01:30'),
        summary: 'error_rate 1%',
        payload: { metric: 'error_rate', value: 1, threshold: 5 },
      },
      {
        id: 'METRIC-NO-THRESHOLD',
        type: 'METRIC',
        service: 'order-service',
        traceId: null,
        timestamp: t('10:01:35'),
        summary: 'request_rate 12/s',
        payload: { metric: 'request_rate', value: 12 },
      },
      {
        id: 'METRIC-BAD-THRESHOLD',
        type: 'METRIC',
        service: 'order-service',
        traceId: null,
        timestamp: t('10:01:36'),
        summary: 'latency 40ms',
        payload: { metric: 'p95_latency_ms', value: 40, threshold: 'bad' },
      },
      {
        id: 'METRIC-BAD-VALUE',
        type: 'METRIC',
        service: 'order-service',
        traceId: null,
        timestamp: t('10:01:37'),
        summary: 'broken metric',
        payload: { metric: 'p95_latency_ms', value: null, threshold: 100 },
      },
    ];

    const result = sliceIncidentTelemetry({ incident, evidence });

    expect(result.slicedEvidence.map((e) => e.id)).toEqual([
      'LOG-INFO-CORRELATED',
      'LOG-ERROR',
      'LOG-WARN-GROUPED',
      'METRIC-HEALTHY',
      'METRIC-NO-THRESHOLD',
      'METRIC-BAD-THRESHOLD',
    ]);
    expect(result.signals.errorOrWarnTraceIds).toEqual(['trace-fail-1', 'trace-fail-2']);
    expect(result.signals.breachedMetricIds).toEqual([]);
    expect(result.signals.contextualMetricIds).toEqual([
      'METRIC-HEALTHY',
      'METRIC-NO-THRESHOLD',
      'METRIC-BAD-THRESHOLD',
    ]);
    expect(result.signals.metricStatuses['METRIC-HEALTHY']).toMatchObject({
      thresholdBreached: false,
      status: 'BELOW_THRESHOLD',
    });
    expect(result.signals.metricStatuses['METRIC-NO-THRESHOLD']).toMatchObject({
      thresholdBreached: false,
      threshold: null,
      status: 'MISSING_OR_INVALID_THRESHOLD',
    });
    expect(result.signals.metricStatuses['METRIC-BAD-THRESHOLD']).toMatchObject({
      thresholdBreached: false,
      threshold: null,
      status: 'MISSING_OR_INVALID_THRESHOLD',
    });
    expect(result.excluded.noise).toEqual([
      { id: 'LOG-INFO-NOISE', type: 'LOG', reason: 'uncorrelated_non_error_log' },
    ]);
    expect(result.excluded.invalid).toEqual([
      { id: 'METRIC-BAD-VALUE', type: 'METRIC', reason: 'invalid_metric_value' },
    ]);
  });

  it('deduplicates duplicate IDs and duplicate semantic events while preserving original IDs', () => {
    const incident = makeIncident();
    const evidence = [
      {
        id: 'LOG-1001',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-a',
        timestamp: t('10:01:05'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR' },
      },
      {
        id: 'LOG-1001',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-a',
        timestamp: t('10:01:05'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR' },
      },
      {
        id: 'LOG-1002',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-a',
        timestamp: t('10:01:05'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR' },
      },
    ];

    const result = sliceIncidentTelemetry({ incident, evidence });

    expect(result.slicedEvidence.map((e) => e.id)).toEqual(['LOG-1001']);
    expect(result.stats.droppedDuplicates).toBe(2);
  });

  it('never discards mandatory evidence when mandatory count exceeds maxItems and caps only optional items', () => {
    const incident = makeIncident();
    const evidence = [
      {
        id: 'CHANGE-1001',
        type: 'CHANGE',
        service: 'payment-service',
        traceId: null,
        timestamp: t('10:00:00'),
        summary: 'config change',
        payload: { key: 'payment.db.pool_max' },
      },
      {
        id: 'LOG-1001',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-1',
        timestamp: t('10:01:00'),
        summary: 'ERROR 1',
        payload: { level: 'ERROR' },
      },
      {
        id: 'LOG-1002',
        type: 'LOG',
        service: 'order-service',
        traceId: 'trace-2',
        timestamp: t('10:01:01'),
        summary: 'ERROR 2',
        payload: { level: 'ERROR' },
      },
      {
        id: 'METRIC-1001',
        type: 'METRIC',
        service: 'payment-service',
        traceId: null,
        timestamp: t('10:01:05'),
        summary: 'breach',
        payload: { metric: 'db_pool_utilization', value: 100, threshold: 95 },
      },
      {
        id: 'LOG-WARN-1',
        type: 'LOG',
        service: 'inventory-service',
        traceId: 'trace-1',
        timestamp: t('10:01:10'),
        summary: 'WARN optional',
        payload: { level: 'WARN' },
      },
    ];

    const result = sliceIncidentTelemetry({
      incident,
      evidence,
      options: { maxItems: 2 },
    });

    expect(result.slicedEvidence.map((e) => e.id)).toEqual([
      'CHANGE-1001',
      'LOG-1001',
      'LOG-1002',
      'METRIC-1001',
    ]);
    expect(result.stats.capExceededByMandatory).toBe(true);
    expect(result.stats.mandatoryCount).toBe(4);
    expect(result.stats.droppedCapped).toBe(1);
    expect(result.excluded.capped).toEqual([
      { id: 'LOG-WARN-1', type: 'LOG', reason: 'max_items_cap' },
    ]);
  });

  it('triggers T1 when evidence has only WARN/INFO logs or contextual/incomplete metrics while still preserving them', () => {
    const incident = makeIncident();
    const evidence = [
      {
        id: 'LOG-WARN',
        type: 'LOG',
        service: 'inventory-service',
        traceId: 'trace-w',
        timestamp: t('10:01:10'),
        summary: 'WARN released stock',
        payload: { level: 'WARN' },
      },
      {
        id: 'METRIC-BELOW',
        type: 'METRIC',
        service: 'payment-service',
        traceId: null,
        timestamp: t('10:01:15'),
        summary: 'db_pool_utilization 50%',
        payload: { metric: 'db_pool_utilization', value: 50, threshold: 95 },
      },
      {
        id: 'METRIC-NO-THRESH',
        type: 'METRIC',
        service: 'payment-service',
        traceId: null,
        timestamp: t('10:01:20'),
        summary: 'request_rate',
        payload: { metric: 'request_rate', value: 500 },
      },
    ];

    const result = sliceIncidentTelemetry({ incident, evidence });

    expect(result.slicedEvidence.map((e) => e.id)).toEqual([
      'LOG-WARN',
      'METRIC-BELOW',
      'METRIC-NO-THRESH',
    ]);
    expect(result.signals.breachedMetricIds).toEqual([]);
    expect(result.signals.contextualMetricIds).toEqual(['METRIC-BELOW', 'METRIC-NO-THRESH']);
    expect(result.signals.candidateRootCauseServices).toEqual([]);
    expect(result.signals.t1Triggered).toBe(true);
  });

  it('slices METRIC series to maxSeriesPoints on cloned output without mutating source', () => {
    const incident = makeIncident();
    const series = Array.from({ length: 15 }, (_, idx) => ({
      t: `2026-12-01T10:01:${String(idx).padStart(2, '0')}.000Z`,
      value: 85 + idx,
    }));
    const metric = {
      id: 'METRIC-1005',
      type: 'METRIC',
      service: 'payment-service',
      traceId: null,
      timestamp: t('10:01:20'),
      summary: 'db_pool_utilization 100%',
      payload: { metric: 'db_pool_utilization', value: 100, threshold: 95, series },
    };

    const result = sliceIncidentTelemetry({
      incident,
      evidence: [metric],
      options: { maxSeriesPoints: 5 },
    });

    expect(result.slicedEvidence[0].payload.series).toHaveLength(5);
    expect(result.slicedEvidence[0].payload.series[0].value).toBe(95);
    expect(metric.payload.series).toHaveLength(15);
  });

  it('loads incident via Prisma evidence relation in sliceIncidentFromDb', async () => {
    const findUnique = vi.fn().mockResolvedValue({
      ...inc001Fixture.incident,
      evidence: inc001Fixture.evidence,
    });
    const prisma = { incident: { findUnique } };

    const result = await sliceIncidentFromDb(prisma, 'INC-001');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'INC-001' },
      include: { evidence: { orderBy: [{ timestamp: 'asc' }, { id: 'asc' }] } },
    });
    expect(result?.slicedEvidence).toHaveLength(4);

    findUnique.mockResolvedValueOnce(null);
    expect(await sliceIncidentFromDb(prisma, 'INC-999')).toBeNull();
  });
});
