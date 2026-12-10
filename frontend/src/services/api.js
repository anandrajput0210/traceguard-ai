import axios from 'axios';
import { API_BASE_URL, ENABLE_MOCK_FALLBACK } from '../utils/constants';

let connectionMode = 'checking'; // 'live' | 'demo' | 'checking'
const listeners = new Set();

export function getConnectionMode() {
  return connectionMode;
}

export function setConnectionMode(nextMode) {
  if (connectionMode !== nextMode) {
    connectionMode = nextMode;
    listeners.forEach((cb) => cb(connectionMode));
  }
}

export function subscribeConnectionMode(cb) {
  listeners.add(cb);
  cb(connectionMode);
  return () => listeners.delete(cb);
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.response.use(
  (response) => {
    setConnectionMode('live');
    return response;
  },
  (error) => {
    // Only mark as offline/demo on network/gateway failures, NOT on contract 4xx responses (400, 404, 409)
    if (!error.response || error.response.status >= 502) {
      if (ENABLE_MOCK_FALLBACK) {
        setConnectionMode('demo');
      }
    } else {
      setConnectionMode('live');
    }
    return Promise.reject(error);
  }
);

export function extractApiError(err) {
  return (
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.message ||
    'Request failed'
  );
}

/**
 * Executes a live backend request and falls back to mockFn ONLY when
 * VITE_ENABLE_MOCK_FALLBACK is true and the backend is unreachable (network error / 502-504).
 * Real contract errors (400 VALIDATION_ERROR, 404 NOT_FOUND, 409 INVALID_STATE / ALREADY_DECIDED,
 * 501 NOT_IMPLEMENTED) are rethrown so the UI handles them accurately.
 */
export async function withFallback(requestFn, mockFn) {
  try {
    const result = await requestFn();
    setConnectionMode('live');
    return { data: result, source: 'live' };
  } catch (err) {
    const status = err?.response?.status;
    const isUnreachable = !err?.response || status === 502 || status === 503 || status === 504;
    if (!isUnreachable || !ENABLE_MOCK_FALLBACK) {
      throw err;
    }
    setConnectionMode('demo');
    const fallbackData = await Promise.resolve(mockFn(err));
    return { data: fallbackData, source: 'demo' };
  }
}
