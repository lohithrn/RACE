import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Add eval folder names here in execution order.
// Each folder can contain a `run.mjs`, `run.js`, `run.py`, or `run.sh`.
export const SCRIPTS = [
  'verify-desktop',
];

const SCRIPTS_ROOT = path.dirname(new URL(import.meta.url).pathname);
const RESULTS_ROOT = process.env.EVAL_RESULTS_ROOT || '/home/dev/eval-results';

const filterArg = process.argv[2]?.trim();
let toRun = SCRIPTS;
if (filterArg && filterArg !== '*') {
  const requested = filterArg.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = requested.filter((s) => !SCRIPTS.includes(s));
  if (unknown.length > 0) {
    console.error(`Unknown eval(s): ${unknown.join(', ')}. Available: ${SCRIPTS.join(', ')}`);
    process.exit(1);
  }
  toRun = requested;
}

const ENTRYPOINTS = [
  { file: 'run.mjs', cmd: 'node' },
  { file: 'run.js', cmd: 'node' },
  { file: 'run.py', cmd: 'python3' },
  { file: 'run.sh', cmd: 'bash' },
];

fs.mkdirSync(RESULTS_ROOT, { recursive: true });
const summary = [];
let allOk = true;

for (const name of toRun) {
  const dir = path.join(SCRIPTS_ROOT, name);
  const outDir = path.join(RESULTS_ROOT, name);
  fs.mkdirSync(outDir, { recursive: true });

  const entry = ENTRYPOINTS.find((e) => fs.existsSync(path.join(dir, e.file)));
  if (!entry) {
    console.error(`[${name}] No run.mjs / run.js / run.py / run.sh found in ${dir}`);
    summary.push({ name, ok: false, error: 'missing entrypoint' });
    allOk = false;
    continue;
  }

  console.log(`\n=== Running eval: ${name} (${entry.file}) ===`);
  const started = Date.now();
  const proc = spawnSync(entry.cmd, [path.join(dir, entry.file)], {
    cwd: dir,
    stdio: 'inherit',
    env: {
      ...process.env,
      EVAL_NAME: name,
      EVAL_DIR: dir,
      EVAL_RESULTS_DIR: outDir,
    },
  });

  const ok = proc.status === 0;
  if (!ok) allOk = false;
  summary.push({
    name,
    runner: entry.file,
    ok,
    exitCode: proc.status ?? 1,
    durationMs: Date.now() - started,
    resultsDir: outDir,
  });
}

const reportPath = path.join(RESULTS_ROOT, 'summary.json');
fs.writeFileSync(reportPath, JSON.stringify({ ok: allOk, timestamp: new Date().toISOString(), results: summary }, null, 2));
console.log(`\nSummary written to ${reportPath}`);
if (!allOk) process.exit(1);
