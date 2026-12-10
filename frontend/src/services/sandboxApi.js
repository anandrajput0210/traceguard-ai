import axios from 'axios';
import { apiClient, withFallback } from './api';
import {
  demoInjectFault,
  demoPlaceOrder,
  demoResetSandbox,
  getDemoSandboxStatus,
} from '../utils/mockData';

/**
 * GET /api/sandbox/status -> { services: { order, payment, inventory } }
 */
export async function fetchSandboxStatus() {
  return withFallback(
    async () => {
      const res = await apiClient.get('/sandbox/status');
      return {
        services: res.data?.services || {},
      };
    },
    () => getDemoSandboxStatus()
  );
}

/**
 * POST /api/sandbox/fault -> { fault, title, primary, decoy }
 */
export async function injectFault({ fault = 'fault1', includeDecoy = false }) {
  return withFallback(
    async () => {
      const res = await apiClient.post('/sandbox/fault', { fault, includeDecoy });
      return res.data;
    },
    () => demoInjectFault({ fault, includeDecoy })
  );
}

/**
 * POST /api/sandbox/reset
 */
export async function resetSandboxFaults() {
  return withFallback(
    async () => {
      const res = await apiClient.post('/sandbox/reset');
      return res.data;
    },
    () => demoResetSandbox()
  );
}

/**
 * Sends a real checkout request to order-service (`POST /checkout` via Vite proxy `/order-service/checkout`),
 * falling back to simulated order execution when order-service is offline.
 */
export async function placeSimulatedOrder({ sku = 'sku-apple', qty = 1, amount = 34, items = [] }) {
  return withFallback(
    async () => {
      const started = performance.now();
      try {
        const res = await axios.post(
          '/order-service/checkout',
          { sku, qty, amount },
          { timeout: 10000 }
        );
        const latencyMs = Math.round(performance.now() - started);
        const traceId = res.headers?.['x-trace-id'] || `trace-${Math.random().toString(16).slice(2, 10)}`;
        return {
          orderId: res.data?.orderId || `ord-${Math.random().toString(16).slice(2, 8)}`,
          paymentId: res.data?.paymentId || null,
          traceId,
          items,
          total: amount,
          httpStatus: res.status,
          latencyMs,
          status: 'success',
          message: `checkout completed ${res.data?.orderId || ''}`.trim(),
          incidentId: null,
          timestamp: new Date().toISOString(),
        };
      } catch (err) {
        // If order-service actually responded with 502 (fault active!), record the real failure response
        if (err.response && err.response.status >= 400 && err.response.status < 504 && err.response.data?.error) {
          const latencyMs = Math.round(performance.now() - started);
          const traceId =
            err.response.headers?.['x-trace-id'] || `trace-${Math.random().toString(16).slice(2, 10)}`;
          return {
            orderId: err.response.data?.orderId || `ord-${Math.random().toString(16).slice(2, 8)}`,
            traceId,
            items,
            total: amount,
            httpStatus: err.response.status,
            latencyMs,
            status: 'failed',
            message: `${err.response.data.error} from order-service`,
            incidentId: null,
            timestamp: new Date().toISOString(),
          };
        }
        throw err;
      }
    },
    () => demoPlaceOrder({ sku, qty, amount, items })
  );
}
