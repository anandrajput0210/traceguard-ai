import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import { HttpError, logStructured, readJson, send } from './logger.js';
import { summarizeSamples } from './stats.js';
import { getTraceId } from './trace-context.js';

const CAP = 20000;

/**
 * Keeps an in-memory ring buffer of logs, metrics, and config change events for `GET /telemetry`.
 */
export function createTelemetry(service, requestContext) {
  let seq = 0;
  const logs = [];
  const metrics = [];
  const changes = [];
  const stamp = () => new Date().toISOString();
  const store = (list, record) => {
    record.seq = ++seq;
    list.push(record);
    if (list.length > CAP) list.shift();
    return record;
  };

  return {
    log(level, logger, message, extra = {}) {
      const traceId = requestContext?.getStore();
      const record = store(logs, {
        timestamp: stamp(),
        service,
        level,
        logger,
        message,
        ...(traceId ? { traceId } : {}),
        ...extra,
      });
      logStructured(record);
    },
    metric(metric, unit, value, extra = {}) {
      store(metrics, { timestamp: stamp(), service, metric, unit, value, ...extra });
    },
    change(change) {
      const record = store(changes, { timestamp: stamp(), service, ...change });
      logStructured({ ...record, level: 'INFO', logger: 'config.change' });
      return record;
    },
    snapshot(since = 0) {
      const after = (list) => list.filter((r) => r.seq > since);
      return {
        service,
        now: stamp(),
        cursor: seq,
        logs: after(logs),
        metrics: after(metrics),
        changes: after(changes),
      };
    },
  };
}

/**
 * Runtime config store per microservice; every change emits a CHANGE telemetry event.
 */
export function createConfig(defaults, telemetry) {
  const values = { ...defaults };
  const listeners = [];

  return {
    get: (key) => values[key],
    all: () => ({ ...values }),
    onChange: (fn) => listeners.push(fn),
    /**
     * Changes a value WITHOUT recording a CHANGE event (simulates an undocumented hotfix or config drift).
     */
    setSilent(key, value) {
      if (!(key in values)) throw new HttpError(400, `Unknown config key: ${key}`);
      if (typeof value !== typeof values[key]) throw new HttpError(400, `${key} must be a ${typeof values[key]}`);
      const oldValue = values[key];
      values[key] = value;
      for (const fn of listeners) fn(key, value, oldValue);
    },
    set(key, value, { author, rolloutId } = {}) {
      if (!(key in values)) throw new HttpError(400, `Unknown config key: ${key}`);
      const oldValue = values[key];
      if (typeof value !== typeof oldValue) {
        throw new HttpError(400, `${key} must be a ${typeof oldValue}`);
      }
      if (typeof value === 'number') {
        const min = key.endsWith('_max') ? 1 : 0;
        if (!Number.isFinite(value) || value < min) {
          throw new HttpError(400, `${key} must be a number >= ${min}`);
        }
      }
      if (Object.is(oldValue, value)) return null;
      values[key] = value;
      const event = telemetry.change({
        changeType: key.startsWith('enable_') ? 'feature_flag' : 'config',
        key,
        oldValue,
        newValue: value,
        author: author ?? 'unknown',
        rolloutId: rolloutId ?? null,
      });
      for (const fn of listeners) fn(key, value, oldValue);
      return event;
    },
  };
}

/**
 * Shared HTTP microservice shell providing `/health`, `/telemetry`, `/stats` (measured request statistics) and `/admin/config`.
 */
export function createService({ name, port, defaults, routes, onSample, intervalMs = 5000 }) {
  const requestContext = new AsyncLocalStorage();
  const telemetry = createTelemetry(name, requestContext);
  const config = createConfig(defaults, telemetry);
  const ctx = { name, telemetry, config };
  let window = { requests: 0, errors: 0, latencies: [], traceIds: [] };
  let lastTraceId = null;
  const samples = []; // one entry per handled business request, for GET /stats

  const record = (ms, status, traceId, route) => {
    samples.push({ t: Date.now(), route, ms, status });
    if (samples.length > CAP) samples.shift();
    window.requests += 1;
    if (status >= 500) window.errors += 1;
    window.latencies.push(ms);
    if (traceId) {
      lastTraceId = traceId;
      if (!window.traceIds.includes(traceId)) window.traceIds.push(traceId);
    }
  };

  function sample() {
    const secs = intervalMs / 1000;
    const sorted = [...window.latencies].sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : 0;
    const traceIds = [...window.traceIds];
    const traceContext = { traceId: traceIds.at(-1) ?? lastTraceId, traceIds };
    telemetry.metric('request_rate', 'per_s', Math.round((window.requests / secs) * 10) / 10, traceContext);
    telemetry.metric(
      'error_rate',
      'percent',
      window.requests ? Math.round((window.errors / window.requests) * 1000) / 10 : 0,
      { threshold: 5, ...traceContext },
    );
    telemetry.metric('p95_latency_ms', 'ms', Math.round(p95), { threshold: 1000, ...traceContext });
    onSample?.({ telemetry, config, secs });
    window = { requests: 0, errors: 0, latencies: [], traceIds: [] };
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const key = `${req.method} ${url.pathname}`;
    const business = Object.hasOwn(routes, key);
    const started = performance.now();
    let traceId = null;
    try {
      if (key === 'GET /health') return send(res, 200, { status: 'ok', service: name });
      if (key === 'GET /telemetry') {
        return send(res, 200, telemetry.snapshot(Number(url.searchParams.get('since')) || 0));
      }
      if (key === 'GET /stats') {
        const windowMs = Math.min(Number(url.searchParams.get('windowMs')) || 300_000, 3_600_000);
        return send(res, 200, summarizeSamples(name, samples, windowMs));
      }
      if (key === 'GET /admin/config') return send(res, 200, config.all());
      if (key === 'POST /admin/config') {
        const body = await readJson(req);
        if (typeof body.key !== 'string' || !('value' in body)) {
          throw new HttpError(400, 'Body must be { key, value, author?, rolloutId? }');
        }
        const event = config.set(body.key, body.value, {
          author: body.author,
          rolloutId: body.rolloutId,
        });
        return send(res, 200, { changed: event !== null, event, config: config.all() });
      }
      if (key === 'POST /admin/chaos') {
        // Sandbox-only: change config without a CHANGE event, to model an undocumented change.
        const body = await readJson(req);
        if (typeof body.key !== 'string' || !('value' in body)) throw new HttpError(400, 'Body must be { key, value }');
        config.setSilent(body.key, body.value);
        return send(res, 200, { changed: true, silent: true, config: config.all() });
      }
      if (!business) throw new HttpError(404, 'Route not found');

      traceId = getTraceId(req.headers);
      const body = req.method === 'POST' ? await readJson(req) : {};
      const result = await requestContext.run(traceId, () =>
        routes[key]({ body, traceId, query: url.searchParams, ctx }),
      );
      record(performance.now() - started, result.status, traceId, key);
      res.setHeader('x-trace-id', traceId);
      return send(res, result.status, result.body);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (business) record(performance.now() - started, status, traceId, key);
      if (!(err instanceof HttpError)) {
        telemetry.log('ERROR', `${name}.server`, `Unhandled error: ${err?.message ?? err}`, {
          ...(traceId ? { traceId } : {}),
        });
      }
      return send(res, status, { error: err instanceof HttpError ? err.message : 'Internal error' });
    }
  }

  return {
    telemetry,
    config,
    listen() {
      const server = http.createServer(handle);
      const sampleTimer = setInterval(sample, intervalMs);
      sampleTimer.unref();
      server.once('close', () => clearInterval(sampleTimer));
      server.listen(port, () =>
        telemetry.log('INFO', `${name}.server`, `${name} listening on port ${port}`),
      );
      return server;
    },
  };
}
