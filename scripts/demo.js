// One-command demo driver.
//   npm run demo                           inject Fault 1, wait for the incident, run the investigation, print the result
//   npm run demo -- --fault=fault3         pick fault1..fault5 (fault5 has no change event: TraceGuard should abstain)
//   npm run demo -- --approve              also confirm and approve the proposed fix (dry run only: nothing is applied)
//   npm run demo:reset    restore the microservice config (the incident then goes quiet)
// Needs running: the microservices + traffic (`npm run start:all -- --with-traffic`, or docker compose up -d)
// and the backend (`npm run backend:live`: API + ingest + rule-based engine).
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.API_URL || 'http://localhost:4000';
const [command = 'run', ...flags] = process.argv.slice(2);
const flagValue = (name, fallback) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const decoyAfter = Number(flagValue('decoy-after', 20));
const fault = flagValue('fault', 'fault1'); // fault1..fault5 (see: node scripts/inject-fault.js list)
const approve = flags.includes('--approve'); // also confirm + approve the proposed action (APPROVED_DRY_RUN: preview only)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`\n▶ ${m}`);

async function api(path, init) {
  const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(15000), ...init });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${path} -> ${res.status} ${JSON.stringify(body)}`);
  return { body, status: res.status };
}
const inject = (...args) =>
  new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [join(root, 'scripts', 'inject-fault.js'), ...args], { stdio: 'inherit', cwd: root });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`inject-fault ${args.join(' ')} exited ${c}`))));
  });

async function preflight() {
  try {
    await api('/health');
  } catch {
    throw new Error(`API not reachable at ${API}. Start it with: npm run backend:live`);
  }
  try {
    await inject('status');
  } catch {
    throw new Error('Microservices not reachable. Start them with: npm run start:all -- --with-traffic  (or docker compose up -d --build)');
  }
}

/**
 * A fault that starts while an earlier incident is still active would join it (the clusterer treats an incident
 * with evidence in the last 5 minutes as active). Resolved incidents are closed at once, so only unresolved ones wait.
 */
async function waitForQuiet() {
  for (;;) {
    const open = (await api('/api/incidents')).body.filter((i) => i.id !== 'INC-001' && i.status !== 'RESOLVED');
    let last = 0;
    for (const i of open) {
      const detail = (await api(`/api/incidents/${i.id}`)).body;
      for (const e of detail.evidence) last = Math.max(last, Date.parse(e.timestamp));
    }
    const remaining = last ? last + 5 * 60_000 + 15_000 - Date.now() : 0;
    if (remaining <= 0) return;
    process.stdout.write(`\r   an earlier incident is still active; waiting ${Math.ceil(remaining / 1000)}s (run npm run demo:reset and wait, or use a fresh database)   `);
    await sleep(Math.min(remaining, 5000));
  }
}

async function run() {
  await preflight();
  say('Restoring the sandbox to a healthy state');
  await inject('reset');
  await waitForQuiet();
  const before = new Set((await api('/api/incidents')).body.map((i) => i.id));

  say(`Injecting ${fault} (decoy flag change after ${decoyAfter}s)`);
  const injection = inject(fault, `--decoy-after=${decoyAfter}`);
  injection.catch(() => {});

  say('Waiting for the clusterer to open an incident (usually 20-40 s)...');
  let incident;
  for (let i = 0; i < 90 && !incident; i++) {
    await sleep(2000);
    incident = (await api('/api/incidents')).body.find((x) => !before.has(x.id));
  }
  if (!incident) {
    throw new Error(
      'No new incident appeared in 3 minutes. If the previous fault ended less than 5 minutes ago, its incident is still active and absorbed the new errors: wait and retry.',
    );
  }
  console.log(`   ${incident.id}  ${incident.severity}  "${incident.title}"  (detected ${incident.detectedAt})`);

  say('Waiting for the decoy flag change to be ingested (the investigation should reject it)...');
  for (let i = 0; i < Math.ceil((decoyAfter + 40) / 2); i++) {
    const detail = (await api(`/api/incidents/${incident.id}`)).body;
    if (detail.evidence.some((e) => e.type === 'CHANGE' && e.payload?.key === 'enable_promo_banner')) break;
    await sleep(2000);
  }
  await injection.catch(() => {});

  say(`Investigating ${incident.id}`);
  const { body, status } = await api(`/api/incidents/${incident.id}/investigate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  const inv = body.investigation;
  console.log(`   HTTP ${status}  ${inv.id}  provider=${inv.provider}  status=${inv.status}`);
  console.log(`   root cause : ${inv.rootCauseService ?? '(none, abstained)'}`);
  console.log(`   hypothesis : ${inv.hypothesis ?? '(none)'}`);
  console.log(`   uncertainty: ${inv.uncertainty ?? ''}`);
  console.log('   citations  :');
  for (const c of inv.citations) {
    console.log(`     ${c.verified ? '✔ verified' : '✘ rejected'}  ${c.evidenceId.padEnd(13)} ${c.role.padEnd(8)} ${c.failedRules.join('+') || '-'}`);
  }
  for (const a of body.actions) console.log(`   proposed   : ${a.id}  ${a.title}  [${a.dryRunCommand}]  ${a.approvalStatus}`);

  const post = (path, payload) =>
    api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });

  if (approve && body.actions.length > 0) {
    const action = body.actions[0];
    say(`Human review: confirm ${inv.id}, then approve ${action.id}`);
    await post(`/api/investigations/${inv.id}/review`, { decision: 'CONFIRM', reviewedBy: 'demo-operator' });
    const decided = (await post(`/api/actions/${action.id}/decide`, { decision: 'APPROVE', decidedBy: 'demo-operator', auditNote: 'approved from the demo script' })).body;
    console.log(`   ${decided.action.id} ${decided.action.approvalStatus} by ${decided.action.decidedBy}`);
    console.log(`   preview   : ${decided.execution?.status ?? '(none)'}  ${decided.execution?.detail ?? ''}`);
    for (const e of decided.action.auditTrail ?? []) {
      console.log(`   audit     : ${e.timestamp}  ${e.actor}  ${e.previousStatus} -> ${e.newStatus}  (${e.reason})`);
    }

    if (decided.execution?.status === 'APPLIED') {
      // Only an older backend that still executes approved actions reaches this branch.
      say('Watching recovery (incident resolves after 45 s without errors)...');
      const t0 = Date.now();
      let status = 'OPEN';
      while (Date.now() - t0 < 180_000 && status !== 'RESOLVED') {
        await sleep(3000);
        status = (await api('/api/incidents')).body.find((i) => i.id === incident.id)?.status ?? status;
        process.stdout.write(`\r\x1b[K   ${incident.id} is ${status} (${Math.round((Date.now() - t0) / 1000)}s)   `);
      }
      console.log(status === 'RESOLVED' ? `\n   ✔ ${incident.id} RESOLVED.` : '\n   ✘ still not resolved after 3 minutes.');
    } else {
      say('Approved as a DRY RUN: TraceGuard recorded the decision and previewed the rollback. Nothing was applied to the sandbox.');
    }
  } else if (approve) {
    say('Nothing to approve: TraceGuard abstained and proposed no action. That is the correct outcome for this fault.');
  } else {
    say('Done. Add --approve to confirm and approve the dry-run fix, or use the UI / the review and decide endpoints.');
  }
  console.log('   To rerun cleanly: npm run demo:reset (no wait needed after a resolved incident, otherwise wait 5+ minutes).');
}

try {
  if (command === 'reset') {
    await preflight();
    await inject('reset');
    console.log('\nMicroservices restored. The open incident goes quiet; wait 5+ minutes before the next `npm run demo`.');
  } else if (command === 'run') {
    await run();
  } else {
    console.log('usage: node scripts/demo.js run [--decoy-after=20] | reset');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`\n✘ ${err.message}`);
  process.exit(1);
}
