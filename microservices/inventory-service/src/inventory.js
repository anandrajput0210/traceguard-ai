import { randomBetween, sleep } from '../../shared/logger.js';

const SKUS = ['sku-apple', 'sku-bread', 'sku-milk', 'sku-rice', 'sku-tea'];

/**
 * Creates Inventory Service `/reserve` and `/release` routes and release-rate sampler.
 */
export function createInventoryHandlers() {
  const stock = Object.fromEntries(SKUS.map((s) => [s, 1_000_000]));
  let releases = 0;

  return {
    routes: {
      'POST /reserve': async ({ body, traceId, ctx }) => {
        await sleep(randomBetween(30, 90));
        const { sku, qty = 1 } = body;
        const { telemetry, config } = ctx;
        if (!config.get('inventory.accepting_traffic')) {
          telemetry.log('ERROR', 'inventory.reservations', 'reserve rejected: inventory is not accepting traffic (accepting_traffic=false)', { traceId, sku });
          return { status: 503, body: { error: 'NOT_ACCEPTING_TRAFFIC' } };
        }
        // Bad deploy: schema v2 is incompatible with the stock table, so about 40% of reservations fail.
        if (config.get('inventory.ledger.schema') === 'v2' && Math.random() < 0.4) {
          telemetry.log('ERROR', 'inventory.reservations', 'reserve failed: ledger schema v2 incompatible with stock table', { traceId, sku });
          return { status: 500, body: { error: 'LEDGER_SCHEMA_MISMATCH' } };
        }
        if (!(sku in stock)) return { status: 404, body: { error: 'UNKNOWN_SKU' } };
        if (stock[sku] < qty) return { status: 409, body: { error: 'OUT_OF_STOCK' } };
        stock[sku] -= qty;
        ctx.telemetry.log('INFO', 'inventory.reservations', `reserved ${qty} x ${sku}`, {
          traceId,
          sku,
          qty,
        });
        return { status: 200, body: { reserved: true } };
      },
      // Compensating call: order-service releases stock when payment fails.
      'POST /release': async ({ body, traceId, ctx }) => {
        await sleep(randomBetween(20, 60));
        const { sku, qty = 1 } = body;
        if (sku in stock) stock[sku] += qty;
        releases += 1;
        ctx.telemetry.log(
          'WARN',
          'inventory.reservations',
          `reservation released after failed checkout (${qty} x ${sku})`,
          { traceId, sku, qty },
        );
        return { status: 200, body: { released: true } };
      },
    },
    onSample: ({ telemetry, secs }) => {
      telemetry.metric('reservation_release_rate', 'per_s', Math.round((releases / secs) * 10) / 10);
      releases = 0;
    },
  };
}
