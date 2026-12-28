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
  throw new Error('Playwright/Patchright module not found');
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
  /log in to continue/i,
  /realassist™?\s*ai\s*is\s*ready\s*when\s*they\s*do/i,
];

function checkUnableReason(httpStatus, title, bodyText, listingsCount = 0, currentUrl = '') {
  if (/accounts\.google\.com|login\.realtor\.com|newscorp\.okta\.com/i.test(currentUrl || '')) {
    return 'auth_wall_login_required';
  }
  const trimmedLen = (bodyText || '').trim().length;
  const combined = `${title || ''}\n${(bodyText || '').slice(0, 6000)}`;
  for (const re of BOT_PATTERNS) {
    if (re.test(combined)) {
      if (/log in|realassist/i.test(re.source)) return 'auth_wall_login_required';
      return `bot_wall:${re.source}`;
    }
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

function parseZillowQueryState(currentUrl) {
  try {
    const u = new URL(currentUrl);
    const raw = u.searchParams.get('searchQueryState');
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function evaluateConstraints(listings, bodyText, constraints = {}, currentUrl = '', platform = '') {
  const checks = [];
  const zState = platform === 'zillow' ? parseZillowQueryState(currentUrl)?.filterState : null;

  if (constraints.minBeds) {
    let ok;
    if (zState?.beds?.min !== undefined) {
      ok = Number(zState.beds.min) >= constraints.minBeds;
    } else {
      ok =
        listings.some((l) => l.beds !== null && l.beds >= constraints.minBeds) ||
        new RegExp(`\\b[${constraints.minBeds}-9]\\s*(?:bd|bed|beds|bedroom)`, 'i').test(bodyText);
    }
    checks.push({ key: 'minBeds', expected: constraints.minBeds, ok });
  }

  if (constraints.minAcres) {
    const reqSqft = constraints.minAcres * 43560;
    let ok;
    if (zState?.lotSize?.min !== undefined) {
      ok = Number(zState.lotSize.min) >= reqSqft;
    } else if (platform === 'zillow' && /at least\s+(\d+(?:\.\d+)?)\s+acres?/i.test(bodyText)) {
      const m = bodyText.match(/at least\s+(\d+(?:\.\d+)?)\s+acres?/i);
      ok = m ? Number(m[1]) >= constraints.minAcres : false;
    } else {
      ok =
        listings.some((l) => l.acres !== null && l.acres >= constraints.minAcres) ||
        new RegExp(`\\b(${constraints.minAcres}|${constraints.minAcres}\\.\\d+|\\d{2,})\\s*(?:acre|acres|or more acres)\\b`, 'i').test(bodyText);
    }
    checks.push({ key: 'minAcres', expected: constraints.minAcres, ok });
  }

  if (constraints.maxPrice) {
    let ok;
    if (zState?.price?.max !== undefined) {
      ok = Number(zState.price.max) <= constraints.maxPrice;
    } else {
      ok = listings.some((l) => l.price !== null && l.price <= constraints.maxPrice);
    }
    checks.push({ key: 'maxPrice', expected: constraints.maxPrice, ok });
  }

  if (constraints.minPrice) {
    let ok;
    if (zState?.price?.min !== undefined) {
      ok = Number(zState.price.min) >= constraints.minPrice;
    } else {
      ok = listings.some((l) => l.price !== null && l.price >= constraints.minPrice);
    }
    checks.push({ key: 'minPrice', expected: constraints.minPrice, ok });
  }

  if (constraints.maxHoa !== undefined) {
    let ok = false;
    if (zState?.hoa) {
      ok = zState.hoa.max !== null && zState.hoa.max !== undefined && Number(zState.hoa.max) <= constraints.maxHoa;
    } else if (platform === 'redfin') {
      const m = (currentUrl || '').match(/hoa=(\d+)/i);
      ok = m ? Number(m[1]) <= constraints.maxHoa : /no hoa|hoa up to/i.test(bodyText || '');
    } else {
      ok =
        !/do not directly track.*hoa|cannot filter directly by.*hoa/i.test(bodyText || '') &&
        /hoa/i.test(bodyText || '');
    }
    checks.push({ key: 'maxHoa', expected: constraints.maxHoa, ok });
  }

  if (constraints.minWalkScore) {
    let ok = false;
    if (platform === 'redfin') {
      const m = (currentUrl || '').match(/walk-score=(\d+)/i);
      ok = m ? Number(m[1]) >= constraints.minWalkScore : new RegExp(`walk\\s*score\\s*${constraints.minWalkScore}\\+`, 'i').test(bodyText || '');
    } else if (platform === 'zillow') {
      ok = false; // Zillow semantic search does not filter by Walk Score
    } else {
      ok =
        !/do not directly track.*walk score|cannot filter directly by.*walk score/i.test(bodyText || '') &&
        new RegExp(`walk\\s*score\\s*(?:of\\s*)?${constraints.minWalkScore}`, 'i').test(bodyText || '');
    }
    checks.push({ key: 'minWalkScore', expected: constraints.minWalkScore, ok });
  }

  if (constraints.maxBeds) {
    let ok = true;
    if (zState?.beds) {
      ok = zState.beds.max !== null && Number(zState.beds.max) <= constraints.maxBeds;
    } else if (platform === 'redfin') {
      const m = (currentUrl || '').match(/max-beds=(\d+)/i);
      if (m) ok = Number(m[1]) <= constraints.maxBeds;
    }
    checks.push({ key: 'maxBeds', expected: constraints.maxBeds, ok });
  }

  if (constraints.singleStory) {
    let ok = false;
    if (zState?.singleStory) ok = Boolean(zState.singleStory.value);
    else if (platform === 'redfin') ok = /max-stories=1|single\s*story/i.test(`${currentUrl} ${bodyText}`);
    else ok = /single[- ]story/i.test(bodyText || '');
    checks.push({ key: 'singleStory', expected: true, ok });
  }

  if (Array.isArray(constraints.keywords) && constraints.keywords.length > 0) {
    const lower = (bodyText || '').toLowerCase();
    const matched = constraints.keywords.filter((kw) => lower.includes(String(kw).toLowerCase()));
    checks.push({
      key: 'keywords',
      expected: constraints.keywords.join(', '),
      ok: matched.length > 0,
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

async function extractAgentOutput(page, platform) {
  return page.evaluate((plat) => {
    const results = [];
    let scope = document.body;

    if (plat === 'realtor') {
      const chatNuke = document.querySelector('[data-testid="chat-nuke-button"]');
      const chatInput = document.querySelector('#chat-input');
      const anchor = chatNuke || chatInput;
      if (anchor) {
        let cur = anchor;
        for (let i = 0; i < 10 && cur.parentElement; i++) {
          cur = cur.parentElement;
          if ((cur.innerText || '').trim().length > 450 && cur.querySelector('#chat-input, [data-testid="chat-nuke-button"]')) {
            if (cur.parentElement && cur.parentElement !== document.body && cur.parentElement.innerText.length < 15000) {
              scope = cur.parentElement;
            } else {
              scope = cur;
            }
          }
        }
        if (scope === document.body) scope = cur;
      }
    }

    const selectorsByPlatform = {
      realtor: [
        '[data-testid^="view-listing-card-"]',
        '[data-testid^="tell-me-more-card-"]',
        '[data-testid="card-link"]',
        '[data-testid*="property-card"]',
        'a[href*="/realestateandhomes-detail/"]',
      ],
      zillow: ['article[data-test="property-card"]', 'li[class*="ListItem"] article', '[data-testid="property-card"]'],
      redfin: ['.HomeCardContainer', '[data-rf-test-name="mapHomeCard"]', '.bp-Homecard'],
    };

    const sels = selectorsByPlatform[plat] || [];
    let cards = [];
    for (const sel of sels) {
      const found = Array.from((scope || document).querySelectorAll(sel));
      if (found.length > 0) {
        cards = found;
        break;
      }
    }
    if (cards.length === 0 && plat === 'realtor' && window.location.pathname.startsWith('/realestateandhomes-search')) {
      for (const sel of sels) {
        const found = Array.from(document.querySelectorAll(sel)).filter((el) => !el.closest('[data-testid="carousel-track"]'));
        if (found.length > 0) {
          cards = found;
          break;
        }
      }
    }

    for (const card of cards.slice(0, 12)) {
      if (card.closest('[data-testid="carousel-track"]')) continue;
      const container = card.closest('article, li, [class*="card" i], div') || card;
      const text = (container.innerText || card.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 10) continue;
      const priceMatch = text.match(/\$[\d,]+(?:\.\d+)?/);
      const bedMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:bd|bds|bed|beds|br)/i);
      const bathMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:ba|bath|baths)/i);
      const acreMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:acre|acres|ac)\b/i);
      const sqftMatch = text.match(/([\d,]+)\s*(?:sq\s*ft|sqft)/i);
      const link = container.querySelector('a[href]') || (card.tagName === 'A' ? card : null);
      results.push({
        raw: text.slice(0, 240),
        price: priceMatch ? Number(priceMatch[0].replace(/[$,]/g, '')) : null,
        beds: bedMatch ? Number(bedMatch[1]) : null,
        baths: bathMatch ? Number(bathMatch[1]) : null,
        acres: acreMatch ? Number(acreMatch[1]) : null,
        sqft: sqftMatch ? Number(sqftMatch[1].replace(/,/g, '')) : null,
        address: text.slice(0, 120),
        url: link ? link.href : null,
      });
    }

    const scopeText = (scope?.innerText || document.body?.innerText || '').slice(0, 10000);
    return {
      title: document.title || '',
      bodyText: scopeText,
      fullBodyLen: (document.body?.innerText || '').trim().length,
      listings: results,
      currentUrl: window.location.href,
    };
  }, platform);
}

async function runRealtorRealAssist(page, promptText, resetFirst = true) {
  // Strictly use RealAssist AI window — open via #fab or seeds button, reset conversation on Step 1
  const chatInput = page.locator('#chat-input').first();
  if (!(await chatInput.isVisible({ timeout: 800 }).catch(() => false))) {
    const openSelectors = [
      '#fab',
      'button[aria-label*="Open RealAssist" i]',
      '[data-testid="realassist-seeds-ask-a-question"]',
      'button:has-text("Ask a question")',
      'button:has-text("Real Assist")',
      '[data-testid*="realassist" i]',
    ];
    for (const sel of openSelectors) {
      const el = page.locator(sel).first();
      if (await el.isVisible({ timeout: 2500 }).catch(() => false)) {
        await el.scrollIntoViewIfNeeded().catch(() => {});
        await el.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(800);
        if (await chatInput.isVisible({ timeout: 1500 }).catch(() => false)) break;
      }
    }
  }

  // Check immediately if RealAssist drawer is locked behind Log in
  const loginGateBtn = page.locator('button:has-text("Log in")').first();
  const hasNuke = await page.locator('[data-testid="chat-nuke-button"]').first().isVisible({ timeout: 800 }).catch(() => false);
  if (hasNuke && !(await chatInput.isVisible({ timeout: 1200 }).catch(() => false))) {
    if (resetFirst) {
      const nuke = page.locator('[data-testid="chat-nuke-button"]').first();
      if (await nuke.isEnabled({ timeout: 500 }).catch(() => false)) {
        await nuke.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(700);
        const confirmDel = page.locator('[data-testid="reset-modal-confirm"]').first();
        if (await confirmDel.isVisible({ timeout: 1000 }).catch(() => false)) {
          await confirmDel.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(900);
        }
      }
    }
    if (!(await chatInput.isVisible({ timeout: 1200 }).catch(() => false)) && (await loginGateBtn.isVisible({ timeout: 500 }).catch(() => false))) {
      return { invoked: false, reason: 'auth_wall_login_required' };
    }
  }

  if (await chatInput.isVisible({ timeout: 800 }).catch(() => false)) {
    if (resetFirst) {
      const nuke = page.locator('[data-testid="chat-nuke-button"]').first();
      if ((await nuke.isVisible({ timeout: 800 }).catch(() => false)) && (await nuke.isEnabled({ timeout: 500 }).catch(() => false))) {
        await nuke.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(800);
        const confirmDel = page.locator('[data-testid="reset-modal-confirm"]').first();
        if (await confirmDel.isVisible({ timeout: 1000 }).catch(() => false)) {
          await confirmDel.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(800);
        }
      }
    }
  }

  // RealAssist widget takes ~3-8s to initialize after click
  const ready = await chatInput.waitFor({ state: 'visible', timeout: 14000 }).then(() => true).catch(() => false);
  if (!ready) {
    if (await loginGateBtn.isVisible({ timeout: 500 }).catch(() => false)) {
      return { invoked: false, reason: 'auth_wall_login_required' };
    }
    return { invoked: false, reason: 'realassist_window_did_not_open' };
  }

  await chatInput.click({ timeout: 2000 }).catch(() => {});
  await chatInput.fill(promptText);
  await page.waitForTimeout(200);
  await chatInput.press('Enter');
  await page.waitForTimeout(500);
  // Fallback submit if input still retains prompt text
  const stillHasText = await chatInput.inputValue().catch(() => '');
  if (stillHasText && stillHasText.trim() === promptText.trim()) {
    const sendBtn = page.locator('[data-testid*="send" i], button[aria-label*="send" i], button[type="submit"]').last();
    if (await sendBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await sendBtn.click({ timeout: 2000 }).catch(() => {});
    }
  }

  // Wait for RealAssist to finish streaming response + Highlights cards
  await page.waitForTimeout(3000);
  const stopBtn = page.locator('button:has-text("Stop"), button[aria-label*="stop" i]').first();
  for (let i = 0; i < 32; i++) {
    const stopping = await stopBtn.isVisible({ timeout: 400 }).catch(() => false);
    if (!stopping) break;
    await page.waitForTimeout(750);
  }
  await page.waitForTimeout(1500);
  // Expand or scroll Highlights into view so grounded screenshot shows cards + full answer
  const expandBtn = page.locator('[data-testid="chat-expand-button"]').first();
  if (await expandBtn.isVisible({ timeout: 600 }).catch(() => false)) {
    const label = (await expandBtn.getAttribute('aria-label').catch(() => '')) || '';
    if (/expand/i.test(label)) {
      await expandBtn.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(600);
    }
  }
  await page.locator('text=Highlights').last().scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(500);
  return { invoked: true, selector: '#chat-input' };
}

async function runZillowAgent(page, promptText) {
  const inp = page.locator('input[placeholder*="address, neighborhood" i]:visible, input[placeholder*="Address" i]:visible, input[type="text"]:visible').first();
  const visible = await inp.isVisible({ timeout: 5000 }).catch(() => false);
  if (!visible) {
    return { invoked: false, reason: 'zillow_search_input_not_visible' };
  }
  await inp.click({ timeout: 2000 }).catch(() => {});
  await inp.fill(promptText);
  await inp.press('Enter');
  await page.waitForTimeout(5500);
  return { invoked: true, selector: 'homepage_semantic_search' };
}

function attachHarCollector(page) {
  const entries = [];
  const startTimes = new WeakMap();
  const onReq = (req) => {
    startTimes.set(req, Date.now());
  };
  const onRes = async (res) => {
    try {
      const req = res.request();
      const startedMs = startTimes.get(req) || Date.now();
      entries.push({
        startedDateTime: new Date(startedMs).toISOString(),
        time: Math.max(0, Date.now() - startedMs),
        request: {
          method: req.method(),
          url: req.url(),
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(req.headers() || {}).map(([name, value]) => ({ name, value })),
          queryString: [],
          headersSize: -1,
          bodySize: -1,
        },
        response: {
          status: res.status(),
          statusText: res.statusText() || '',
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(res.headers() || {}).map(([name, value]) => ({ name, value })),
          content: { size: -1, mimeType: res.headers()['content-type'] || '' },
          redirectURL: '',
          headersSize: -1,
          bodySize: -1,
        },
        cache: {},
        timings: { send: 0, wait: Math.max(0, Date.now() - startedMs), receive: 0 },
      });
    } catch {
      // ignore closed target
    }
  };
  page.on('request', onReq);
  page.on('response', onRes);
  return {
    saveAndDetach(harPath) {
      page.off('request', onReq);
      page.off('response', onRes);
      const har = {
        log: {
          version: '1.2',
          creator: { name: 'RACE Real Estate Eval', version: '1.0' },
          entries,
        },
      };
      fs.writeFileSync(harPath, JSON.stringify(har, null, 2), 'utf8');
      return entries.length;
    },
  };
}

async function waitForGroundedRender(page, platKey) {
  const deadline = Date.now() + 22000;
  while (Date.now() < deadline) {
    const ready = await page
      .evaluate((plat) => {
        const txt = (document.body?.innerText || '').trim();
        if (txt.length < 250) return false;
        if (plat === 'realtor' && /(working on it|searching for|thinking\.\.\.)/i.test(txt.slice(-600))) return false;
        if (plat === 'redfin' && /checking out/i.test(txt.slice(-250))) return false;
        return true;
      }, platKey)
      .catch(() => false);
    if (ready) break;
    await page.waitForTimeout(900);
  }
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
}

async function runRedfinAgent(page, promptText) {
  // Dismiss cookie consent if blocking hero search
  await page.locator('#onetrust-accept-btn-handler').first().click({ timeout: 1500 }).catch(() => {});
  // Step 1: Enter city/location name first if not already on a city results page with Ask
  const askBtn = page.locator('[data-testid="companion-entry-toggle"], button:has-text("Ask")').first();
  if (!(await askBtn.isVisible({ timeout: 2000 }).catch(() => false))) {
    const locMatch = promptText.match(/\b(?:in|near)\s+([A-Z][a-zA-Z\s]+,\s*[A-Z]{2})\b/);
    const cityTerm = locMatch ? locMatch[1] : promptText;
    const inp = page.locator('input[placeholder*="Address, School" i]:visible, input#search-box-input:visible').last();
    if (await inp.isVisible({ timeout: 5000 }).catch(() => false)) {
      await inp.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
      await page.keyboard.type(cityTerm, { delay: 30 }).catch(() => {});
      await page.waitForTimeout(1000);
      await page.keyboard.press('ArrowDown').catch(() => {});
      await page.waitForTimeout(200);
      await page.keyboard.press('Enter').catch(() => {});
      await page.waitForURL((u) => u.pathname && u.pathname !== '/', { timeout: 7000 }).catch(() => {});
      await page.waitForTimeout(2500);
    }
  }
  // Step 2: Open Ask Redfin drawer & type into textarea[data-testid="companion-input"] (never outer DIV)
  if (await askBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
    const compTextarea = page.locator('textarea[data-testid="companion-input"]').first();
    if (!(await compTextarea.isVisible({ timeout: 800 }).catch(() => false))) {
      await askBtn.click({ timeout: 3000 }).catch(() => {});
    }
    if (await compTextarea.isVisible({ timeout: 5000 }).catch(() => false)) {
      await compTextarea.click({ timeout: 2000 }).catch(() => {});
      await compTextarea.fill(promptText);
      const sendBtn = page.locator('[data-testid="companion-send-button"]').first();
      await sendBtn.click({ timeout: 3000 }).catch(() => compTextarea.press('Enter'));
      await page.waitForTimeout(7000);
      return { invoked: true, selector: 'textarea[data-testid="companion-input"]' };
    }
  }
  return { invoked: false, reason: 'redfin_ask_ai_not_available_or_navigated' };
}

function derivePlatformOutcome(passCount, failCount, unableCount) {
  if (passCount > 0 && passCount >= failCount && passCount >= unableCount) return 'PASS';
  if (unableCount > 0 && failCount === 0 && passCount === 0) return 'UNABLE';
  if (unableCount > failCount && passCount === 0) return 'UNABLE';
  return 'FAIL';
}

const PROFILE_SEQ = new Map();
function getProfileDir(platKey) {
  const base = fs.existsSync('/home/dev/.cache') ? '/home/dev/.cache/race-eval-browser' : '/tmp/race-eval-browser';
  const seq = PROFILE_SEQ.get(platKey) || 0;
  const dir = path.join(base, `${platKey}-${seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Persistent session pool: 1 live browser/page per platform reused across goals & trials!
const SESSION_POOL = new Map();

async function acquireSession(chromium, platKey, cdpUrl, execPath, headless) {
  const existing = SESSION_POOL.get(platKey);
  if (existing && existing.page && !existing.page.isClosed()) {
    return existing;
  }

  const profileDir = getProfileDir(platKey);
  let cdpBrowser = null;
  let context;
  let page;

  try {
    cdpBrowser = await chromium.connectOverCDP(cdpUrl, { timeout: 2000 });
    context = cdpBrowser.contexts()[0] || (await cdpBrowser.newContext({ viewport: { width: 1366, height: 820 }, permissions: [] }));
    page = await context.newPage();
  } catch {
    cdpBrowser = null;
    context = await chromium.launchPersistentContext(profileDir, {
      executablePath: execPath,
      headless,
      permissions: [],
      viewport: { width: 1366, height: 820 },
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    page = context.pages()[0] || (await context.newPage());
  }

  const session = { cdpBrowser, context, page, profileDir };
  SESSION_POOL.set(platKey, session);
  return session;
}

async function resetSession(platKey, clearProfile = true) {
  const s = SESSION_POOL.get(platKey);
  SESSION_POOL.delete(platKey);
  const oldDir = s?.profileDir;
  if (s) {
    try {
      if (s.page && !s.page.isClosed()) {
        await s.page
          .evaluate(async () => {
            try { localStorage.clear(); } catch {}
            try { sessionStorage.clear(); } catch {}
            try {
              if (window.caches) {
                for (const k of await caches.keys()) await caches.delete(k);
              }
            } catch {}
            try {
              if (window.indexedDB && indexedDB.databases) {
                for (const db of await indexedDB.databases()) {
                  if (db.name) indexedDB.deleteDatabase(db.name);
                }
              }
            } catch {}
          })
          .catch(() => {});
      }
      if (s.context) {
        await s.context.clearCookies().catch(() => {});
        await s.context.clearPermissions().catch(() => {});
      }
      if (s.cdpBrowser) {
        if (s.page && !s.page.isClosed()) await s.page.close().catch(() => {});
        await s.cdpBrowser.close().catch(() => {});
      } else if (s.context) {
        await s.context.close().catch(() => {});
      }
    } catch {
      // ignore
    }
  }
  if (clearProfile) {
    PROFILE_SEQ.set(platKey, (PROFILE_SEQ.get(platKey) || 0) + 1);
    if (oldDir) {
      setTimeout(() => {
        try { fs.rmSync(oldDir, { recursive: true, force: true }); } catch {}
      }, 1500);
    }
  }
}

export async function closeAllSessions() {
  for (const key of Array.from(SESSION_POOL.keys())) {
    await resetSession(key);
  }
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
      const extracted = await extractAgentOutput(page, plat.key).catch(() => null);
      if (!extracted) continue;
      const stillBlocked = checkUnableReason(200, extracted.title, extracted.bodyText, extracted.listings.length, extracted.currentUrl);
      const readySel =
        plat.key === 'realtor'
          ? '[data-testid="realassist-seeds-ask-a-question"], #chat-input, [data-testid="freeTypeInput"]'
          : plat.key === 'zillow'
          ? 'input[placeholder*="Address" i], article[data-test="property-card"], [data-testid="home-rec-card-anchor-0"]'
          : 'input[placeholder*="Address, School" i], [data-testid="companion-entry-toggle"], textarea[data-testid="companion-input"]';
      const hasRealUi = await page.locator(readySel).first().isVisible({ timeout: 500 }).catch(() => false);
      if (!stillBlocked && hasRealUi) {
        console.log(`[HUMAN_WAIT] ${plat.label} unblocked by human after ${Math.round((Date.now() - waitStarted) / 1000)}s!`);
        return { unblocked: true, humanAssisted: true, humanWaitMs: Date.now() - waitStarted };
      }
    }
    console.log(`[HUMAN_WAIT] ${plat.label} timed out after ${humanWaitSec}s — marking UNABLE.`);
    return { unblocked: false, humanAssisted: false, humanWaitMs: Date.now() - waitStarted };
  } finally {
    try {
      if (fs.existsSync(markerPath)) fs.unlinkSync(markerPath);
    } catch {
      // ignore
    }
  }
}

export async function runRealEstateGoal(callerUrl, { keepAlive = false } = {}) {
  const goalDir = callerUrl.startsWith('file://') ? path.dirname(new URL(callerUrl).pathname) : callerUrl;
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

  const allPlatforms = [
    { key: 'realtor', label: 'Realtor.com (Real Assist)', url: 'https://www.realtor.com/' },
    { key: 'zillow', label: 'Zillow', url: 'https://www.zillow.com/' },
    { key: 'redfin', label: 'Redfin', url: 'https://www.redfin.com/' },
  ];
  const platFilter = (process.env.EVAL_PLATFORMS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const platforms = platFilter.length > 0 ? allPlatforms.filter((p) => platFilter.includes(p.key)) : allPlatforms;

  const platformSummaries = {};

  for (const plat of platforms) {
    const trialRuns = [];
    let humanWaitTimedOutForPlatform = false;

    for (let t = 1; t <= trials; t++) {
      let recordedRun = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const started = Date.now();
        let ttfrMs = null;
        let shotFile = `${plat.key}-trial-${t}.png`;
        let harFile = `${plat.key}-trial-${t}.har`;
        let humanAssisted = false;
        let humanWaitMs = 0;
        let harCollector = null;

        try {
          const session = await acquireSession(chromium, plat.key, cdpUrl, execPath, headless);
          const page = session.page;
          harCollector = attachHarCollector(page);

          // Reuse the open session: keep Realtor & Redfin open on-site so Ask/RealAssist drawers stay alive across goals
          const alreadyOnHome =
            (plat.key === 'realtor' && page.url().startsWith('https://www.realtor.com/')) ||
            (plat.key === 'redfin' && page.url().startsWith('https://www.redfin.com/'));
          let httpStatus = 200;
          if (!alreadyOnHome) {
            const resp = await page.goto(plat.url, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => null);
            httpStatus = resp ? resp.status() : null;
            await page.waitForTimeout(2500);
          }

          let initial = await extractAgentOutput(page, plat.key);
          let unableReason = checkUnableReason(httpStatus, initial.title, initial.bodyText, initial.fullBodyLen > 400 ? 1 : 0, initial.currentUrl);

          // On first attempt, if blocked/auth-locked, clear cookies/profile and retry cleanly before waiting for human
          if (unableReason && attempt === 1) {
            console.log(`[RETRY] ${plat.label} hit ${unableReason} — clearing session cookies & retrying once...`);
            try { harCollector.saveAndDetach(path.join(resultsDir, harFile)); } catch {}
            await resetSession(plat.key, true);
            continue;
          }

          if (unableReason && waitForHuman && !humanWaitTimedOutForPlatform) {
            const waitRes = await waitForHumanUnblock(page, plat, unableReason, resultsRoot, humanWaitSec);
            humanWaitMs = waitRes.humanWaitMs;
            if (waitRes.unblocked) {
              humanAssisted = true;
              unableReason = null;
              httpStatus = 200;
            } else {
              humanWaitTimedOutForPlatform = true;
            }
          }

          const steps =
            !promptOverride && Array.isArray(goalSpec.steps) && goalSpec.steps.length > 0
              ? goalSpec.steps.slice(0, 3)
              : [promptUsed];
          const stepsLog = [];
          let agentRun = null;

          if (!unableReason) {
            for (let sIdx = 0; sIdx < steps.length; sIdx++) {
              const stepPrompt = steps[sIdx];
              const stepStarted = Date.now();
              if (plat.key === 'realtor') {
                agentRun = await runRealtorRealAssist(page, stepPrompt, sIdx === 0);
              } else if (plat.key === 'zillow') {
                agentRun = await runZillowAgent(page, stepPrompt);
              } else if (plat.key === 'redfin') {
                agentRun = await runRedfinAgent(page, stepPrompt);
              }
              if (ttfrMs === null) ttfrMs = Date.now() - started;
              await waitForGroundedRender(page, plat.key);
              const snap = await extractAgentOutput(page, plat.key).catch(() => null);
              stepsLog.push({
                step: sIdx + 1,
                prompt: stepPrompt,
                durationMs: Date.now() - stepStarted,
                invoked: Boolean(agentRun?.invoked),
                listingsCount: snap?.listings?.length ?? 0,
                landedUrl: snap?.currentUrl || '',
              });
              if (agentRun && !agentRun.invoked && agentRun.reason === 'auth_wall_login_required') {
                unableReason = 'auth_wall_login_required';
                break;
              }
              const midBlocked = checkUnableReason(httpStatus, snap?.title, snap?.bodyText, snap?.listings?.length ?? 0, snap?.currentUrl);
              if (midBlocked) {
                unableReason = midBlocked;
                break;
              }
            }
          }
          if (ttfrMs === null) ttfrMs = Date.now() - started;

          await waitForGroundedRender(page, plat.key);
          const extracted = await extractAgentOutput(page, plat.key).catch(() => initial);
          if (!unableReason) {
            unableReason = checkUnableReason(httpStatus, extracted.title, extracted.bodyText, extracted.listings.length, extracted.currentUrl);
          }
          if (!unableReason && (httpStatus === 429 || httpStatus === 403) && extracted.fullBodyLen > 400) {
            httpStatus = 200;
          }

          // If auth wall / block appeared right after invoking agent on attempt 1, clear cookies & retry cleanly once
          if (unableReason && attempt === 1) {
            console.log(`[RETRY] ${plat.label} hit ${unableReason} post-submit — clearing session cookies & retrying once...`);
            try { harCollector.saveAndDetach(path.join(resultsDir, harFile)); } catch {}
            await resetSession(plat.key, true);
            continue;
          }

          const shotPath = path.join(resultsDir, shotFile);
          await page.screenshot({ path: shotPath, fullPage: false }).catch(() => {
            shotFile = null;
          });
          if (shotFile && fs.existsSync(shotPath) && fs.statSync(shotPath).size < 30000 && !unableReason) {
            unableReason = 'blank_screenshot_under_30kb';
          }
          try {
            harCollector.saveAndDetach(path.join(resultsDir, harFile));
          } catch {
            harFile = null;
          }

          const latencyMs = Date.now() - started;
          const constraintEval = evaluateConstraints(
            extracted.listings,
            extracted.bodyText,
            goalSpec.constraints,
            extracted.currentUrl,
            plat.key
          );
          const richnessPct = calcRichness(extracted.listings);

          const isAdvisoryOnly = !goalSpec.constraints?.minBeds && !goalSpec.constraints?.maxPrice;
          const refusedAnswer = /can.?t give a reliable explanation|no options are currently available|without the right verified guidance/i.test(extracted.bodyText || '');

          let status;
          if (unableReason) {
            status = 'UNABLE';
          } else if (agentRun && !agentRun.invoked) {
            status = 'FAIL';
          } else if (refusedAnswer) {
            status = 'FAIL';
          } else if (isAdvisoryOnly && (extracted.bodyText || '').trim().length >= 250 && constraintEval.accuracyPct >= 75) {
            status = 'PASS';
          } else if (extracted.listings.length > 0 && constraintEval.accuracyPct >= 75) {
            status = 'PASS';
          } else {
            status = 'FAIL';
          }

          recordedRun = {
            trial: t,
            status,
            passed: status === 'PASS',
            unblocked: status !== 'UNABLE',
            humanAssisted,
            humanWaitMs,
            httpStatus,
            unableReason,
            agentRun,
            stepsExecuted: stepsLog,
            landedUrl: extracted.currentUrl,
            ttfrMs,
            latencyMs,
            listingsCount: extracted.listings.length,
            constraintAccuracyPct: constraintEval.accuracyPct,
            constraintChecks: constraintEval.checks,
            dataRichnessPct: richnessPct,
            screenshot: shotFile,
            harFile,
            sampleListings: extracted.listings.slice(0, 3),
            pageTitle: extracted.title,
          };
          // Clear & reset session cleanly after completing each goal (1-3 steps)
          await resetSession(plat.key, true);
          break;
        } catch (err) {
          await resetSession(plat.key, true);
          if (attempt === 1) {
            console.log(`[RETRY] ${plat.label} runtime error (${String(err.message || err).slice(0, 80)}) — retrying once...`);
            continue;
          }
          const latencyMs = Date.now() - started;
          recordedRun = {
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
          };
        }
      }
      if (recordedRun) trialRuns.push(recordedRun);
    }

    const passCount = trialRuns.filter((r) => r.status === 'PASS').length;
    const failCount = trialRuns.filter((r) => r.status === 'FAIL').length;
    const unableCount = trialRuns.filter((r) => r.status === 'UNABLE').length;
    const outcome = derivePlatformOutcome(passCount, failCount, unableCount);

    const passAt1 = passCount / trials;
    const passAt2 = Number(Math.pow(passAt1, 2).toFixed(4));
    const passCubed = Number(Math.pow(passAt1, 3).toFixed(4));
    const avgConstraint = Math.round(trialRuns.reduce((s, r) => s + r.constraintAccuracyPct, 0) / trials);
    const avgRichness = Math.round(trialRuns.reduce((s, r) => s + r.dataRichnessPct, 0) / trials);
    const avgTtfrMs = Math.round(trialRuns.reduce((s, r) => s + (r.ttfrMs || r.latencyMs), 0) / trials);
    const avgLatencyMs = Math.round(trialRuns.reduce((s, r) => s + r.latencyMs, 0) / trials);
    const unblockedRatePct = Math.round(((trials - unableCount) / trials) * 100);
    const speedScore = Math.max(0, Math.min(100, Math.round(100 - (avgLatencyMs / 35000) * 100)));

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
      passAt2Pct: Math.round(passAt2 * 100),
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

  if (!keepAlive) {
    await closeAllSessions();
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
  console.log(
    `[${goalSpec.id}] #1 ${output.winnerLabel} | Outcomes: R=${platformSummaries.realtor?.outcome || 'SKIP'} Z=${platformSummaries.zillow?.outcome || 'SKIP'} RF=${platformSummaries.redfin?.outcome || 'SKIP'}`
  );
}
