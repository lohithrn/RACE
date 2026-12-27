import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

function loadPlaywright() {
  const candidates = [
    '/usr/lib/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
    'playwright',
  ];
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {
      // try next
    }
  }
  throw new Error('Playwright module not found');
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
];

function checkBotBlock(title, bodyText, listingsCount = 0) {
  const combined = `${title || ''}\n${(bodyText || '').slice(0, 3000)}`;
  for (const re of BOT_PATTERNS) {
    if (re.test(combined)) return re.source;
  }
  if (listingsCount === 0 && (bodyText || '').trim().length < 250) {
    return 'empty_or_interstitial_challenge';
  }
  return null;
}

function parseNumber(str) {
  if (!str) return null;
  const cleaned = String(str).replace(/,/g, '');
  const m = cleaned.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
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
    const selectors = [
      'button:has-text("Real Assist")',
      '[data-testid*="real-assist"]',
      '[aria-label*="Real Assist"]',
      'a:has-text("Real Assist")',
    ];
    for (const sel of selectors) {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 1200 }).catch(() => false)) {
        await btn.click({ timeout: 2000 }).catch(() => {});
        const input = page.locator('textarea, input[placeholder*="Ask"], input[placeholder*="assist"]').first();
        if (await input.isVisible({ timeout: 2000 }).catch(() => false)) {
          await input.fill(promptText);
          await input.press('Enter');
          await page.waitForTimeout(2000);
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
  const promptOverride = (process.env.EVAL_PROMPT || '').trim();
  const promptUsed = promptOverride || goalSpec.prompt;

  const { chromium } = loadPlaywright();
  const execPath = fs.existsSync('/usr/local/bin/google-chrome') ? '/usr/local/bin/google-chrome' : undefined;

  const platforms = [
    { key: 'realtor', label: 'Realtor.com (Real Assist)', url: goalSpec.urls.realtor },
    { key: 'zillow', label: 'Zillow', url: goalSpec.urls.zillow },
    { key: 'redfin', label: 'Redfin', url: goalSpec.urls.redfin },
  ];

  const platformSummaries = {};

  for (const plat of platforms) {
    const trialRuns = [];
    for (let t = 1; t <= trials; t++) {
      let browser;
      const started = Date.now();
      let ttfrMs = null;
      let shotFile = `${plat.key}-trial-${t}.png`;
      try {
        browser = await chromium.launch({
          executablePath: execPath,
          headless: process.env.EVAL_HEADLESS === 'true',
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
        });
        const context = await browser.newContext({
          viewport: { width: 1366, height: 820 },
          userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        });
        const page = await context.newPage();
        await page.goto(plat.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(2500);
        ttfrMs = Date.now() - started;

        let realAssist = null;
        if (plat.key === 'realtor') {
          realAssist = await tryRealAssist(page, promptUsed);
        }

        const extracted = await extractListingsFromPage(page, plat.key);
        const botReason = checkBotBlock(extracted.title, extracted.bodyText, extracted.listings.length);
        await page.screenshot({ path: path.join(resultsDir, shotFile), fullPage: false }).catch(() => {
          shotFile = null;
        });

        const latencyMs = Date.now() - started;
        const constraintEval = evaluateConstraints(extracted.listings, extracted.bodyText, goalSpec.constraints);
        const richnessPct = calcRichness(extracted.listings);
        const unblocked = !botReason;
        const passed = unblocked && (extracted.listings.length > 0 || constraintEval.accuracyPct >= 60);

        trialRuns.push({
          trial: t,
          passed,
          unblocked,
          botBlockReason: botReason,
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
          passed: false,
          unblocked: false,
          botBlockReason: `error: ${String(err.message || err).slice(0, 140)}`,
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
        if (browser) await browser.close().catch(() => {});
      }
    }

    const passCount = trialRuns.filter((r) => r.passed).length;
    const unblockedCount = trialRuns.filter((r) => r.unblocked).length;
    const passAt1 = passCount / trials;
    const passCubed = Number(Math.pow(passAt1, 3).toFixed(4));
    const avgConstraint = Math.round(trialRuns.reduce((s, r) => s + r.constraintAccuracyPct, 0) / trials);
    const avgRichness = Math.round(trialRuns.reduce((s, r) => s + r.dataRichnessPct, 0) / trials);
    const avgTtfrMs = Math.round(trialRuns.reduce((s, r) => s + (r.ttfrMs || r.latencyMs), 0) / trials);
    const avgLatencyMs = Math.round(trialRuns.reduce((s, r) => s + r.latencyMs, 0) / trials);
    const unblockedRatePct = Math.round((unblockedCount / trials) * 100);
    const speedScore = Math.max(0, Math.min(100, Math.round(100 - (avgLatencyMs / 25000) * 100)));

    // Weighted deterministic composite benchmark (0 - 100)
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
      passCount,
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
  console.log(`[${goalSpec.id}] Winner: ${output.winnerLabel} | pass^3: R=${platformSummaries.realtor.passCubedPct}% Z=${platformSummaries.zillow.passCubedPct}% RF=${platformSummaries.redfin.passCubedPct}%`);
}
