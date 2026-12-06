import { HttpError } from './errors.mjs';

export function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

export async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON');
  }
}

/** POST JSON to another service. Never throws: timeouts and connection errors come back as { ok: false, status: 0 }. */
export async function callJson(url, body, { traceId, timeoutMs }) {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-trace-id': traceId },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body: data, ms: Math.round(performance.now() - started) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err?.name === 'TimeoutError' ? 'timeout' : 'unreachable',
      ms: Math.round(performance.now() - started),
    };
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const randomBetween = (min, max) => min + Math.random() * (max - min);
