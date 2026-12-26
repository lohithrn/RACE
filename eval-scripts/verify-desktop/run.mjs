import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.env.EVAL_RESULTS_DIR || '/home/dev/eval-results/verify-desktop';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: process.env.HEADLESS === '1',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('http://127.0.0.1:9120/login', { waitUntil: 'networkidle' });
const title = await page.title();

const screenshotPath = path.join(outDir, 'hermes-login.png');
await page.screenshot({ path: screenshotPath, fullPage: true });
await browser.close();

const result = {
  ok: title.toLowerCase().includes('hermes'),
  title,
  screenshot: screenshotPath,
  timestamp: new Date().toISOString()
};
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
if (!result.ok) process.exit(1);
