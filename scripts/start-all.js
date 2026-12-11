// Starts the three microservices (and optionally the backend server with `--with-backend`).
// Usage (from repo root): node scripts/start-all.js [--with-backend] [--with-traffic]
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');
const args = new Set(process.argv.slice(2));

const processes = [
  { name: 'inventory-service', script: join(repoRoot, 'microservices', 'inventory-service', 'src', 'server.js'), cmdArgs: [] },
  { name: 'payment-service', script: join(repoRoot, 'microservices', 'payment-service', 'src', 'server.js'), cmdArgs: [] },
  { name: 'order-service', script: join(repoRoot, 'microservices', 'order-service', 'src', 'server.js'), cmdArgs: [] },
];

if (args.has('--with-backend')) {
  processes.push({
    name: 'backend',
    script: join(repoRoot, 'backend', 'src', 'server.js'),
    cmdArgs: ['--ingest', '--engine=heuristic'],
  });
}

if (args.has('--with-traffic')) {
  processes.push({
    name: 'traffic',
    script: join(repoRoot, 'scripts', 'generate-traffic.js'),
    cmdArgs: [],
  });
}

const children = processes.map(({ name, script, cmdArgs }) => {
  const child = spawn(process.execPath, [script, ...cmdArgs], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[start-all] ${name} exited with code ${code}`);
    }
  });
  return child;
});

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
