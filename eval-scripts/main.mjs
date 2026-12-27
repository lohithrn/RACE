import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildReport } from './lib/build-report.mjs';
import { closeAllSessions, runRealEstateGoal } from './lib/run-realestate-goal.mjs';

// All 20 Real Estate Goals evaluated when eval_tests="*"
export const SCRIPTS = [
  'goal-01-3bed-5acre',
  'goal-02-starter-under-350k',
  'goal-03-waterfront-lake-cabin',
  'goal-04-duplex-investment-caprate',
  'goal-05-new-construction-hoa-free',
  'goal-06-solar-ev-smart-home',
  'goal-07-top-school-district',
  'goal-08-walkable-urban-condo',
  'goal-09-senior-single-story',
  'goal-10-horse-ranch-10acres',
  'goal-11-fixer-upper-value-add',
  'goal-12-adu-inlaw-suite',
  'goal-13-mountain-view-retreat',
  'goal-14-pool-outdoor-kitchen',
  'goal-15-vacant-land-utilities',
  'goal-16-luxury-estate-over-2m',
  'goal-17-commuter-rail-access',
  'goal-18-low-property-tax-county',
  'goal-19-townhouse-low-maintenance',
  'goal-20-short-term-rental-cabin',
];

const ALL_KNOWN = [...SCRIPTS, 'verify-desktop'];

const SCRIPTS_ROOT = path.dirname(new URL(import.meta.url).pathname);
const RESULTS_ROOT = process.env.EVAL_RESULTS_ROOT || '/home/dev/eval-results';

const filterArg = process.argv[2]?.trim();
let toRun = SCRIPTS;
if (filterArg && filterArg !== '*') {
  const requested = filterArg.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = requested.filter((s) => !ALL_KNOWN.includes(s));
  if (unknown.length > 0) {
    console.error(`Unknown eval(s): ${unknown.join(', ')}. Available: ${ALL_KNOWN.join(', ')}`);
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

try {
  for (const name of toRun) {
    const dir = path.join(SCRIPTS_ROOT, name);
    const outDir = path.join(RESULTS_ROOT, name);
    fs.mkdirSync(outDir, { recursive: true });

    const goalJsonPath = path.join(dir, 'goal.json');
    console.log(`\n=== Running eval: ${name} ===`);
    const started = Date.now();

    if (fs.existsSync(goalJsonPath)) {
      // Run in-process so the same warm browser session is reused across all goals
      process.env.EVAL_NAME = name;
      process.env.EVAL_DIR = dir;
      process.env.EVAL_RESULTS_DIR = outDir;
      try {
        await runRealEstateGoal(dir, { keepAlive: true });
        summary.push({
          name,
          runner: 'in-process(run-realestate-goal)',
          ok: true,
          exitCode: 0,
          durationMs: Date.now() - started,
          resultsDir: outDir,
        });
      } catch (err) {
        allOk = false;
        console.error(`[${name}] error:`, err);
        summary.push({
          name,
          runner: 'in-process(run-realestate-goal)',
          ok: false,
          exitCode: 1,
          durationMs: Date.now() - started,
          resultsDir: outDir,
        });
      }
      continue;
    }

    const entry = ENTRYPOINTS.find((e) => fs.existsSync(path.join(dir, e.file)));
    if (!entry) {
      console.error(`[${name}] No run.mjs / run.js / run.py / run.sh found in ${dir}`);
      summary.push({ name, ok: false, error: 'missing entrypoint' });
      allOk = false;
      continue;
    }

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
} finally {
  await closeAllSessions();
}

const reportPath = path.join(RESULTS_ROOT, 'summary.json');
fs.writeFileSync(reportPath, JSON.stringify({ ok: allOk, timestamp: new Date().toISOString(), results: summary }, null, 2));
const htmlReportPath = buildReport(RESULTS_ROOT);
console.log(`\nSummary written to ${reportPath}`);
if (htmlReportPath) {
  console.log(`HTML benchmark report written to ${htmlReportPath}`);
}
if (!allOk) process.exit(1);
