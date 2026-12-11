import { describe, expect, it, vi } from 'vitest';
import { getServiceHealth } from '../src/services/health.service.js';

const now = new Date('2026-12-11T12:00:00.000Z');

describe('getServiceHealth', () => {
  it('combines open incident impact, sandbox faults, and recent evidence', async () => {
    const incidents = [
      {
        id: 'INC-001',
        blastRadius: 'order-service, inventory-service',
        evidence: [{ service: 'payment-service' }],
      },
    ];
    const recentEvidence = [
      {
        service: 'payment-service',
        type: 'LOG',
        timestamp: new Date('2026-12-11T11:59:30.000Z'),
        payload: { level: 'ERROR', occurrences: 3 },
      },
      {
        service: 'payment-service',
        type: 'LOG',
        timestamp: new Date('2026-12-11T11:59:40.000Z'),
        payload: { level: 'WARN', occurrences: 1 },
      },
      {
        service: 'payment-service',
        type: 'METRIC',
        timestamp: new Date('2026-12-11T11:59:50.000Z'),
        payload: { metric: 'p95_latency_ms', value: 2400 },
      },
      {
        service: 'payment-service',
        type: 'METRIC',
        timestamp: new Date('2026-12-11T11:59:55.000Z'),
        payload: { metric: 'error_rate', value: 8 },
      },
    ];
    const prisma = {
      incident: { findMany: vi.fn(async () => incidents) },
      evidenceItem: { findMany: vi.fn(async () => recentEvidence) },
    };
    const getSandboxStatus = vi.fn(async () => ({
      order: { reachable: true, config: { 'order.http.timeout_ms': 8000 } },
      payment: { reachable: true, config: { 'payment.db.pool_max': 2 } },
      inventory: { reachable: true, config: { 'inventory.accepting_traffic': false } },
    }));

    const result = await getServiceHealth(prisma, { now, getSandboxStatus });
    const byId = Object.fromEntries(result.services.map((service) => [service.id, service]));

    expect(byId['payment-service']).toMatchObject({
      status: 'CRITICAL',
      errorRatePercent: 15,
      p95LatencyMs: 2400,
      activeIncidentIds: ['INC-001'],
      activeFaults: ['fault1', 'fault5'],
    });
    expect(byId['order-service']).toMatchObject({
      status: 'DEGRADED',
      errorRatePercent: 5,
      p95LatencyMs: 1000,
      activeIncidentIds: ['INC-001'],
    });
    expect(byId['inventory-service']).toMatchObject({
      status: 'CRITICAL',
      activeFaults: ['fault4'],
    });
    expect(prisma.evidenceItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          timestamp: { gte: new Date(now.getTime() - 5 * 60_000) },
        }),
      }),
    );
  });

  it('reports unreachable services as critical without changing their sandbox shape', async () => {
    const prisma = {
      incident: { findMany: vi.fn(async () => []) },
      evidenceItem: { findMany: vi.fn(async () => []) },
    };
    const result = await getServiceHealth(prisma, {
      now,
      getSandboxStatus: async () => ({
        order: { reachable: false, error: 'connection refused' },
        payment: { reachable: true, config: {} },
        inventory: { reachable: true, config: {} },
      }),
    });

    expect(result.services[0]).toMatchObject({
      id: 'order-service',
      status: 'CRITICAL',
      reachable: false,
    });
    expect(result.services[1]?.status).toBe('HEALTHY');
  });

  it('degrades a healthy service when recent error evidence is present', async () => {
    const prisma = {
      incident: { findMany: vi.fn(async () => []) },
      evidenceItem: {
        findMany: vi.fn(async () => [{
          service: 'order-service',
          type: 'LOG',
          timestamp: new Date('2026-12-11T11:59:30.000Z'),
          payload: { level: 'ERROR', occurrences: 4 },
        }]),
      },
    };
    const result = await getServiceHealth(prisma, {
      now,
      getSandboxStatus: async () => ({
        order: { reachable: true, config: {} },
        payment: { reachable: true, config: {} },
        inventory: { reachable: true, config: {} },
      }),
    });

    expect(result.services[0]).toMatchObject({
      id: 'order-service',
      status: 'DEGRADED',
      errorRatePercent: 5,
    });
  });
});
