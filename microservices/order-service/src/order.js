import { randomBytes } from 'node:crypto';
import { callJson } from '../../shared/logger.js';

/**
 * Creates the Order Service checkout handler and metric sampler.
 */
export function createOrderHandlers({ paymentUrl, inventoryUrl }) {
  let failed = 0;
  let total = 0;

  return {
    routes: {
      // checkout = reserve stock -> take payment -> (on payment failure) release stock
      'POST /checkout': async ({ body, traceId, ctx }) => {
        const { telemetry, config } = ctx;
        const timeoutMs = config.get('order.http.timeout_ms');
        const orderId = `ord-${randomBytes(3).toString('hex')}`;
        const sku = body.sku ?? 'sku-apple';
        const qty = body.qty ?? 1;
        total += 1;

        const reserve = await callJson(`${inventoryUrl}/reserve`, { sku, qty }, { traceId, timeoutMs });
        if (!reserve.ok) {
          failed += 1;
          telemetry.log(
            'ERROR',
            'order.checkout',
            `checkout failed: inventory-service ${reserve.status || reserve.error}`,
            { traceId, orderId },
          );
          return { status: 502, body: { error: 'INVENTORY_FAILED', orderId } };
        }

        const pay = await callJson(
          `${paymentUrl}/pay`,
          { orderId, amount: body.amount ?? 100 },
          { traceId, timeoutMs },
        );
        if (!pay.ok) {
          failed += 1;
          telemetry.log(
            'ERROR',
            'order.checkout',
            `checkout failed: payment-service ${pay.status ? `returned ${pay.status}` : pay.error}`,
            { traceId, orderId, upstreamStatus: pay.status },
          );
          await callJson(`${inventoryUrl}/release`, { sku, qty }, { traceId, timeoutMs: 2000 });
          return { status: 502, body: { error: 'PAYMENT_FAILED', orderId } };
        }

        telemetry.log('INFO', 'order.checkout', `checkout completed ${orderId}`, { traceId, orderId });
        return { status: 200, body: { orderId, paymentId: pay.body.paymentId } };
      },
    },
    onSample: ({ telemetry }) => {
      telemetry.metric(
        'failed_checkout_rate',
        'percent',
        total ? Math.round((failed / total) * 1000) / 10 : 0,
        { threshold: 5 },
      );
      failed = 0;
      total = 0;
    },
  };
}
