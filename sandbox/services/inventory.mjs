import { randomBetween, sleep } from '../lib/http.mjs';
import { createService } from '../lib/service.mjs';

const port = Number(process.env.PORT) || 4003;
const SKUS = ['sku-apple', 'sku-bread', 'sku-milk', 'sku-rice', 'sku-tea'];
const stock = Object.fromEntries(SKUS.map((s) => [s, 1_000_000]));
let releases = 0;

createService({
  name: 'inventory-service',
  port,
  intervalMs: Number(process.env.METRIC_INTERVAL_MS) || 5000,
  defaults: { 'enable_stock_alerts': false },
  routes: {
    'POST /reserve': async ({ body, traceId, ctx }) => {
      await sleep(randomBetween(30, 90));
      const { sku, qty = 1 } = body;
      if (!(sku in stock)) return { status: 404, body: { error: 'UNKNOWN_SKU' } };
      if (stock[sku] < qty) return { status: 409, body: { error: 'OUT_OF_STOCK' } };
      stock[sku] -= qty;
      ctx.telemetry.log('INFO', 'inventory.reservations', `reserved ${qty} x ${sku}`, { traceId, sku, qty });
      return { status: 200, body: { reserved: true } };
    },
    // Compensating call: the order service releases stock when payment fails.
    'POST /release': async ({ body, traceId, ctx }) => {
      await sleep(randomBetween(20, 60));
      const { sku, qty = 1 } = body;
      if (sku in stock) stock[sku] += qty;
      releases += 1;
      ctx.telemetry.log('WARN', 'inventory.reservations', `reservation released after failed checkout (${qty} x ${sku})`, {
        traceId,
        sku,
        qty,
      });
      return { status: 200, body: { released: true } };
    },
  },
  onSample: ({ telemetry, secs }) => {
    telemetry.metric('reservation_release_rate', 'per_s', Math.round((releases / secs) * 10) / 10);
    releases = 0;
  },
}).listen();
