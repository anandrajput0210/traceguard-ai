import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { createService } from '../../microservices/shared/telemetry.js';

describe('microservice trace propagation', () => {
  let server;

  afterEach(async () => {
    if (!server?.listening) return;
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    server = undefined;
  });

  it('attaches the incoming trace ID to request logs and emitted metric samples', async () => {
    const service = createService({
      name: 'trace-test',
      port: 0,
      defaults: {},
      intervalMs: 1000,
      routes: {
        'POST /work': async ({ traceId, ctx }) => {
          ctx.telemetry.log('INFO', 'trace-test.work', 'request handled');
          return { status: 200, body: { traceId } };
        },
      },
    });
    server = service.listen();
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test service did not bind a TCP port');

    const response = await fetch(`http://127.0.0.1:${address.port}/work`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-trace-id': 'ord-7f3a91' },
      body: '{}',
    });
    expect(await response.json()).toEqual({ traceId: 'ord-7f3a91' });
    await new Promise((resolve) => setTimeout(resolve, 1050));

    const snapshot = service.telemetry.snapshot();
    expect(snapshot.logs.find((row) => row.message === 'request handled')?.traceId).toBe('ord-7f3a91');
    expect(snapshot.metrics.length).toBeGreaterThan(0);
    expect(snapshot.metrics.every((metric) => metric.traceId === 'ord-7f3a91')).toBe(true);
    expect(snapshot.metrics.some((metric) => metric.traceIds.includes('ord-7f3a91'))).toBe(true);
  });
});
