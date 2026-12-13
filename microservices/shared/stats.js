/**
 * Request statistics computed from the raw samples a service records for every business request.
 * Everything here is measured: counts, error counts and latencies come straight from handled requests.
 */
const MINUTE_MS = 60_000;

export function percentile(sortedAscending, fraction) {
  if (!sortedAscending.length) return null;
  const index = Math.min(sortedAscending.length - 1, Math.ceil(sortedAscending.length * fraction) - 1);
  return sortedAscending[Math.max(0, index)];
}

/** Summarises samples ({ t, ms, status }) of one route (or all routes). Empty input gives zero counts and null latencies. */
export function summarize(list) {
  const latencies = list.map((s) => s.ms).sort((a, b) => a - b);
  const errors = list.filter((s) => s.status >= 500);
  const round = (n) => (n === null ? null : Math.round(n));
  return {
    count: list.length,
    errors: errors.length,
    errorRatePercent: list.length ? Math.round((errors.length / list.length) * 1000) / 10 : 0,
    avgMs: list.length ? Math.round(latencies.reduce((sum, ms) => sum + ms, 0) / list.length) : null,
    p50Ms: round(percentile(latencies, 0.5)),
    p95Ms: round(percentile(latencies, 0.95)),
    p99Ms: round(percentile(latencies, 0.99)),
    minMs: round(latencies[0] ?? null),
    maxMs: round(latencies.at(-1) ?? null),
    lastErrorAt: errors.length ? new Date(Math.max(...errors.map((s) => s.t))).toISOString() : null,
  };
}

/**
 * @param samples  [{ t: epoch ms, route: "POST /checkout", ms, status }]
 * @param windowMs only samples newer than now - windowMs are used
 * perMinute has one bucket per minute, oldest first; the last bucket is the most recent 60 s.
 */
export function summarizeSamples(service, samples, windowMs, now = Date.now()) {
  const inWindow = samples.filter((s) => s.t >= now - windowMs && s.t <= now);
  const byRoute = new Map();
  for (const s of inWindow) {
    if (!byRoute.has(s.route)) byRoute.set(s.route, []);
    byRoute.get(s.route).push(s);
  }
  const minutes = Math.max(1, Math.round(windowMs / MINUTE_MS));
  const perMinute = [];
  for (let i = minutes - 1; i >= 0; i -= 1) {
    const end = now - i * MINUTE_MS;
    const bucket = inWindow.filter((s) => s.t > end - MINUTE_MS && s.t <= end);
    perMinute.push({
      endsAt: new Date(end).toISOString(),
      count: bucket.length,
      errors: bucket.filter((s) => s.status >= 500).length,
    });
  }
  return {
    service,
    windowMs,
    now: new Date(now).toISOString(),
    total: summarize(inWindow),
    routes: Object.fromEntries([...byRoute].map(([route, list]) => [route, summarize(list)])),
    perMinute,
  };
}
