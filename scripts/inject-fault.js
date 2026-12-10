// Fault injector CLI. Usage (from repo root):
//   node scripts/inject-fault.js list
//   node scripts/inject-fault.js fault1|fault2|fault3|fault4|fault5 [--decoy-after=150] [--no-decoy]
//   node scripts/inject-fault.js reset
//   node scripts/inject-fault.js status
import { pathToFileURL } from 'node:url';
import { DECOY, RESETS, RESET_AUTHOR, SCENARIOS, applyStep } from '../microservices/shared/scenarios.js';

export const SERVICE_URLS = {
  order: process.env.ORDER_URL || 'http://localhost:4001',
  payment: process.env.PAYMENT_URL || 'http://localhost:4002',
  inventory: process.env.INVENTORY_URL || 'http://localhost:4003',
};

/**
 * Applies one scenario step and prints what happened.
 */
export async function runStep(step) {
  const data = await applyStep(SERVICE_URLS, step);
  const outcome = step.silent ? '(silent: no change event recorded)' : data.changed ? `(${data.event.changeType} event recorded)` : '(unchanged)';
  console.log(`${new Date().toISOString()}  ${step.service}  ${step.key} -> ${JSON.stringify(step.value)}  ${outcome}`);
}

/**
 * Restores every fault-injection key to its healthy default.
 */
export async function resetAllFaults() {
  for (const r of RESETS) await runStep({ ...r, ...RESET_AUTHOR });
}

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  const flag = (name, fallback) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;

  if (command in SCENARIOS) {
    const scenario = SCENARIOS[command];
    console.log(`${command}: ${scenario.title}`);
    for (const step of scenario.steps) await runStep(step);
    if (!flags.includes('--no-decoy')) {
      const after = Number(flag('decoy-after', 150));
      console.log(`decoy flag change in ${after}s (Ctrl+C to skip)`);
      await new Promise((r) => setTimeout(r, after * 1000));
      await runStep(DECOY);
    }
  } else if (command === 'list') {
    for (const [name, s] of Object.entries(SCENARIOS)) {
      console.log(`${name}  ${s.title}\n        expected: ${s.expect.rootCauseService ? `${s.expect.rootCauseService} / ${s.expect.key}` : 'abstain (insufficient evidence)'}`);
    }
  } else if (command === 'reset') {
    await resetAllFaults();
  } else if (command === 'status') {
    for (const name of Object.keys(SERVICE_URLS)) {
      const res = await fetch(`${SERVICE_URLS[name]}/admin/config`);
      console.log(name.padEnd(10), JSON.stringify(await res.json()));
    }
  } else {
    console.log('usage: node scripts/inject-fault.js list | fault1..fault5 [--decoy-after=150] [--no-decoy] | reset | status');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
