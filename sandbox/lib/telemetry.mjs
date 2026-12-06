import { randomBytes } from 'node:crypto';

// Every service keeps its own ring buffer of logs, metrics and change events and serves them on
// GET /telemetry?since=<cursor>. The TraceGuard ingester polls that endpoint (and docker logs show
// the same JSON lines on stdout). `seq` is one counter per service, so `cursor` works for all three lists.
const CAP = 20000;

export const newTraceId = () => `trace-${randomBytes(4).toString('hex')}`;

export function createTelemetry(service) {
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
      const record = store(logs, { timestamp: stamp(), service, level, logger, message, ...extra });
      console.log(JSON.stringify(record));
    },
    metric(metric, unit, value, extra = {}) {
      store(metrics, { timestamp: stamp(), service, metric, unit, value, ...extra });
    },
    change(change) {
      const record = store(changes, { timestamp: stamp(), service, ...change });
      console.log(JSON.stringify({ ...record, level: 'INFO', logger: 'config.change' }));
      return record;
    },
    snapshot(since = 0) {
      const after = (list) => list.filter((r) => r.seq > since);
      return { service, now: stamp(), cursor: seq, logs: after(logs), metrics: after(metrics), changes: after(changes) };
    },
  };
}
