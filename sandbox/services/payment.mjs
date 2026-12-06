import { randomBytes } from 'node:crypto';
import { randomBetween, sleep } from '../lib/http.mjs';
import { Pool, PoolTimeoutError } from '../lib/pool.mjs';
import { createService } from '../lib/service.mjs';

const port = Number(process.env.PORT) || 4002;
const POOL_UTILIZATION_THRESHOLD = 95;
let pool;

const service = createService({
  name: 'payment-service',
  port,
  intervalMs: Number(process.env.METRIC_INTERVAL_MS) || 5000,
  defaults: {
    'payment.db.pool_max': 20,
    'payment.db.acquire_timeout_ms': 5000,
  },
  routes: {
    'POST /pay': async ({ body, traceId, ctx }) => {
      const { telemetry, config } = ctx;
      let release;
      try {
        release = await pool.acquire(config.get('payment.db.acquire_timeout_ms'));
      } catch (err) {
        if (!(err instanceof PoolTimeoutError)) throw err;
        const { poolMax, active, waiting } = err.details;
        telemetry.log(
          'ERROR',
          'payment.db.pool',
          `Timeout acquiring connection from pool after ${config.get('payment.db.acquire_timeout_ms')}ms (pool_max=${poolMax}, active=${active}, waiting=${waiting})`,
          { traceId, poolMax, active, waiting },
        );
        return { status: 503, body: { error: 'DB_POOL_TIMEOUT' } };
      }
      try {
        await sleep(randomBetween(150, 350)); // simulated query time
        const paymentId = `pay-${randomBytes(3).toString('hex')}`;
        telemetry.log('INFO', 'payment.api', `payment authorized ${paymentId}`, {
          traceId,
          orderId: body.orderId ?? null,
          amount: body.amount ?? null,
        });
        return { status: 200, body: { paymentId } };
      } finally {
        release();
      }
    },
  },
  onSample: ({ telemetry, config }) => {
    telemetry.metric('db_pool_utilization', 'percent', pool.utilization(), {
      threshold: POOL_UTILIZATION_THRESHOLD,
      poolMax: config.get('payment.db.pool_max'),
      active: pool.active,
      waiting: pool.waiting,
    });
  },
});

pool = new Pool(() => service.config.get('payment.db.pool_max'));
service.config.onChange((key) => {
  if (key === 'payment.db.pool_max') pool.drain(); // raising the limit frees waiting callers
});
service.listen();
