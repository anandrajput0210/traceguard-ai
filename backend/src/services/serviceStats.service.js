import { env } from '../config/env.js';

/**
 * Reads measured request statistics from one microservice (`GET /stats`). Returns null when unreachable.
 */
export async function fetchServiceStats(serviceKey, windowMs, fetchFn = fetch) {
  const url = env.serviceUrls[serviceKey];
  if (!url) return null;
  try {
    const res = await fetchFn(`${url}/stats?windowMs=${windowMs}`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
