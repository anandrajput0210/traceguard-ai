// Steady checkout traffic against order-service. Default 12 req/s: comfortable for payment.db.pool_max=20
// (about 80 req/s capacity) but more than pool_max=2 can serve (about 8 req/s), which is what Fault 1 relies on.
const ORDER_URL = process.env.ORDER_URL || 'http://localhost:4001';
const RPS = Number(process.env.LOAD_RPS) || 12;
const SKUS = ['sku-apple', 'sku-bread', 'sku-milk', 'sku-rice', 'sku-tea'];
const stats = { ok: 0, failed: 0 };

async function fire() {
  try {
    const res = await fetch(`${ORDER_URL}/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sku: SKUS[Math.floor(Math.random() * SKUS.length)], qty: 1 + Math.floor(Math.random() * 3) }),
      signal: AbortSignal.timeout(15000),
    });
    res.ok ? (stats.ok += 1) : (stats.failed += 1);
    await res.arrayBuffer();
  } catch {
    stats.failed += 1;
  }
}

console.log(`loadgen: ${RPS} checkouts/s -> ${ORDER_URL}`);
const interval = 1000 / RPS;
let next = performance.now();
setInterval(() => {
  while (performance.now() >= next) {
    fire();
    next += interval;
  }
}, 20);
setInterval(() => {
  console.log(`loadgen: last 10s ok=${stats.ok} failed=${stats.failed}`);
  stats.ok = 0;
  stats.failed = 0;
}, 10000);
