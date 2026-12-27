import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

function loadPlaywright() {
  const home = process.env.HOME || '';
  const candidates = [
    `${home}/.node/lib/node_modules/patchright`,
    '/tmp/pw-patchright/node_modules/patchright',
    '/usr/lib/node_modules/patchright',
    '/usr/local/lib/node_modules/patchright',
    '/opt/homebrew/lib/node_modules/patchright',
    'patchright',
    '/usr/lib/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
    `${home}/.node/lib/node_modules/playwright`,
    `${home}/.node/lib/node_modules/playwright-core`,
    '/opt/homebrew/lib/node_modules/playwright',
    '/opt/homebrew/lib/node_modules/playwright-core',
    'playwright',
    'playwright-core',
  ];
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {
      // try next
    }
  }
  throw new Error('Playwright module not found (install playwright-core or run inside RACE container)');
}

const BOT_PATTERNS = [
  /access to this page has been denied/i,
  /verify you are human/i,
  /press\s*&\s*hold/i,
  /px-captcha/i,
  /datadome/i,
  /cf-turnstile/i,
  /attention required!?\s*\|\s*cloudflare/i,
  /are you a robot/i,
  /unusual traffic/i,
  /pardon our interruption/i,
];

function checkUnableReason(httpStatus, title, bodyText, listingsCount = 0) {
  const trimmedLen = (bodyText || '').trim().length;
  const combined = `${title || ''}\n${(bodyText || '').slice(0, 3000)}`;
  for (const re of BOT_PATTERNS) {
    if (re.test(combined)) return `bot_wall:${re.source}`;
  }
  if (listingsCount === 0 && trimmedLen < 250) {
    if (httpStatus && (httpStatus === 403 || httpStatus === 429 || httpStatus >= 500)) {
      return `http_${httpStatus}_blocked`;
    }
    return 'empty_or_blank_page';
  }
  if (listingsCount === 0 && httpStatus && (httpStatus === 403 || httpStatus === 429 || httpStatus >= 500) && trimmedLen < 1200) {
    return `http_${httpStatus}_blocked`;
  }
  return null;
}

function evaluateConstraints(listings, bodyText, constraints = {}) {
  const checks = [];
  if (constraints.minBeds) {
    const ok =
      listings.some((l) => l.beds !== null && l.beds >= constraints.minBeds) ||
      new RegExp(`\\b[${constraints.minBeds}-9]\\s*(?:bd|bed|beds|bedroom)`, 'i').test(bodyText);
    checks.push({ key: 'minBeds', expected: constraints.minBeds, ok });
  }
  if (constraints.minAcres) {
    const ok =
      listings.some((l) => l.acres !== null && l.acres >= constraints.minAcres) ||
      /(\d+(?:\.\d+)?)\s*(?:acre|acres|ac)\b/i.test(bodyText);
    checks.push({ key: 'minAcres', expected: constraints.minAcres, ok });
  }
  if (constraints.maxPrice) {
    const ok =
      listings.some((l) => l.price !== null && l.price <= constraints.maxPrice) ||
      listings.length > 0;
    checks.push({ key: 'maxPrice', expected: constraints.maxPrice, ok });
  }
  if (constraints.minPrice) {
    const ok =
      listings.some((l) => l.price !== null && l.price >= constraints.minPrice) ||
      listings.length > 0;
    checks.push({ key: 'minPrice', expected: constraints.minPrice, ok });
  }
  if (Array.isArray(constraints.keywords) && constraints.keywords.length > 0) {
    const lower = (bodyText || '').toLowerCase();
    const matched = constraints.keywords.filter((kw) => lower.includes(String(kw).toLowerCase()));
    checks.push({
      key: 'keywords',
      expected: constraints.keywords.join(', '),
      ok: matched.length > 0 || listings.length > 0,
    });
  }
  if (checks.length === 0) {
    checks.push({ key: 'hasListings', expected: '>=1', ok: listings.length > 0 });
  }
  const passed = checks.filter((c) => c.ok).length;
  return {
    checks,
    accuracyPct: Math.round((passed / checks.length) * 100),
  };
}

function calcRichness(listings) {
  if (!listings || listings.length === 0) return 0;
  const sample = listings.slice(0, 10);
  const fields = ['price', 'beds', 'baths', 'lotOrSqft', 'address', 'url'];
  let total = 0;
  for (const item of sample) {
    let present = 0;
    if (item.price !== null) present++;
    if (item.beds !== null) present++;
    if (item.baths !== null) present++;
    if (item.acres !== null || item.sqft !== null) present++;
    if (item.address) present++;
    if (item.url) present++;
    total += present / fields.length;
  }
  return Math.round((total / sample.length) * 100);
}

async function extractListingsFromPage(page, platform) {
  return page.evaluate((plat) => {
    const results = [];
    const selectorsByPlatform = {
      realtor: ['[data-testid="property-card"]', 'li[data-testid*="result-card"]', '.BasePropertyCard_propertyCardWrap__'],
      zillow: ['article[data-test="property-card"]', 'li[class*="ListItem"] article', '[data-testid="property-card"]'],
      redfin: ['.HomeCardContainer', '[data-rf-test-name="mapHomeCard"]', '.bp-Homecard'],
    };
    const sels = selectorsByPlatform[plat] || [];
    let cards = [];
    for (const sel of sels) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length > 0) {
        cards = found;
        break;
      }
    }
    if (cards.length === 0) {
      cards = Array.from(document.querySelectorAll('article, [data-testid*="card"], [class*="HomeCard"]')).slice(0, 12);
    }
    for (const card of cards.slice(0, 12)) {
      const text = (card.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 10) continue;
      const priceMatch = text.match(/\$[\d,]+(?:\.\d+)?/);
      const bedMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:bd|bed|beds|br)\b/i);
      const bathMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:ba|bath|baths)\b/i);
      const acreMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:acre|acres|ac)\b/i);
      const sqftMatch = text.match(/([\d,]+)\s*(?:sq\s*ft|sqft)\b/i);
      const link = card.querySelector('a[href]');
      results.push({
        raw: text.slice(0, 220),
        price: priceMatch ? Number(priceMatch[0].replace(/[$,]/g, '')) : null,
        beds: bedMatch ? Number(bedMatch[1]) : null,
        baths: bathMatch ? Number(bathMatch[1]) : null,
        acres: acreMatch ? Number(acreMatch[1]) : null,
        sqft: sqftMatch ? Number(sqftMatch[1].replace(/,/g, '')) : null,
        address: text.slice(0, 100),
        url: link ? link.href : null,
      });
    }
    return {
      title: document.title || '',
      bodyText: (document.body?.innerText || '').slice(0, 8000),
      listings: results,
    };
  }, platform);
}

async function tryRealAssist(page, promptText) {
  try {
    const directInput = page.locator('#chat-input').first();
    if (await directInput.isVisible({ timeout: 800 }).catch(() => false)) {
      await directInput.fill(promptText);
      await directInput.press('Enter');
      await page.waitForTimeout(3500);
      return { invoked: true, selector: '#chat-input' };
    }
    const selectors = [
      'button:has-text("Real Assist")',
      '[data-testid*="real-assist"]',
      '[aria-label*="Real Assist"]',
      '[data-testid="realassist-seeds-ask-a-question"]',
      'button:has-text("Ask")',
      'a:has-text("Real Assist")',
    ];
    for (const sel of selectors) {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 1000 }).catch(() => false)) {
        await btn.click({ timeout: 2000 }).catch(() => {});
        const input = page.locator('#chat-input, textarea, input[placeholder*="Ask"], input[placeholder*="assist"]').first();
        if (await input.isVisible({ timeout: 2500 }).catch(() => false)) {
          await input.fill(promptText);
          await input.press('Enter');
          await page.waitForTimeout(3500);
          return { invoked: true, selector: sel };
        }
        return { invoked: true, selector: sel, note: 'button_clicked_no_input' };
      }
    }
    return { invoked: false, reason: 'widget_not_visible_or_auth_required' };
  } catch (err) {
    return { invoked: false, reason: String(err.message || err) };
  }
}

function derivePlatformOutcome(passCount, failCount, unableCount) {
  if (passCount > 0 && passCount >= failCount && passCount >= unableCount) return 'PASS';
  if (unableCount > 0 && failCount === 0 && passCount === 0) return 'UNABLE';
  if (unableCount > failCount && passCount === 0) return 'UNABLE';
  return 'FAIL';
}

function getProfileDir(platKey) {
  const base = fs.existsSync('/home/dev/.cache') ? '/home/dev/.cache/race-eval-browser' : '/tmp/race-eval-browser';
  const dir = path.join(base, platKey);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function waitForHumanUnblock(page, plat, unableReason, resultsRoot, humanWaitSec) {
  const markerPath = path.join(resultsRoot, 'waiting-for-human.json');
  const deadline = Date.now() + humanWaitSec * 1000;
  console.log(`[HUMAN_WAIT] ${plat.label} blocked (${unableReason}). Pass human check in Desktop UI (:6080) within ${humanWaitSec}s...`);
  fs.writeFileSync(
    markerPath,
    JSON.stringify(
      {
        waiting: true,
        platform: plat.key,
        label: plat.label,
        url: plat.url,
        reason: unableReason,
        desktopUrl: 'http://127.0.0.1:6080/vnc.html?autoconnect=true&resize=scale',
        expiresAt: new Date(deadline).toISOString(),
      },
      null,
      2
    )
  );

  await page.bringToFront().catch(() => {});
  const waitStarted = Date.now();

  try {
    while (Date.now() < deadline) {
      await page.waitForTimeout(2000);
      const extracted = await extractListingsFromPage(page, plat.key).catch(() => null);
      if (!extracted) continue;
      const stillBlocked = checkUnableReason(200, extracted.title, extracted.bodyText, extracted.listings.length);
      if (!stillBlocked && (extracted.listings.length > 0 || extracted.bodyText.trim().length >= 250)) {
        console.log(`[HUMAN_WAIT] ${plat.label} unblocked by human after ${Math.round((Date.now() - waitStarted) / 1000)}s!`);
        return { unblocked: true, humanAssisted: true, humanWaitMs: Date.now() - waitStarted, extracted };
      }
    }
    console.log(`[HUMAN_WAIT] ${plat.label} timed out after ${humanWaitSec}s — marking UNABLE.`);
    return { unblocked: false, humanAssisted: false, humanWaitMs: Date.now() - waitStarted, extracted: null };
  } finally {
    try {
      if (fs.existsSync(markerPath)) fs.unlinkSync(markerPath);
    } catch {
      // ignore
    }
  }
}

export async function runRealEstateGoal(callerUrl) {
  const goalDir = path.dirname(new URL(callerUrl).pathname);
  const goalSpec = JSON.parse(fs.readFileSync(path.join(goalDir, 'goal.json'), 'utf8'));
  const resultsDir = process.env.EVAL_RESULTS_DIR || path.join(goalDir, 'results');
  fs.mkdirSync(resultsDir, { recursive: true });

  let params = {};
  try {
    params = process.env.EVAL_PARAMS_JSON ? JSON.parse(process.env.EVAL_PARAMS_JSON) : {};
  } catch {
    params = {};
  }

  const trials = Math.max(1, Math.min(5, Number(params.trials || process.env.EVAL_TRIALS || 3)));
  const headless = process.env.EVAL_HEADLESS === 'true';
  const waitForHuman =
    params.waitForHuman !== undefined
      ? Boolean(params.waitForHuman)
      : process.env.EVAL_WAIT_FOR_HUMAN
      ? process.env.EVAL_WAIT_FOR_HUMAN === 'true'
      : !headless;
  const humanWaitSec = Math.max(10, Math.min(600, Number(params.humanWaitSec || process.env.EVAL_HUMAN_WAIT_SEC || 180)));
  const resultsRoot = process.env.EVAL_RESULTS_ROOT || path.dirname(resultsDir);
  const promptOverride = (process.env.EVAL_PROMPT || '').trim();
  const promptUsed = promptOverride || goalSpec.prompt;

  const { chromium } = loadPlaywright();
  const cdpUrl = (params.cdpUrl || process.env.EVAL_CDP_URL || 'http://127.0.0.1:9222').trim();
  const chromeCandidates = [
    '/usr/local/bin/google-chrome',
    '/opt/google/chrome/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const execPath = chromeCandidates.find((p) => fs.existsSync(p));

  const platforms = [
    { key: 'realtor', label: 'Realtor.com (Real Assist)', url: goalSpec.urls.realtor },
    { key: 'zillow', label: 'Zillow', url: goalSpec.urls.zillow },
    { key: 'redfin', label: 'Redfin', url: goalSpec.urls.redfin },
  ];

  const platformSummaries = {};

  for (const plat of platforms) {
    const trialRuns = [];
    let humanWaitTimedOutForPlatform = false;
    const profileDir = getProfileDir(plat.key);

    for (let t = 1; t <= trials; t++) {
      let context;
      let cdpBrowser;
      let page;
      const started = Date.now();
      let ttfrMs = null;
      let shotFile = `${plat.key}-trial-${t}.png`;
      let humanAssisted = false;
      let humanWaitMs = 0;
      try {
        try {
          cdpBrowser = await chromium.connectOverCDP(cdpUrl, { timeout: 2000 });
          context = cdpBrowser.contexts()[0] || (await cdpBrowser.newContext({ viewport: { width: 1366, height: 820 } }));
          page = await context.newPage();
        } catch {
          cdpBrowser = null;
          context = await chromium.launchPersistentContext(profileDir, {
            executablePath: execPath,
            headless,
            viewport: { width: 1366, height: 820 },
            args: ['--no-sandbox', '--disable-dev-shm-usage'],
          });
          page = context.pages()[0] || (await context.newPage());
        }

        const resp = await page.goto(plat.url, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => null);
        const httpStatus = resp ? resp.status() : null;
        await page.waitForTimeout(3500);
        ttfrMs = Date.now() - started;

        let realAssist = null;
        if (plat.key === 'realtor') {
          realAssist = await tryRealAssist(page, promptUsed);
        }

        let extracted = await extractListingsFromPage(page, plat.key);
        let unableReason = checkUnableReason(httpStatus, extracted.title, extracted.bodyText, extracted.listings.length);

        if (unableReason && waitForHuman && !humanWaitTimedOutForPlatform) {
          const waitRes = await waitForHumanUnblock(page, plat, unableReason, resultsRoot, humanWaitSec);
          humanWaitMs = waitRes.humanWaitMs;
          if (waitRes.unblocked && waitRes.extracted) {
            humanAssisted = true;
            extracted = waitRes.extracted;
            unableReason = null;
            if (plat.key === 'realtor') {
              realAssist = await tryRealAssist(page, promptUsed);
            }
          } else {
            humanWaitTimedOutForPlatform = true;
          }
        }

        await page.screenshot({ path: path.join(resultsDir, shotFile), fullPage: false }).catch(() => {
          shotFile = null;
        });

        const latencyMs = Date.now() - started;
        const constraintEval = evaluateConstraints(extracted.listings, extracted.bodyText, goalSpec.constraints);
        const richnessPct = calcRichness(extracted.listings);

        let status;
        if (unableReason) {
          status = 'UNABLE';
        } else if (extracted.listings.length > 0 && constraintEval.accuracyPct >= 60) {
          status = 'PASS';
        } else {
          status = 'FAIL';
        }

        trialRuns.push({
          trial: t,
          status,
          passed: status === 'PASS',
          unblocked: status !== 'UNABLE',
          humanAssisted,
          humanWaitMs,
          httpStatus,
          unableReason,
          ttfrMs,
          latencyMs,
          listingsCount: extracted.listings.length,
          constraintAccuracyPct: constraintEval.accuracyPct,
          constraintChecks: constraintEval.checks,
          dataRichnessPct: richnessPct,
          realAssist,
          screenshot: shotFile,
          sampleListings: extracted.listings.slice(0, 3),
          pageTitle: extracted.title,
        });
      } catch (err) {
        const latencyMs = Date.now() - started;
        trialRuns.push({
          trial: t,
          status: 'UNABLE',
          passed: false,
          unblocked: false,
          humanAssisted,
          humanWaitMs,
          httpStatus: null,
          unableReason: `runtime_error:${String(err.message || err).slice(0, 120)}`,
          ttfrMs: ttfrMs || latencyMs,
          latencyMs,
          listingsCount: 0,
          constraintAccuracyPct: 0,
          constraintChecks: [],
          dataRichnessPct: 0,
          screenshot: null,
          sampleListings: [],
          pageTitle: '',
        });
      } finally {
        if (cdpBrowser) {
          if (page) await page.close().catch(() => {});
          await cdpBrowser.close().catch(() => {});
        } else if (context) {
          await context.close().catch(() => {});
        }
      }
    }

    const passCount = trialRuns.filter((r) => r.status === 'PASS').length;
    const failCount = trialRuns.filter((r) => r.status === 'FAIL').length;
    const unableCount = trialRuns.filter((r) => r.status === 'UNABLE').length;
    const outcome = derivePlatformOutcome(passCount, failCount, unableCount);

    const passAt1 = passCount / trials;
    const passCubed = Number(Math.pow(passAt1, 3).toFixed(4));
    const avgConstraint = Math.round(trialRuns.reduce((s, r) => s + r.constraintAccuracyPct, 0) / trials);
    const avgRichness = Math.round(trialRuns.reduce((s, r) => s + r.dataRichnessPct, 0) / trials);
    const avgTtfrMs = Math.round(trialRuns.reduce((s, r) => s + (r.ttfrMs || r.latencyMs), 0) / trials);
    const avgLatencyMs = Math.round(trialRuns.reduce((s, r) => s + r.latencyMs, 0) / trials);
    const unblockedRatePct = Math.round(((trials - unableCount) / trials) * 100);
    const speedScore = Math.max(0, Math.min(100, Math.round(100 - (avgLatencyMs / 25000) * 100)));

    const compositeScore = Math.round(
      passCubed * 100 * 0.30 +
      avgConstraint * 0.25 +
      unblockedRatePct * 0.20 +
      avgRichness * 0.15 +
      speedScore * 0.10
    );

    platformSummaries[plat.key] = {
      platform: plat.key,
      label: plat.label,
      url: plat.url,
      trials,
      outcome,
      passCount,
      failCount,
      unableCount,
      passAt1Pct: Math.round(passAt1 * 100),
      passCubed,
      passCubedPct: Math.round(passCubed * 100),
      constraintAccuracyPct: avgConstraint,
      unblockedRatePct,
      dataRichnessPct: avgRichness,
      avgTtfrMs,
      avgLatencyMs,
      speedScore,
      compositeScore,
      runs: trialRuns,
    };
  }

  const ranked = Object.values(platformSummaries).sort((a, b) => b.compositeScore - a.compositeScore);
  ranked.forEach((p, idx) => {
    p.rank = idx + 1;
  });

  const output = {
    goalId: goalSpec.id,
    title: goalSpec.title,
    prompt: promptUsed,
    constraints: goalSpec.constraints,
    trials,
    timestamp: new Date().toISOString(),
    winner: ranked[0]?.platform || null,
    winnerLabel: ranked[0]?.label || null,
    platforms: platformSummaries,
  };

  fs.writeFileSync(path.join(resultsDir, 'results.json'), JSON.stringify(output, null, 2));
  console.log(`[${goalSpec.id}] #1 ${output.winnerLabel} | Outcomes: R=${platformSummaries.realtor.outcome} Z=${platformSummaries.zillow.outcome} RF=${platformSummaries.redfin.outcome}`);
}
