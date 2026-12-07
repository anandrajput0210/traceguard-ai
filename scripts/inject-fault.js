// Fault injector CLI. Usage (from repo root):
//   node scripts/inject-fault.js fault1 [--decoy-after=150] [--no-decoy]
//   node scripts/inject-fault.js reset
//   node scripts/inject-fault.js status
import { pathToFileURL } from 'node:url';

export const SERVICE_URLS = {
  order: process.env.ORDER_URL || 'http://localhost:4001',
  payment: process.env.PAYMENT_URL || 'http://localhost:4002',
  inventory: process.env.INVENTORY_URL || 'http://localhost:4003',
};

/**
 * Updates a runtime config key on one microservice via `/admin/config`.
 */
export async function setServiceConfig(service, key, value, author, rolloutId) {
  const res = await fetch(`${SERVICE_URLS[service]}/admin/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, value, author, rolloutId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${service} ${key}: ${data.error ?? res.status}`);
  console.log(
    `${new Date().toISOString()}  ${service}  ${key} -> ${JSON.stringify(value)}  ${
      data.changed ? `(${data.event.changeType} event recorded)` : '(unchanged)'
    }`,
  );
}

/**
 * Restores fault-injection config keys back to healthy defaults.
 */
export async function resetAllFaults() {
  await setServiceConfig('payment', 'payment.db.pool_max', 20, 'restore', 'rollback-0412');
  await setServiceConfig('order', 'enable_promo_banner', false, 'restore', 'flag-0099-off');
}

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  const flag = (name, fallback) =>
    flags.find((f) => f.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;

  if (command === 'fault1') {
    await setServiceConfig('payment', 'payment.db.pool_max', 2, 'deploy-bot', 'rollout-0412');
    if (!flags.includes('--no-decoy')) {
      const after = Number(flag('decoy-after', 150));
      console.log(`decoy flag change in ${after}s (Ctrl+C to skip)`);
      await new Promise((r) => setTimeout(r, after * 1000));
      await setServiceConfig('order', 'enable_promo_banner', true, 'growth-team', 'flag-0099');
    }
  } else if (command === 'reset') {
    await resetAllFaults();
  } else if (command === 'status') {
    for (const name of Object.keys(SERVICE_URLS)) {
      const res = await fetch(`${SERVICE_URLS[name]}/admin/config`);
      console.log(name.padEnd(10), JSON.stringify(await res.json()));
    }
  } else {
    console.log(
      'usage: node scripts/inject-fault.js fault1 [--decoy-after=150] [--no-decoy] | reset | status',
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
