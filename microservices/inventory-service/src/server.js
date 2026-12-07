import { createService } from '../../shared/telemetry.js';
import { inventoryFaultDefaults } from './faults.js';
import { createInventoryHandlers } from './inventory.js';

const port = Number(process.env.PORT) || 4003;
const intervalMs = Number(process.env.METRIC_INTERVAL_MS) || 5000;

const { routes, onSample } = createInventoryHandlers();

createService({
  name: 'inventory-service',
  port,
  intervalMs,
  defaults: inventoryFaultDefaults,
  routes,
  onSample,
}).listen();
