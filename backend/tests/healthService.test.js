import { describe, expect, it, vi } from 'vitest';
import { getServiceHealth } from '../src/services/health.service.js';

const healthyConfig = {
  order: { reachable: true, config: {} },
  payment: { reachable: true, config: {} },
  inventory: { reachable: true, config: {} },
};
const stats = (total) => ({ total: { count: 50, errors: 0, errorRatePercent: 0, p95Ms: 120, ...total } });
const prismaWith = (incidents = []) => ({ incident: { findMany: vi.fn(async () => incidents) } });

describe('getServiceHealth (measured data only)', () => {
  it('reports measured error rate and p95 and never invents minimums', async () => {
    const result = await getServiceHealth(prismaWith(), {
      getSandboxStatus: async () => healthyConfig,
      getStats: async (key) => (key === 'payment' ? stats({ errorRatePercent: 7.5, p95Ms: 1300 }) : stats({})),
    });
    const byId = Object.fromEntries(result.services.map((s) => [s.id, s]));
    expect(byId['payment-service']).toMatchObject({ status: 'DEGRADED', errorRatePercent: 7.5, p95LatencyMs: 1300 });
    expect(byId['order-service']).toMatchObject({ status: 'HEALTHY', errorRatePercent: 0, p95LatencyMs: 120 });
  });

  it('marks a service CRITICAL when a known fault setting is active, but keeps the measured numbers', async () => {
    const result = await getServiceHealth(prismaWith(), {
      getSandboxStatus: async () => ({ ...healthyConfig, payment: { reachable: true, config: { 'payment.db.pool_max': 2 } } }),
      getStats: async () => stats({ errorRatePercent: 0, p95Ms: 130 }),
    });
    const payment = result.services.find((s) => s.id === 'payment-service');
    expect(payment).toMatchObject({ status: 'CRITICAL', errorRatePercent: 0, p95LatencyMs: 130 });
    expect(payment.activeFaults).toContain('fault1');
  });

  it('degrades a service named in an open incident', async () => {
    const result = await getServiceHealth(prismaWith([{ id: 'INC-002', blastRadius: 'order-service', evidence: [] }]), {
      getSandboxStatus: async () => healthyConfig,
      getStats: async () => stats({}),
    });
    expect(result.services.find((s) => s.id === 'order-service')).toMatchObject({ status: 'DEGRADED', activeIncidentIds: ['INC-002'] });
  });

  it('reports no latency and zero errors when there was no traffic or the service gave no stats', async () => {
    const result = await getServiceHealth(prismaWith(), {
      getSandboxStatus: async () => healthyConfig,
      getStats: async () => null,
    });
    expect(result.services[0]).toMatchObject({ errorRatePercent: 0, p95LatencyMs: null, requestsLastMinute: 0 });
  });

  it('reports unreachable services as CRITICAL', async () => {
    const result = await getServiceHealth(prismaWith(), {
      getSandboxStatus: async () => ({ ...healthyConfig, order: { reachable: false, error: 'connection refused' } }),
      getStats: async () => null,
    });
    expect(result.services[0]).toMatchObject({ id: 'order-service', status: 'CRITICAL', reachable: false });
    expect(result.services[1].status).toBe('HEALTHY');
  });
});
