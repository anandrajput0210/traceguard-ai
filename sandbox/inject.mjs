// Fault injector. Usage (from the repo root):
//   node sandbox/inject.mjs fault1 [--decoy-after=150] [--no-decoy]   lower payment.db.pool_max 20 -> 2
//   node sandbox/inject.mjs reset                                      restore pool_max=20, promo banner off
//   node sandbox/inject.mjs status                                     print each service's config
// fault1 mirrors the INC-001 fixture: the real cause (CHANGE) first, then an unrelated feature-flag
// change ~150 s later that TraceGuard must reject as a red herring.
const URLS = {
  order: process.env.ORDER_URL || 'http://localhost:4001',
  payment: process.env.PAYMENT_URL || 'http://localhost:4002',
  inventory: process.env.INVENTORY_URL || 'http://localhost:4003',
};
const [command, ...flags] = process.argv.slice(2);
const flag = (name, fallback) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;

async function setConfig(service, key, value, author, rolloutId) {
  const res = await fetch(`${URLS[service]}/admin/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, value, author, rolloutId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${service} ${key}: ${data.error ?? res.status}`);
  console.log(`${new Date().toISOString()}  ${service}  ${key} -> ${JSON.stringify(value)}  ${data.changed ? `(${data.event.changeType} event recorded)` : '(unchanged)'}`);
}

async function main() {
  if (command === 'fault1') {
    await setConfig('payment', 'payment.db.pool_max', 2, 'deploy-bot', 'rollout-0412');
    if (!flags.includes('--no-decoy')) {
      const after = Number(flag('decoy-after', 150));
      console.log(`decoy flag change in ${after}s (Ctrl+C to skip)`);
      await new Promise((r) => setTimeout(r, after * 1000));
      await setConfig('order', 'enable_promo_banner', true, 'growth-team', 'flag-0099');
    }
  } else if (command === 'reset') {
    await setConfig('payment', 'payment.db.pool_max', 20, 'restore', 'rollback-0412');
    await setConfig('order', 'enable_promo_banner', false, 'restore', 'flag-0099-off');
  } else if (command === 'status') {
    for (const name of Object.keys(URLS)) {
      const res = await fetch(`${URLS[name]}/admin/config`);
      console.log(name.padEnd(10), JSON.stringify(await res.json()));
    }
  } else {
    console.log('usage: node sandbox/inject.mjs fault1 [--decoy-after=150] [--no-decoy] | reset | status');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
