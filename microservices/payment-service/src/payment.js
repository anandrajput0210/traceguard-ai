import { randomBytes } from 'node:crypto';
import { randomBetween, sleep } from '../../shared/logger.js';
import { PoolTimeoutError } from './faults.js';

const POOL_UTILIZATION_THRESHOLD = 95;

/**
 * Creates Payment Service `/pay` route and DB pool saturation metric sampler.
 */
export function createPaymentHandlers(pool) {
  return {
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
          // the connection is held while waiting for the (possibly slow) payment gateway
          await sleep(config.get('payment.gateway.latency_ms') + randomBetween(150, 350));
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
  };
}
