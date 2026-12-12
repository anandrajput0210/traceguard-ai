import { describe, expect, it } from 'vitest';
import {
  isSensitiveKeyName,
  redactEvidenceBundle,
  redactEvidenceItem,
} from '../redactor.js';

describe('isSensitiveKeyName', () => {
  it('detects sensitive credential keys and avoids false positives on non-secrets', () => {
    expect(isSensitiveKeyName('password')).toBe(true);
    expect(isSensitiveKeyName('payment.db.password')).toBe(true);
    expect(isSensitiveKeyName('apiKey')).toBe(true);
    expect(isSensitiveKeyName('api_key')).toBe(true);
    expect(isSensitiveKeyName('accessToken')).toBe(true);
    expect(isSensitiveKeyName('authorization')).toBe(true);
    expect(isSensitiveKeyName('clientSecret')).toBe(true);

    expect(isSensitiveKeyName('author')).toBe(false);
    expect(isSensitiveKeyName('tokensUsed')).toBe(false);
    expect(isSensitiveKeyName('payment.db.pool_max')).toBe(false);
  });
});

describe('redactEvidenceItem & redactEvidenceBundle', () => {
  it('redacts passwords, API keys, authorization headers, JWTs, DB URLs, and emails', () => {
    const original = {
      id: 'LOG-1001',
      incidentId: 'INC-002',
      type: 'LOG',
      service: 'payment-service',
      traceId: 'trace-99aa11bb',
      timestamp: '2026-12-01T10:01:02.000Z',
      summary:
        'ERROR auth failed for alice@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.abcdef12.sig123456',
      payload: {
        level: 'ERROR',
        logger: 'payment.auth',
        message:
          'Connect failed postgresql://admin:superSecretPass@db.internal:5432/prod api_key=AIzaSyDummyKey1234567890123456',
        authorization: 'Bearer tok_live_abc123456',
        apiKey: 'sk-proj-1234567890abcdef123456',
        nested: {
          dbPassword: 'my-secret-password',
          user: {
            email: 'bob@corp.org',
            note: 'password=inlinepass token=tok12345',
          },
          items: [{ accessToken: 'secret-token-value', okField: 'keep-me' }],
        },
        occurrences: 4,
      },
      redacted: false,
    };

    const snapshotBefore = JSON.stringify(original);
    const { item, didRedact, redactedPaths } = redactEvidenceItem(original);

    expect(didRedact).toBe(true);
    expect(item.redacted).toBe(true);
    expect(redactedPaths.length).toBeGreaterThan(0);

    // Identity and structural debugging metadata remain intact
    expect(item.id).toBe('LOG-1001');
    expect(item.incidentId).toBe('INC-002');
    expect(item.service).toBe('payment-service');
    expect(item.traceId).toBe('trace-99aa11bb');
    expect(item.timestamp).toBe('2026-12-01T10:01:02.000Z');
    expect(item.payload.level).toBe('ERROR');
    expect(item.payload.logger).toBe('payment.auth');
    expect(item.payload.occurrences).toBe(4);

    // Secrets scrubbed
    expect(item.summary).not.toContain('alice@example.com');
    expect(item.summary).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(item.summary).toContain('[REDACTED_EMAIL]');
    expect(item.summary).toContain('[REDACTED_TOKEN]');
    expect(item.payload.message).not.toContain('superSecretPass');
    expect(item.payload.message).not.toContain('AIzaSyDummyKey1234567890123456');
    expect(item.payload.authorization).toBe('[REDACTED]');
    expect(item.payload.apiKey).toBe('[REDACTED]');
    expect(item.payload.nested.dbPassword).toBe('[REDACTED]');
    expect(item.payload.nested.user.email).toBe('[REDACTED_EMAIL]');
    expect(item.payload.nested.user.note).toBe('password=[REDACTED] token=[REDACTED]');
    expect(item.payload.nested.items[0].accessToken).toBe('[REDACTED]');
    expect(item.payload.nested.items[0].okField).toBe('keep-me');

    // Original input is untouched
    expect(JSON.stringify(original)).toBe(snapshotBefore);
  });

  it('inspects nested payload.series entries instead of exempting the entire array', () => {
    const metric = {
      id: 'METRIC-1001',
      incidentId: 'INC-002',
      type: 'METRIC',
      service: 'payment-service',
      traceId: null,
      timestamp: '2026-12-01T10:01:05.000Z',
      summary: 'db_pool_utilization reached 100%',
      payload: {
        metric: 'db_pool_utilization',
        unit: 'percent',
        value: 100,
        threshold: 95,
        series: [
          { t: '2026-12-01T10:00:00.000Z', value: 40 },
          {
            t: '2026-12-01T10:01:00.000Z',
            value: 100,
            apiKey: 'sk-1234567890abcdef123456',
            debugNote: 'contact ops@example.com',
          },
        ],
      },
      redacted: false,
    };

    const { item, didRedact } = redactEvidenceItem(metric);

    expect(didRedact).toBe(true);
    expect(item.redacted).toBe(true);
    expect(item.payload.series[0]).toEqual({ t: '2026-12-01T10:00:00.000Z', value: 40 });
    expect(item.payload.series[1].t).toBe('2026-12-01T10:01:00.000Z');
    expect(item.payload.series[1].value).toBe(100);
    expect(item.payload.series[1].apiKey).toBe('[REDACTED]');
    expect(item.payload.series[1].debugNote).toBe('contact [REDACTED_EMAIL]');
  });

  it('redacts sensitive oldValue/newValue on CHANGE items while preserving safe config changes', () => {
    const secretChange = {
      id: 'CHANGE-1001',
      incidentId: 'INC-002',
      type: 'CHANGE',
      service: 'payment-service',
      traceId: null,
      timestamp: '2026-12-01T10:00:00.000Z',
      summary: 'payment.db.password changed from oldSecret123 to newSecret456',
      payload: {
        changeType: 'config',
        key: 'payment.db.password',
        oldValue: 'oldSecret123',
        newValue: 'newSecret456',
        author: 'deploy-bot',
        rolloutId: 'rollout-0900',
      },
      redacted: false,
    };

    const inlineSecretChange = {
      id: 'CHANGE-1002',
      incidentId: 'INC-002',
      type: 'CHANGE',
      service: 'payment-service',
      traceId: null,
      timestamp: '2026-12-01T10:00:05.000Z',
      summary: 'payment.db.dsn changed',
      payload: {
        changeType: 'config',
        key: 'payment.db.dsn',
        oldValue: 'postgresql://app:oldpw@db:5432/app',
        newValue: 'postgresql://app:newpw@db:5432/app',
        author: 'deploy-bot',
        rolloutId: 'rollout-0901',
      },
      redacted: false,
    };

    const safeChange = {
      id: 'CHANGE-007',
      incidentId: 'INC-001',
      type: 'CHANGE',
      service: 'payment-service',
      traceId: null,
      timestamp: '2026-12-01T10:00:00.000Z',
      summary: 'payment.db.pool_max changed from 20 to 2 (rollout-0412)',
      payload: {
        changeType: 'config',
        key: 'payment.db.pool_max',
        oldValue: 20,
        newValue: 2,
        author: 'deploy-bot',
        rolloutId: 'rollout-0412',
      },
      redacted: false,
    };

    const resSecret = redactEvidenceItem(secretChange);
    expect(resSecret.didRedact).toBe(true);
    expect(resSecret.item.payload.key).toBe('payment.db.password');
    expect(resSecret.item.payload.oldValue).toBe('[REDACTED]');
    expect(resSecret.item.payload.newValue).toBe('[REDACTED]');
    expect(resSecret.item.payload.author).toBe('deploy-bot');
    expect(resSecret.item.summary).not.toContain('oldSecret123');
    expect(resSecret.item.summary).not.toContain('newSecret456');

    const resDsn = redactEvidenceItem(inlineSecretChange);
    expect(resDsn.didRedact).toBe(true);
    expect(resDsn.item.payload.oldValue).toBe('postgresql://[REDACTED]:[REDACTED]@db:5432/app');
    expect(resDsn.item.payload.newValue).toBe('postgresql://[REDACTED]:[REDACTED]@db:5432/app');

    const resSafe = redactEvidenceItem(safeChange);
    expect(resSafe.didRedact).toBe(false);
    expect(resSafe.item.redacted).toBe(false);
    expect(resSafe.item.payload.oldValue).toBe(20);
    expect(resSafe.item.payload.newValue).toBe(2);
  });

  it('produces deterministic bundle output across repeated invocations', () => {
    const bundle = [
      {
        id: 'LOG-1',
        type: 'LOG',
        service: 'order-service',
        traceId: 'trace-1',
        timestamp: '2026-12-01T10:01:00.000Z',
        summary: 'user@example.com failed',
        payload: { level: 'ERROR', token: 'abc' },
        redacted: false,
      },
      {
        id: 'LOG-2',
        type: 'LOG',
        service: 'payment-service',
        traceId: 'trace-1',
        timestamp: '2026-12-01T10:01:02.000Z',
        summary: 'clean timeout message',
        payload: { level: 'ERROR', poolMax: 2 },
        redacted: false,
      },
    ];

    const first = redactEvidenceBundle(bundle);
    const second = redactEvidenceBundle(bundle);

    expect(first).toEqual(second);
    expect(first.redactionCount).toBe(1);
    expect(first.redactedIds).toEqual(['LOG-1']);
    expect(first.items[1].redacted).toBe(false);
  });
});
