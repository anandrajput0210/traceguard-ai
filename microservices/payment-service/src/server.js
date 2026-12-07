import { createService } from '../../shared/telemetry.js';
import { Pool, paymentFaultDefaults } from './faults.js';
import { createPaymentHandlers } from './payment.js';

const port = Number(process.env.PORT) || 4002;
const intervalMs = Number(process.env.METRIC_INTERVAL_MS) || 5000;

let service;
const pool = new Pool(() => service.config.get('payment.db.pool_max'));
const { routes, onSample } = createPaymentHandlers(pool);

service = createService({
  name: 'payment-service',
  port,
  intervalMs,
  defaults: paymentFaultDefaults,
  routes,
  onSample,
});

service.config.onChange((key) => {
  if (key === 'payment.db.pool_max') pool.drain();
});

service.listen();
