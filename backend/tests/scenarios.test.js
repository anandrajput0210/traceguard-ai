import { describe, expect, it } from 'vitest';
import { inventoryFaultDefaults } from '../../microservices/inventory-service/src/faults.js';
import { orderFaultDefaults } from '../../microservices/order-service/src/faults.js';
import { paymentFaultDefaults } from '../../microservices/payment-service/src/faults.js';
import { createConfig, createTelemetry } from '../../microservices/shared/telemetry.js';
import { DECOY, RESETS, SCENARIOS } from '../../microservices/shared/scenarios.js';

const defaults = { order: orderFaultDefaults, payment: paymentFaultDefaults, inventory: inventoryFaultDefaults };
const everyStep = [...Object.values(SCENARIOS).flatMap((s) => s.steps), DECOY, ...RESETS];

describe('sandbox scenarios', () => {
  it('only touch config keys that exist, with the right value type', () => {
    for (const step of everyStep) {
      const known = defaults[step.service];
      expect(known, `${step.service} is a known service`).toBeDefined();
      expect(Object.hasOwn(known, step.key), `${step.service} has ${step.key}`).toBe(true);
      expect(typeof step.value).toBe(typeof known[step.key]);
    }
  });

  it('reset restores the healthy default of every key a scenario can change', () => {
    const touched = new Set(everyStep.map((s) => `${s.service}:${s.key}`));
    for (const key of touched) {
      const reset = RESETS.find((r) => `${r.service}:${r.key}` === key);
      expect(reset, `${key} has a reset`).toBeDefined();
      expect(reset.value).toBe(defaults[reset.service][reset.key]);
    }
  });

  it('fault1 to fault5 exist and only fault5 expects an abstention', () => {
    expect(Object.keys(SCENARIOS)).toEqual(['fault1', 'fault2', 'fault3', 'fault4', 'fault5']);
    expect(Object.entries(SCENARIOS).filter(([, s]) => s.expect.rootCauseService === null).map(([n]) => n)).toEqual(['fault5']);
  });
});

describe('microservice config', () => {
  it('set() records a CHANGE event, setSilent() does not', () => {
    const telemetry = createTelemetry('payment-service');
    const config = createConfig({ 'payment.db.pool_max': 20 }, telemetry);
    config.set('payment.db.pool_max', 2, { author: 'deploy-bot', rolloutId: 'r1' });
    expect(telemetry.snapshot(0).changes).toHaveLength(1);
    config.setSilent('payment.db.pool_max', 5);
    expect(config.get('payment.db.pool_max')).toBe(5);
    expect(telemetry.snapshot(0).changes).toHaveLength(1);
  });
});
