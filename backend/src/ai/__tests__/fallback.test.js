import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildDefaultFallbackCitations,
  runDeterministicFallback,
  scoreCandidateServices,
} from '../fallback.js';
import { FAILED_RULES } from '../evidence-verifier.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const inc001Fixture = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'fixtures', 'inc-001.json'), 'utf8'),
);

const t = (hhmmss) => `2026-12-01T${hhmmss}.000Z`;

function makeIncident(overrides = {}) {
  return {
    id: 'INC-300',
    title: 'Checkout degradation',
    status: 'OPEN',
    severity: 'P1',
    blastRadius: 'order-service, inventory-service',
    alertCount: 25,
    startedAt: t('10:01:02'),
    detectedAt: t('10:03:30'),
    createdAt: t('10:03:31'),
    ...overrides,
  };
}

describe('scoreCandidateServices (Blueprint Sec 6.2)', () => {
  it('awards +3/+2/+1 error rank, +4 pre-error valid CHANGE, +2 saturation, and applies +1 only on top primary ties', () => {
    const incident = makeIncident({ blastRadius: 'order-service, payment-service' });
    const evidence = [
      ...inc001Fixture.evidence,
      {
        id: 'LOG-ORD-1',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:05'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed', occurrences: 10 },
      },
    ];
    // Adjust fixture items to INC-300 for strict incidentId matching
    const normalized = evidence.map((e) => ({ ...e, incidentId: 'INC-300' }));
    const scores = scoreCandidateServices({
      incident,
      slicedEvidence: normalized,
      evidenceList: normalized,
    });

    expect(scores.map((s) => s.service)).toEqual(['payment-service', 'order-service']);
    expect(scores[0]).toMatchObject({
      service: 'payment-service',
      primaryScore: 9,
      totalScore: 9, // +3 earliest error +4 CHANGE-007 +2 saturation (100% pool) +0 (no primary tie)
      breakdown: {
        errorRankPoints: 3,
        preErrorChangePoints: 4,
        saturationPoints: 2,
        highestErrorSharePoints: 0,
      },
    });
    expect(scores[1]).toMatchObject({
      service: 'order-service',
      primaryScore: 2,
      totalScore: 2, // +2 second error +0 CHANGE-008 +0 saturation +0 (not tied for top primaryScore)
      breakdown: {
        errorRankPoints: 2,
        preErrorChangePoints: 0,
        saturationPoints: 0,
        highestErrorSharePoints: 0,
      },
    });
  });

  it('never allows +1 error-count bonus to overturn or falsely tie a 1-point primary-score lead, but breaks genuine primary ties', () => {
    const incident = makeIncident({ blastRadius: 'order-service, payment-service' });

    // Case A: payment-service primaryScore=4 (+2 second error +2 saturation) vs order-service primaryScore=3 (+3 earliest error, 25 occurrences)
    const onePointLeadEvidence = [
      {
        id: 'LOG-ORD',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed', occurrences: 25 },
      },
      {
        id: 'LOG-PAY',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:05'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR', message: 'Timeout acquiring connection from pool', occurrences: 2 },
      },
      {
        id: 'METRIC-PAY',
        incidentId: 'INC-300',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:06'),
        summary: 'db_pool_utilization 100%',
        payload: { metric: 'db_pool_utilization', unit: 'percent', value: 100, threshold: 95 },
      },
    ];

    const leadScores = scoreCandidateServices({
      incident,
      slicedEvidence: onePointLeadEvidence,
      evidenceList: onePointLeadEvidence,
    });
    expect(leadScores[0]).toMatchObject({
      service: 'payment-service',
      primaryScore: 4,
      totalScore: 4,
      breakdown: { highestErrorSharePoints: 0 },
    });
    expect(leadScores[1]).toMatchObject({
      service: 'order-service',
      primaryScore: 3,
      totalScore: 3,
      breakdown: { highestErrorSharePoints: 0 },
    });

    const leadRes = runDeterministicFallback({ incident, evidenceList: onePointLeadEvidence });
    expect(leadRes.status).toBe('HYPOTHESIS');
    expect(leadRes.rootCauseService).toBe('payment-service');

    // Case B: Genuine primary tie (both primaryScore=3) -> +1 tie-breaker breaks tie cleanly
    const primaryTieEvidence = [
      {
        id: 'LOG-PAY-TIE',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR', message: 'Timeout acquiring connection', occurrences: 12 },
      },
      {
        id: 'LOG-ORD-TIE',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed', occurrences: 3 },
      },
    ];

    const tieBrokenScores = scoreCandidateServices({
      incident,
      slicedEvidence: primaryTieEvidence,
      evidenceList: primaryTieEvidence,
    });
    expect(tieBrokenScores[0]).toMatchObject({
      service: 'payment-service',
      primaryScore: 3,
      totalScore: 4,
      breakdown: { highestErrorSharePoints: 1 },
    });
    expect(tieBrokenScores[1]).toMatchObject({
      service: 'order-service',
      primaryScore: 3,
      totalScore: 3,
      breakdown: { highestErrorSharePoints: 0 },
    });
  });

  it('does not award +4 for post-error or irrelevant CHANGEs', () => {
    const incident = makeIncident({ blastRadius: 'order-service, payment-service' });
    const evidence = [
      {
        id: 'CHANGE-UNREL',
        incidentId: 'INC-300',
        type: 'CHANGE',
        service: 'order-service',
        timestamp: t('09:50:00'),
        summary: 'enable_promo_banner changed',
        payload: { key: 'enable_promo_banner', oldValue: false, newValue: true },
      },
      {
        id: 'LOG-ORD',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed', occurrences: 5 },
      },
    ];

    const scores = scoreCandidateServices({
      incident,
      slicedEvidence: evidence,
      evidenceList: evidence,
    });
    expect(scores[0].breakdown.preErrorChangePoints).toBe(0);
  });
});

describe('runDeterministicFallback', () => {
  it('succeeds on INC-001 with NON_AI_FALLBACK, null tokensUsed, verified citations, and no actions', () => {
    const result = runDeterministicFallback({
      incident: inc001Fixture.incident,
      evidenceList: inc001Fixture.evidence,
      fallbackReason: 'forceFallback=true',
    });

    expect(result.provider).toBe('NON_AI_FALLBACK');
    expect(result.status).toBe('HYPOTHESIS');
    expect(result.rootCauseService).toBe('payment-service');
    expect(result.hypothesis).toContain('payment-service');
    expect(result.hypothesis).toContain('CHANGE-007');
    expect(result.tokensUsed).toBeNull();
    expect(result.latencyMs).toBeGreaterThanOrEqual(1);
    expect('actions' in result).toBe(false);

    // Every generated citation exists in INC-001 and passes verification; red herring CHANGE-008 is not falsely cited as CAUSE
    const citedIds = result.citations.map((c) => c.evidenceId);
    expect(citedIds).toEqual(['CHANGE-007', 'LOG-104', 'METRIC-022']);
    expect(result.citations.every((c) => c.verified === true && c.failedRules.length === 0)).toBe(
      true,
    );
    expect(result.verificationDetail.abstention.shouldAbstain).toBe(false);
  });

  it('abstains under T1 when evidence is empty or contains only WARN/contextual metrics', () => {
    const incident = makeIncident();
    const emptyRes = runDeterministicFallback({
      incident,
      evidenceList: [],
      fallbackReason: 'Gemini rate-limited',
    });

    expect(emptyRes.provider).toBe('NON_AI_FALLBACK');
    expect(emptyRes.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(emptyRes.rootCauseService).toBeNull();
    expect(emptyRes.hypothesis).toBeNull();
    expect(emptyRes.tokensUsed).toBeNull();
    expect(emptyRes.citations).toEqual([]);
    expect(emptyRes.uncertainty).toContain('T1');

    const contextualOnlyRes = runDeterministicFallback({
      incident,
      evidenceList: [
        {
          id: 'LOG-W',
          incidentId: 'INC-300',
          type: 'LOG',
          service: 'inventory-service',
          timestamp: t('10:01:10'),
          summary: 'WARN released stock',
          payload: { level: 'WARN', message: 'released stock' },
        },
        {
          id: 'METRIC-NO-THRESH',
          incidentId: 'INC-300',
          type: 'METRIC',
          service: 'payment-service',
          timestamp: t('10:01:15'),
          summary: 'request_rate 15/s',
          payload: { metric: 'request_rate', value: 15 },
        },
      ],
    });

    expect(contextualOnlyRes.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(contextualOnlyRes.rootCauseService).toBeNull();
    expect(contextualOnlyRes.uncertainty).toContain('T1');
  });

  it('abstains under T3 when only a single evidence type (e.g. LOG only) is available', () => {
    const incident = makeIncident({ blastRadius: 'payment-service, order-service' });
    const logOnlyEvidence = [
      {
        id: 'LOG-104',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR connection acquisition timeout',
        payload: { level: 'ERROR', logger: 'payment.db.pool', message: 'Timeout acquiring connection' },
      },
      {
        id: 'LOG-105',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:08'),
        summary: 'ERROR checkout failed',
        payload: { level: 'ERROR', message: 'checkout failed: payment-service 503' },
      },
    ];

    const res = runDeterministicFallback({
      incident,
      evidenceList: logOnlyEvidence,
      fallbackReason: 'Gemini offline',
    });

    expect(res.provider).toBe('NON_AI_FALLBACK');
    expect(res.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.rootCauseService).toBeNull();
    expect(res.hypothesis).toBeNull();
    expect(res.tokensUsed).toBeNull();
    expect(res.uncertainty).toContain('T3');
    expect(res.verificationDetail.abstention.triggers).toEqual(['T3']);
    // No CAUSE citations emitted when abstaining
    expect(res.citations.some((c) => c.role === 'CAUSE')).toBe(false);
  });

  it('produces INSUFFICIENT_EVIDENCE on tied top service scores instead of a coin flip', () => {
    const incident = makeIncident({ blastRadius: 'order-service, payment-service' });
    // Exact identical timestamp, no valid CHANGE, no saturation, equal error count -> tie (3 + 0 + 0 + 0 = 3 each)
    const tiedEvidence = [
      {
        id: 'LOG-PAY',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR payment failure',
        payload: { level: 'ERROR', message: 'payment failed', occurrences: 5 },
      },
      {
        id: 'LOG-ORD',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR order failure',
        payload: { level: 'ERROR', message: 'order failed', occurrences: 5 },
      },
    ];

    const res = runDeterministicFallback({ incident, evidenceList: tiedEvidence });

    expect(res.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.rootCauseService).toBeNull();
    expect(res.hypothesis).toBeNull();
    expect(res.uncertainty).toContain('tie');
    expect(res.scores[0].totalScore).toBe(res.scores[1].totalScore);
  });

  it('ignores invalid evidence (unknown services, malformed timestamps, NaN metrics) safely', () => {
    const incident = makeIncident();
    const malformedEvidence = [
      null,
      { id: '', type: 'LOG', service: 'payment-service', timestamp: t('10:01:02'), payload: { level: 'ERROR' } },
      {
        id: 'LOG-UNKNOWN-SVC',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'billing-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR unknown service',
        payload: { level: 'ERROR', message: 'boom' },
      },
      {
        id: 'LOG-BAD-TS',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: 'not-a-date',
        summary: 'ERROR invalid timestamp',
        payload: { level: 'ERROR' },
      },
      {
        id: 'METRIC-NAN',
        incidentId: 'INC-300',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:05'),
        summary: 'bad metric',
        payload: { metric: 'db_pool_utilization', value: Number.NaN, threshold: 95 },
      },
    ];

    const res = runDeterministicFallback({ incident, evidenceList: malformedEvidence });
    expect(res.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.rootCauseService).toBeNull();
    expect(res.tokensUsed).toBeNull();
  });

  it('keeps metadata verification and claim-support independent and abstains on unsupported CAUSE claims', () => {
    const incident = makeIncident();
    const evidence = [
      {
        id: 'LOG-104',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR', logger: 'payment.db.pool', message: 'Timeout acquiring connection from pool' },
      },
      {
        id: 'METRIC-CPU',
        incidentId: 'INC-300',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:05'),
        summary: 'cpu_utilization reached 95%',
        payload: { metric: 'cpu_utilization', unit: 'percent', value: 95, threshold: 90 },
      },
    ];

    // Simulate a citation builder proposing an unsupported claim (CPU metric backing a DB pool claim)
    // alongside a valid LOG-104 CAUSE citation -> T3 must trigger because only 1 CAUSE type passes both checks.
    const res = runDeterministicFallback({
      incident,
      evidenceList: evidence,
      buildCitations: () => [
        {
          evidenceId: 'LOG-104',
          role: 'CAUSE',
          claimText: 'payment-service logged connection pool timeout.',
        },
        {
          evidenceId: 'METRIC-CPU',
          role: 'CAUSE',
          claimText: 'Database connection pool utilization saturated at 95%.',
        },
      ],
    });

    // Metadata verification on METRIC-CPU passed independently, while claim support failed
    const cpuDetail = res.verificationDetail.detailed.find((d) => d.evidenceId === 'METRIC-CPU');
    expect(cpuDetail.metadataValid).toBe(true);
    expect(cpuDetail.verified).toBe(true);
    expect(cpuDetail.failedRules).toEqual([]);
    expect(cpuDetail.claimSupported).toBe(false);
    expect(cpuDetail.supportReason).toContain('cpu_utilization');

    // Unsupported claim triggers T3 abstention and never establishes a root cause
    expect(res.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.rootCauseService).toBeNull();
    expect(res.hypothesis).toBeNull();
    expect(res.verificationDetail.abstention.triggers).toEqual(['T3']);
    expect(res.uncertainty).toContain('Claim-support issues');
  });

  it('flags fabricated citations via verifier if emitted by a custom citation builder (T2 abstention)', () => {
    const incident = makeIncident();
    const res = runDeterministicFallback({
      incident,
      evidenceList: inc001Fixture.evidence.map((e) => ({ ...e, incidentId: 'INC-300' })),
      buildCitations: () => [
        {
          evidenceId: 'LOG-999999',
          role: 'CAUSE',
          claimText: 'Fabricated cause log',
        },
      ],
    });

    expect(res.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.rootCauseService).toBeNull();
    expect(res.verificationDetail.detailed[0].failedRules).toEqual([FAILED_RULES.NOT_FOUND]);
    expect(res.verificationDetail.abstention.triggers).toEqual(['T2']);
  });

  it('supports p95 latency 3x baseline saturation scoring and non-empty SYMPTOM citations', () => {
    const incident = makeIncident({ blastRadius: 'order-service, inventory-service' });
    const evidence = [
      {
        id: 'LOG-PAY',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR upstream latency timeout',
        payload: { level: 'ERROR', message: 'upstream gateway timeout' },
      },
      {
        id: 'METRIC-LAT',
        incidentId: 'INC-300',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:05'),
        summary: 'p95_latency_ms reached 1800 ms (threshold 1000 ms)',
        payload: {
          metric: 'p95_latency_ms',
          unit: 'ms',
          value: 1800,
          threshold: 1000,
          series: [
            { t: t('10:00:00'), value: 200 },
            { t: t('10:01:05'), value: 1800 },
          ],
        },
      },
      {
        id: 'LOG-ORD',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'order-service',
        timestamp: t('10:01:08'),
        summary: 'ERROR checkout failed: payment-service timeout',
        payload: { level: 'ERROR', message: 'checkout failed: payment-service timeout' },
      },
    ];

    const res = runDeterministicFallback({ incident, evidenceList: evidence });
    expect(res.status).toBe('HYPOTHESIS');
    expect(res.rootCauseService).toBe('payment-service');
    expect(res.scores[0].breakdown.saturationPoints).toBe(2);
    expect(res.citations.some((c) => c.role === 'SYMPTOM' && c.evidenceId === 'LOG-ORD')).toBe(
      true,
    );

    // Ensure default citation builder produces deterministic output
    const directCitations = buildDefaultFallbackCitations({
      topScoreEntry: res.scores[0],
      slicedEvidence: evidence,
      incident,
    });
    expect(directCitations.map((c) => c.evidenceId)).toEqual(['LOG-PAY', 'METRIC-LAT', 'LOG-ORD']);
  });

  it('abstains under T3 on single breaching METRIC-only evidence and under T1 on CHANGE-only evidence', () => {
    const incident = makeIncident({ blastRadius: 'payment-service' });

    // Single breaching METRIC-only -> T3 (single CAUSE type)
    const metricOnlyRes = runDeterministicFallback({
      incident,
      evidenceList: [
        {
          id: 'METRIC-ONLY',
          incidentId: 'INC-300',
          type: 'METRIC',
          service: 'payment-service',
          timestamp: t('10:01:05'),
          summary: 'db_pool_utilization reached 100%',
          payload: { metric: 'db_pool_utilization', unit: 'percent', value: 100, threshold: 95 },
        },
      ],
    });
    expect(metricOnlyRes.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(metricOnlyRes.rootCauseService).toBeNull();
    expect(metricOnlyRes.hypothesis).toBeNull();
    expect(metricOnlyRes.tokensUsed).toBeNull();
    expect(metricOnlyRes.verificationDetail.abstention.triggers).toEqual(['T3']);

    // CHANGE-only -> T1 (no ERROR log or breaching METRIC)
    const changeOnlyRes = runDeterministicFallback({
      incident,
      evidenceList: [
        {
          id: 'CHANGE-ONLY',
          incidentId: 'INC-300',
          type: 'CHANGE',
          service: 'payment-service',
          timestamp: t('10:00:00'),
          summary: 'payment.db.pool_max changed from 20 to 2',
          payload: { key: 'payment.db.pool_max', oldValue: 20, newValue: 2 },
        },
      ],
    });
    expect(changeOnlyRes.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(changeOnlyRes.rootCauseService).toBeNull();
    expect(changeOnlyRes.hypothesis).toBeNull();
    expect(changeOnlyRes.tokensUsed).toBeNull();
    expect(changeOnlyRes.uncertainty).toContain('T1');
  });

  it('produces identical output for shuffled evidence arrays, pre-sliced inputs, and repeated executions', () => {
    const fixedNow = () => 100;
    const baseEvidence = inc001Fixture.evidence.map((e) => ({ ...e }));
    const reversedEvidence = [...baseEvidence].reverse();
    const outOfWindowExtra = {
      id: 'LOG-OUT-OF-WINDOW',
      incidentId: 'INC-001',
      type: 'LOG',
      service: 'order-service',
      timestamp: t('10:05:00'),
      summary: 'ERROR after detectedAt',
      payload: { level: 'ERROR', message: 'too late', occurrences: 50 },
    };

    const run1 = runDeterministicFallback({
      incident: inc001Fixture.incident,
      evidenceList: baseEvidence,
      now: fixedNow,
    });
    const run2 = runDeterministicFallback({
      incident: inc001Fixture.incident,
      evidenceList: baseEvidence,
      now: fixedNow,
    });
    const runShuffledList = runDeterministicFallback({
      incident: inc001Fixture.incident,
      evidenceList: reversedEvidence,
      now: fixedNow,
    });
    const runShuffledPreSliced = runDeterministicFallback({
      incident: inc001Fixture.incident,
      evidenceList: [...reversedEvidence, outOfWindowExtra],
      slicedEvidence: [...reversedEvidence, outOfWindowExtra],
      now: fixedNow,
    });

    expect(run1).toEqual(run2);
    expect(run1).toEqual(runShuffledList);
    expect(run1).toEqual(runShuffledPreSliced);
  });

  it('keeps HYPOTHESIS when 2+ supported CAUSE types exist alongside a flagged unsupported claim, and truncates long claims to 400 chars', () => {
    const incident = makeIncident({ blastRadius: 'order-service, inventory-service' });
    const longVal = 'x'.repeat(500);
    const evidence = [
      {
        id: 'CHANGE-007',
        incidentId: 'INC-300',
        type: 'CHANGE',
        service: 'payment-service',
        timestamp: t('10:00:00'),
        summary: 'payment.db.pool_max changed from 20 to 2',
        payload: { key: 'payment.db.pool_max', oldValue: 20, newValue: 2 },
      },
      {
        id: 'LOG-104',
        incidentId: 'INC-300',
        type: 'LOG',
        service: 'payment-service',
        timestamp: t('10:01:02'),
        summary: 'ERROR pool timeout',
        payload: { level: 'ERROR', logger: 'payment.db.pool', message: 'Timeout acquiring connection from pool' },
      },
      {
        id: 'METRIC-CPU',
        incidentId: 'INC-300',
        type: 'METRIC',
        service: 'payment-service',
        timestamp: t('10:01:05'),
        summary: 'cpu_utilization reached 95%',
        payload: { metric: 'cpu_utilization', unit: 'percent', value: 95, threshold: 90 },
      },
    ];

    const res = runDeterministicFallback({
      incident,
      evidenceList: evidence,
      buildCitations: () => [
        {
          evidenceId: 'CHANGE-007',
          role: 'CAUSE',
          claimText: 'payment.db.pool_max changed from 20 to 2 prior to the first error.',
        },
        {
          evidenceId: 'LOG-104',
          role: 'CAUSE',
          claimText: 'payment-service logged connection acquisition timeout.',
        },
        {
          evidenceId: 'METRIC-CPU',
          role: 'CAUSE',
          claimText: 'Database connection pool utilization saturated at 95%.',
        },
      ],
    });

    // 2 supported CAUSE types (CHANGE + LOG) establish HYPOTHESIS; unsupported CPU claim stays metadata-verified but flagged
    expect(res.status).toBe('HYPOTHESIS');
    expect(res.rootCauseService).toBe('payment-service');
    expect(res.citations.find((c) => c.evidenceId === 'METRIC-CPU').verified).toBe(true);
    expect(
      res.verificationDetail.detailed.find((d) => d.evidenceId === 'METRIC-CPU').claimSupported,
    ).toBe(false);
    expect(res.verificationDetail.supportIssues).toHaveLength(1);
    expect(res.uncertainty).toContain('flagged unsupported claim(s)');
    expect(res.uncertainty).not.toContain('excluded unsupported citation(s)');

    // Truncation check on buildDefaultFallbackCitations for overly long CHANGE and METRIC payloads
    const longCitations = buildDefaultFallbackCitations({
      topScoreEntry: { service: 'payment-service', passingChangeIds: ['CHANGE-LONG'] },
      incident,
      slicedEvidence: [
        {
          id: 'CHANGE-LONG',
          incidentId: 'INC-300',
          type: 'CHANGE',
          service: 'payment-service',
          timestamp: t('10:00:00'),
          payload: { key: 'payment.db.pool_max', oldValue: longVal, newValue: 2 },
        },
        {
          id: 'METRIC-LONG',
          incidentId: 'INC-300',
          type: 'METRIC',
          service: 'payment-service',
          timestamp: t('10:01:05'),
          payload: { metric: `db_pool_${longVal}`, unit: 'percent', value: 100, threshold: 95 },
        },
      ],
    });
    expect(longCitations[0].claimText.length).toBeLessThanOrEqual(400);
    expect(longCitations[1].claimText.length).toBeLessThanOrEqual(400);
  });
});
