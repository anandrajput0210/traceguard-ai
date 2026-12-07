import { createService } from '../../shared/telemetry.js';
import { orderFaultDefaults } from './faults.js';
import { createOrderHandlers } from './order.js';

const port = Number(process.env.PORT) || 4001;
const paymentUrl = process.env.PAYMENT_URL || 'http://localhost:4002';
const inventoryUrl = process.env.INVENTORY_URL || 'http://localhost:4003';
const intervalMs = Number(process.env.METRIC_INTERVAL_MS) || 5000;

const { routes, onSample } = createOrderHandlers({ paymentUrl, inventoryUrl });

createService({
  name: 'order-service',
  port,
  intervalMs,
  defaults: orderFaultDefaults,
  routes,
  onSample,
}).listen();
