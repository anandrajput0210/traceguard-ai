import http from 'node:http';
import { createConfig } from './config.mjs';
import { HttpError } from './errors.mjs';
import { readJson, send } from './http.mjs';
import { createTelemetry, newTraceId } from './telemetry.mjs';

/**
 * Tiny HTTP service shell (Node built-ins only, no npm install needed).
 * Built in: GET /health, GET /telemetry?since=, GET /admin/config, POST /admin/config.
 * Business routes are `{ "POST /path": async ({ body, traceId, ctx }) => ({ status, body }) }`.
 */
export function createService({ name, port, defaults, routes, onSample, intervalMs = 5000 }) {
  const telemetry = createTelemetry(name);
  const config = createConfig(defaults, telemetry);
  const ctx = { name, telemetry, config };
  let window = { requests: 0, errors: 0, latencies: [] };

  const record = (ms, status) => {
    window.requests += 1;
    if (status >= 500) window.errors += 1;
    window.latencies.push(ms);
  };

  function sample() {
    const secs = intervalMs / 1000;
    const sorted = [...window.latencies].sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : 0;
    telemetry.metric('request_rate', 'per_s', Math.round((window.requests / secs) * 10) / 10);
    telemetry.metric(
      'error_rate',
      'percent',
      window.requests ? Math.round((window.errors / window.requests) * 1000) / 10 : 0,
      { threshold: 5 },
    );
    telemetry.metric('p95_latency_ms', 'ms', Math.round(p95), { threshold: 1000 });
    onSample?.({ telemetry, config, secs });
    window = { requests: 0, errors: 0, latencies: [] };
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const key = `${req.method} ${url.pathname}`;
    const business = Object.hasOwn(routes, key);
    const started = performance.now();
    try {
      if (key === 'GET /health') return send(res, 200, { status: 'ok', service: name });
      if (key === 'GET /telemetry') {
        return send(res, 200, telemetry.snapshot(Number(url.searchParams.get('since')) || 0));
      }
      if (key === 'GET /admin/config') return send(res, 200, config.all());
      if (key === 'POST /admin/config') {
        const body = await readJson(req);
        if (typeof body.key !== 'string' || !('value' in body)) {
          throw new HttpError(400, 'Body must be { key, value, author?, rolloutId? }');
        }
        const event = config.set(body.key, body.value, { author: body.author, rolloutId: body.rolloutId });
        return send(res, 200, { changed: event !== null, event, config: config.all() });
      }
      if (!business) throw new HttpError(404, 'Route not found');

      const body = req.method === 'POST' ? await readJson(req) : {};
      const traceId = req.headers['x-trace-id'] || newTraceId();
      const result = await routes[key]({ body, traceId, query: url.searchParams, ctx });
      record(performance.now() - started, result.status);
      res.setHeader('x-trace-id', traceId);
      return send(res, result.status, result.body);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (business) record(performance.now() - started, status);
      if (!(err instanceof HttpError)) {
        telemetry.log('ERROR', `${name}.server`, `Unhandled error: ${err?.message ?? err}`);
      }
      return send(res, status, { error: err instanceof HttpError ? err.message : 'Internal error' });
    }
  }

  return {
    telemetry,
    config,
    listen() {
      const server = http.createServer(handle);
      setInterval(sample, intervalMs).unref();
      server.listen(port, () => telemetry.log('INFO', `${name}.server`, `${name} listening on port ${port}`));
      return server;
    },
  };
}
