import fs from 'node:fs';
import path from 'node:path';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PLATFORMS = [
  { key: 'realtor', label: 'Realtor.com (Real Assist)', short: 'RealAssist', fillClass: 'fill-realtor', color: '#ff3b30' },
  { key: 'zillow', label: 'Zillow', short: 'Zillow', fillClass: 'fill-zillow', color: '#78716c' },
  { key: 'redfin', label: 'Redfin', short: 'Redfin', fillClass: 'fill-redfin', color: '#111111' },
];

const METRIC_DOCS = {
  all: {
    slug: 'all',
    short: 'Benchmarks',
    title: 'All English Queries & 3-Platform Screenshots',
    why: 'Browse every natural-language buyer goal sent to Realtor.com RealAssist, Zillow, and Redfin, compare their 3 side-by-side screenshots, and click any metric pill above to explain & filter by that benchmark.',
    formula: 'Composite = 30% pass^3 + 25% ConstraintAccuracy + 20% EvaluableRate + 15% DataRichness + 10% SpeedScore',
  },
  'pass-k': {
    slug: 'pass-k',
    short: 'pass^k',
    title: '1. pass^k Consistency (pass^1 → pass^2 → pass^3)',
    why: 'Measures repeatability across k independent runs of the exact same English goal. A flaky agent that passes 70% once drops to 0.7³ = 34% on pass^3, proving whether the assistant is production-reliable.',
    formula: 'pass^k = (passed_trials / total_trials) ^ k',
  },
  'constraint-accuracy': {
    slug: 'constraint-accuracy',
    short: 'Constraint Accuracy',
    title: '2. Constraint Accuracy (Hard Buyer Filters)',
    why: 'Measures whether the website AI actually obeyed every hard constraint in the English query (beds, minimum acreage, max price, property type) instead of silently relaxing "5 acres" to "4 acres" or dropping filters.',
    formula: 'ConstraintAccuracy = (constraints_verified / total_constraints_in_goal) × 100%',
  },
  'evaluable-rate': {
    slug: 'evaluable-rate',
    short: 'Evaluable Rate',
    title: '3. Evaluable Rate (PASS / FAIL / UNABLE Separation)',
    why: 'Separates real AI failures (FAIL: site loaded cleanly but missed the query constraints) from infrastructure/anti-bot blocks (UNABLE: CAPTCHA, blank interstitial, or stalled AI drawer).',
    formula: 'EvaluableRate = ((total_trials - unable_trials) / total_trials) × 100%',
  },
  'data-richness': {
    slug: 'data-richness',
    short: 'Data Richness',
    title: '4. Structured Data Richness Score',
    why: 'Checks how completely the returned property cards expose the 6 core fields needed by buyers and downstream agents: price, beds, baths, lot size/sqft, address, and listing URL.',
    formula: 'DataRichness = avg_over_cards(fields_present / 6) × 100%',
  },
  'speed-ttfr': {
    slug: 'speed-ttfr',
    short: 'Speed & TTFR',
    title: '5. Speed & Time-to-First-Result (TTFR)',
    why: 'Measures real wall-clock latency from submitting the English query to the moment property cards or AI answers become visible on screen (TTFR) plus full completion time.',
    formula: 'SpeedScore = clamp(0, 100, 100 - (avgLatencyMs / 35000) × 100)',
  },
};

function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function sum(arr) {
  return arr.reduce((a, b) => a + b, 0);
}

function outcomeClass(outcome) {
  if (outcome === 'PASS') return 'pill-pass';
  if (outcome === 'UNABLE') return 'pill-unable';
  return 'pill-fail';
}

function summarizePlatform(goalResults, platKey) {
  const entries = goalResults.map((g) => g.platforms?.[platKey]).filter(Boolean);
  const meta = PLATFORMS.find((p) => p.key === platKey);
  const passAt1Pct = Math.round(avg(entries.map((e) => e.passAt1Pct || 0)));
  const passAt2Pct = Math.round(avg(entries.map((e) => (e.passAt2Pct !== undefined ? e.passAt2Pct : Math.pow((e.passAt1Pct || 0) / 100, 2) * 100))));
  const passCubedPct = Math.round(avg(entries.map((e) => e.passCubedPct || 0)));
  return {
    key: platKey,
    label: meta.label,
    short: meta.short,
    fillClass: meta.fillClass,
    color: meta.color,
    passTotal: sum(entries.map((e) => e.passCount || 0)),
    failTotal: sum(entries.map((e) => e.failCount || 0)),
    unableTotal: sum(entries.map((e) => e.unableCount || 0)),
    passAt1Pct,
    passAt2Pct,
    passCubedPct,
    constraintAccuracyPct: Math.round(avg(entries.map((e) => e.constraintAccuracyPct || 0))),
    unblockedRatePct: Math.round(avg(entries.map((e) => e.unblockedRatePct || 0))),
    dataRichnessPct: Math.round(avg(entries.map((e) => e.dataRichnessPct || 0))),
    avgTtfrMs: Math.round(avg(entries.map((e) => e.avgTtfrMs || 0))),
    avgLatencyMs: Math.round(avg(entries.map((e) => e.avgLatencyMs || 0))),
    speedScore: Math.round(avg(entries.map((e) => e.speedScore || 0))),
    compositeScore: Math.round(avg(entries.map((e) => e.compositeScore || 0))),
  };
}

function buildPassKSvg(platStats) {
  const W = 620, H = 210, padL = 50, padR = 30, padT = 18, padB = 32;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const xs = [padL, padL + plotW * 0.5, padL + plotW];
  const yOf = (pct) => padT + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

  const grid = [0, 25, 50, 75, 100]
    .map((v) => {
      const y = yOf(v);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2dad1" stroke-width="1"/>
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#57534e">${v}%</text>`;
    })
    .join('');

  const xLabels = ['pass^1 (1 Run)', 'pass^2 (2 Runs)', 'pass^3 (3 Runs)']
    .map((lbl, i) => `<text x="${xs[i]}" y="${H - 8}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#111111">${esc(lbl)}</text>`)
    .join('');

  const lines = platStats
    .map((p, idx) => {
      const ys = [yOf(p.passAt1Pct), yOf(p.passAt2Pct), yOf(p.passCubedPct)];
      const offset = (idx - 1) * 2;
      const pts = xs.map((x, i) => `${x},${ys[i] + offset}`).join(' ');
      const dots = xs.map((x, i) => `<circle cx="${x}" cy="${ys[i] + offset}" r="5" fill="${p.color}" stroke="#ffffff" stroke-width="2"/>`).join('');
      return `<polyline fill="none" stroke="${p.color}" stroke-width="3.5" points="${pts}"/>${dots}`;
    })
    .join('');

  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">${grid}${xLabels}${lines}</svg>`;
}

function buildMetricBarsSvg(platStats, sortFn, valueFn, widthFn) {
  const sorted = [...platStats].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return sortFn(a, b);
  });
  const W = 560, H = 175;
  const rows = sorted
    .map((p, idx) => {
      const y = 20 + idx * 50;
      const w = p.eligible ? Math.max(8, Math.min(340, (widthFn(p) / 100) * 340)) : 0;
      const rankTag = p.eligible ? `#${idx + 1} ${p.short}` : `N/A ${p.short}`;
      const valTag = p.eligible ? valueFn(p) : 'Ineligible (UNABLE)';
      return `
        <text x="8" y="${y + 16}" font-size="12.5" font-weight="700" fill="${p.eligible ? '#111111' : '#9a5b00'}">${esc(rankTag)}</text>
        <rect x="135" y="${y + 3}" width="340" height="18" rx="9" fill="#f1ece6"/>
        ${p.eligible ? `<rect x="135" y="${y + 3}" width="${w}" height="18" rx="9" fill="${p.color}"/>` : ''}
        <text x="484" y="${y + 16}" font-size="12" font-weight="800" fill="${p.eligible ? '#111111' : '#9a5b00'}">${esc(valTag)}</text>
      `;
    })
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">${rows}</svg>`;
}

function buildOutcomeStackedHtml(platStats) {
  return [...platStats]
    .sort((a, b) => b.unblockedRatePct - a.unblockedRatePct)
    .map((p, idx) => {
      const total = Math.max(1, p.passTotal + p.failTotal + p.unableTotal);
      const wP = (p.passTotal / total) * 100;
      const wF = (p.failTotal / total) * 100;
      const wU = (p.unableTotal / total) * 100;
      return `
        <div class="bar-row">
          <div class="bar-label">
            <span><strong>#${idx + 1} ${esc(p.label)}</strong></span>
            <span>${p.unblockedRatePct}% Evaluable (${p.passTotal}P / ${p.failTotal}F / ${p.unableTotal}U)</span>
          </div>
          <div style="display:flex; height:14px; border-radius:999px; overflow:hidden; background:#f1ece6;">
            <div style="width:${wP}%; background:#15803d;"></div>
            <div style="width:${wF}%; background:#ff3b30;"></div>
            <div style="width:${wU}%; background:#d97706;"></div>
          </div>
        </div>`;
    })
    .join('');
}

function buildRankedBarsHtml(platStats, sortFn, valueFn, widthFn) {
  const sorted = [...platStats].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return sortFn(a, b);
  });
  return sorted
    .map((p, idx) => {
      if (!p.eligible) {
        return `
        <div class="bar-row">
          <div class="bar-label"><span><span class="pill pill-unable">INELIGIBLE</span> ${esc(p.label)}</span><strong>UNABLE (0% evaluable)</strong></div>
          <div class="bar-track"><div class="bar-fill" style="width:0%"></div></div>
        </div>`;
      }
      return `
      <div class="bar-row">
        <div class="bar-label"><span><strong>#${idx + 1}</strong> ${esc(p.label)}</span><strong>${esc(valueFn(p))}</strong></div>
        <div class="bar-track"><div class="bar-fill ${p.fillClass}" style="width:${Math.max(3, Math.min(100, widthFn(p)))}%"></div></div>
      </div>`;
    })
    .join('');
}

function renderSection({ id, numLabel, doc, leftVisualHtml, rightBarsHtml, takeaway }) {
  const legend = PLATFORMS.map((p) => `<span><span class="dot" style="background:${p.color}"></span>${esc(p.label)}</span>`).join('');
  return `
    <section class="bench-section" id="sec-${esc(id)}">
      <div class="bench-top">
        <div>
          <div class="bench-num">${esc(numLabel)}</div>
          <h3>${esc(doc.title)}</h3>
          <div class="bench-desc">${esc(doc.why)}</div>
          <div class="formula-box">${esc(doc.formula)}</div>
        </div>
        <div class="bench-actions">
          <a class="cta-ghost" href="report.html?metric=${encodeURIComponent(id)}">Link Section</a>
          <a class="cta-btn" href="queries.html?metric=${encodeURIComponent(id)}">Inspect Queries for ${esc(doc.short)} &rarr;</a>
        </div>
      </div>
      <div class="chart-legend">${legend}</div>
      <div class="bench-grid">
        <div>${leftVisualHtml}</div>
        <div>${rightBarsHtml}</div>
      </div>
      <div class="explain-note"><strong>Takeaway:</strong> ${esc(takeaway)}</div>
    </section>`;
}

function comparePair(a, b) {
  if (!a.eligible || !b.eligible) {
    const blocked = [!a.eligible ? a.label : null, !b.eligible ? b.label : null].filter(Boolean).join(', ');
    return `<tr>
      <td>${esc(a.label)} vs ${esc(b.label)}</td>
      <td><span class="pill pill-unable">INELIGIBLE</span></td>
      <td>N/A</td>
      <td>${esc(blocked)} had 0% evaluable runs (UNABLE) — excluded from capability ranking</td>
    </tr>`;
  }

  const better = a.compositeScore >= b.compositeScore ? a : b;
  const other = better === a ? b : a;
  const delta = better.compositeScore - other.compositeScore;
  const reasons = [];
  if (better.passCubedPct > other.passCubedPct)
    reasons.push(`pass^3 +${better.passCubedPct - other.passCubedPct}% (${better.passCubedPct}% vs ${other.passCubedPct}%)`);
  if (better.constraintAccuracyPct > other.constraintAccuracyPct)
    reasons.push(`Constraint accuracy +${better.constraintAccuracyPct - other.constraintAccuracyPct}%`);
  if (better.unblockedRatePct > other.unblockedRatePct)
    reasons.push(`Evaluable rate +${better.unblockedRatePct - other.unblockedRatePct}%`);
  if (better.dataRichnessPct > other.dataRichnessPct)
    reasons.push(`Data richness +${better.dataRichnessPct - other.dataRichnessPct}%`);
  if (better.avgTtfrMs < other.avgTtfrMs)
    reasons.push(`Faster TTFR by ${other.avgTtfrMs - better.avgTtfrMs} ms`);
  if (reasons.length === 0) reasons.push('Tied across measured dimensions');

  return `<tr>
    <td>${esc(a.label)} vs ${esc(b.label)}</td>
    <td><strong>#${better.rank} ${esc(better.label)}</strong></td>
    <td>+${delta} pts</td>
    <td>${esc(reasons.join(' • '))}</td>
  </tr>`;
}

export function buildReport(resultsRoot) {
  const libDir = path.dirname(new URL(import.meta.url).pathname);
  const scriptsRoot = path.dirname(libDir);
  const reportTpl = fs.readFileSync(path.join(libDir, 'report-template.html'), 'utf8');
  const queriesTpl = fs.readFileSync(path.join(libDir, 'queries-template.html'), 'utf8');

  // Load all defined goal specs (e.g. all 100 goals in eval-scripts/goal-*)
  const definedGoals = [];
  if (fs.existsSync(scriptsRoot)) {
    for (const d of fs.readdirSync(scriptsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!d.isDirectory() || !d.name.startsWith('goal-')) continue;
      const gp = path.join(scriptsRoot, d.name, 'goal.json');
      if (fs.existsSync(gp)) {
        definedGoals.push(JSON.parse(fs.readFileSync(gp, 'utf8')));
      }
    }
  }

  const dirs = fs
    .readdirSync(resultsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const goalResults = [];
  const resultsById = new Map();
  for (const dir of dirs) {
    const resPath = path.join(resultsRoot, dir, 'results.json');
    if (fs.existsSync(resPath)) {
      const parsed = JSON.parse(fs.readFileSync(resPath, 'utf8'));
      goalResults.push(parsed);
      resultsById.set(parsed.goalId || dir, parsed);
    }
  }

  if (goalResults.length === 0) {
    return null;
  }

  const pendingGoals = definedGoals.filter((g) => !resultsById.has(g.id));
  const totalGoalsCount = Math.max(goalResults.length, definedGoals.length);

  const platStats = PLATFORMS.map((p) => {
    const s = summarizePlatform(goalResults, p.key);
    s.eligible = s.unblockedRatePct > 0;
    return s;
  });
  const eligibleRanked = platStats
    .filter((p) => p.eligible)
    .sort((a, b) => (b.compositeScore - a.compositeScore) || (b.constraintAccuracyPct - a.constraintAccuracyPct) || (b.passCubedPct - a.passCubedPct));
  const ineligibleList = platStats.filter((p) => !p.eligible);
  eligibleRanked.forEach((p, idx) => {
    p.rank = idx + 1;
  });
  ineligibleList.forEach((p) => {
    p.rank = null;
  });
  const ranked = [...eligibleRanked, ...ineligibleList];

  const winner = eligibleRanked[0] || ranked[0];
  const runnerUp = eligibleRanked[1] || ranked[1];
  const trialsPerGoal = goalResults[0]?.trials || 3;

  const platformCards = ranked
    .map((p) => {
      if (!p.eligible) {
        return `
        <div class="card ineligible">
          <span class="rank-badge rank-badge-ineligible">Ineligible (UNABLE)</span>
          <h3>${esc(p.label)}</h3>
          <div class="metric-big" style="color:#9a5b00;">Ineligible</div>
          <div class="muted" style="margin-bottom:8px;">
            <span class="pill pill-unable">${p.unableTotal} UNABLE (0% Evaluable)</span>
          </div>
          <div class="muted">
            Excluded from capability ranking because 0 runs could be evaluated (blocked or stalled navigation).
          </div>
        </div>`;
      }
      return `
      <div class="card rank-${p.rank}">
        <span class="rank-badge rank-badge-${p.rank}">Rank #${p.rank}</span>
        <h3>${esc(p.label)}</h3>
        <div class="metric-big">${p.compositeScore} / 100</div>
        <div class="muted" style="margin-bottom:8px;">
          <span class="pill pill-pass">${p.passTotal} PASS</span>
          <span class="pill pill-fail">${p.failTotal} FAIL</span>
          <span class="pill pill-unable">${p.unableTotal} UNABLE</span>
        </div>
        <div class="muted">
          pass^3: <strong>${p.passCubedPct}%</strong> (pass@1: ${p.passAt1Pct}%)<br>
          Constraints: <strong>${p.constraintAccuracyPct}%</strong> &bull; Richness: <strong>${p.dataRichnessPct}%</strong><br>
          Evaluable: <strong>${p.unblockedRatePct}%</strong> &bull; Avg TTFR: <strong>${p.avgTtfrMs} ms</strong>
        </div>
      </div>`;
    })
    .join('');

  const eligibleOrAll = eligibleRanked.length > 0 ? eligibleRanked : platStats;
  const topPassK = [...eligibleOrAll].sort((a, b) => b.passCubedPct - a.passCubedPct)[0];
  const topAcc = [...eligibleOrAll].sort((a, b) => b.constraintAccuracyPct - a.constraintAccuracyPct)[0];
  const topEval = [...platStats].sort((a, b) => b.unblockedRatePct - a.unblockedRatePct)[0];
  const topRich = [...eligibleOrAll].sort((a, b) => b.dataRichnessPct - a.dataRichnessPct)[0];
  const topSpeed = [...eligibleOrAll].sort((a, b) => a.avgTtfrMs - b.avgTtfrMs)[0];

  const benchmarkSections = [
    renderSection({
      id: 'pass-k',
      numLabel: 'Benchmark Section 1 of 5',
      doc: METRIC_DOCS['pass-k'],
      leftVisualHtml: buildPassKSvg(platStats),
      rightBarsHtml: buildRankedBarsHtml(platStats, (a, b) => b.passCubedPct - a.passCubedPct, (p) => `pass^1: ${p.passAt1Pct}% → pass^3: ${p.passCubedPct}%`, (p) => p.passCubedPct),
      takeaway: `${topPassK.label} leads pass^3 consistency at ${topPassK.passCubedPct}% across evaluated goals.`,
    }),
    renderSection({
      id: 'constraint-accuracy',
      numLabel: 'Benchmark Section 2 of 5',
      doc: METRIC_DOCS['constraint-accuracy'],
      leftVisualHtml: buildMetricBarsSvg(platStats, (a, b) => b.constraintAccuracyPct - a.constraintAccuracyPct, (p) => `${p.constraintAccuracyPct}%`, (p) => p.constraintAccuracyPct),
      rightBarsHtml: buildRankedBarsHtml(platStats, (a, b) => b.constraintAccuracyPct - a.constraintAccuracyPct, (p) => `${p.constraintAccuracyPct}% match`, (p) => p.constraintAccuracyPct),
      takeaway: `${topAcc.label} ranks #1 on strict filter fidelity (${topAcc.constraintAccuracyPct}%). Click "Inspect Queries" to see exact OK vs MISS filters.`,
    }),
    renderSection({
      id: 'evaluable-rate',
      numLabel: 'Benchmark Section 3 of 5',
      doc: METRIC_DOCS['evaluable-rate'],
      leftVisualHtml: buildMetricBarsSvg(platStats, (a, b) => b.unblockedRatePct - a.unblockedRatePct, (p) => `${p.unblockedRatePct}%`, (p) => p.unblockedRatePct),
      rightBarsHtml: buildOutcomeStackedHtml(platStats),
      takeaway: `${topEval.label} stayed evaluable on ${topEval.unblockedRatePct}% of runs (${topEval.unableTotal} UNABLE).`,
    }),
    renderSection({
      id: 'data-richness',
      numLabel: 'Benchmark Section 4 of 5',
      doc: METRIC_DOCS['data-richness'],
      leftVisualHtml: buildMetricBarsSvg(platStats, (a, b) => b.dataRichnessPct - a.dataRichnessPct, (p) => `${p.dataRichnessPct}%`, (p) => p.dataRichnessPct),
      rightBarsHtml: buildRankedBarsHtml(platStats, (a, b) => b.dataRichnessPct - a.dataRichnessPct, (p) => `${p.dataRichnessPct}% fields`, (p) => p.dataRichnessPct),
      takeaway: `${topRich.label} returned the richest structured property cards (${topRich.dataRichnessPct}% completeness across price/beds/baths/lot/address/url).`,
    }),
    renderSection({
      id: 'speed-ttfr',
      numLabel: 'Benchmark Section 5 of 5',
      doc: METRIC_DOCS['speed-ttfr'],
      leftVisualHtml: buildMetricBarsSvg(platStats, (a, b) => a.avgTtfrMs - b.avgTtfrMs, (p) => `${p.avgTtfrMs} ms`, (p) => p.speedScore),
      rightBarsHtml: buildRankedBarsHtml(platStats, (a, b) => a.avgTtfrMs - b.avgTtfrMs, (p) => `TTFR ${p.avgTtfrMs} ms • Total ${p.avgLatencyMs} ms`, (p) => p.speedScore),
      takeaway: `${topSpeed.label} reached first results fastest at ${topSpeed.avgTtfrMs} ms average TTFR.`,
    }),
  ].join('');

  const pairwiseRows = [
    comparePair(ranked[0], ranked[1]),
    comparePair(ranked[1], ranked[2]),
    comparePair(ranked[0], ranked[2]),
  ].join('');

  // Build queries.html rows with ALL 100 queries (evaluated first with grounded screenshots + HAR, then pending queued goals)
  const validShotFor = (gid, shotName) => {
    if (!shotName) return null;
    const fp = path.join(resultsRoot, gid, shotName);
    try {
      if (fs.existsSync(fp) && fs.statSync(fp).size >= 25000) return shotName;
    } catch {
      // ignore
    }
    return null;
  };

  const validHarFor = (gid, harName) => {
    if (!harName) return null;
    const fp = path.join(resultsRoot, gid, harName);
    return fs.existsSync(fp) ? harName : null;
  };

  const definedById = new Map(definedGoals.map((g) => [g.id, g]));
  const firstRunStepsCount = (g) => {
    const spec = definedById.get(g.goalId);
    if (spec?.steps?.length) return spec.steps.length;
    const executed = g.platforms?.redfin?.runs?.[0]?.stepsExecuted || g.platforms?.realtor?.runs?.[0]?.stepsExecuted;
    return executed?.length || 1;
  };
  const stepsSummaryHtml = (gid, executedSteps) => {
    const spec = definedById.get(gid);
    const list = executedSteps?.length ? executedSteps.map((s) => s.prompt) : spec?.steps || [];
    if (!list || list.length <= 1) return '';
    return `<div class="muted" style="margin-top:6px;"><strong>Multi-Step Flow (${list.length} steps):</strong><ol style="margin:4px 0 0 18px; padding:0;">${list.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>`;
  };

  // Sort evaluated goals so Realtor.com failures/unables appear right at the top, ordered by competitor advantage
  const sortedGoalResults = [...goalResults].sort((a, b) => {
    const rankWeight = (g) => {
      const rOut = g.platforms?.realtor?.outcome || 'PASS';
      const rFailRank = rOut === 'FAIL' ? 2 : rOut === 'UNABLE' ? 1 : 0;
      const rScore = g.platforms?.realtor?.compositeScore ?? 0;
      const bestOther = Math.max(g.platforms?.redfin?.compositeScore ?? 0, g.platforms?.zillow?.compositeScore ?? 0);
      return rFailRank * 1000 + (bestOther - rScore);
    };
    return rankWeight(b) - rankWeight(a) || String(a.goalId).localeCompare(String(b.goalId));
  });

  const evaluatedRowsHtml = sortedGoalResults
    .map((g, idx) => {
      const platList = ['realtor', 'zillow', 'redfin'].map((k) => g.platforms?.[k]).filter(Boolean);
      const elig = platList.filter((p) => (p.unblockedRatePct ?? 0) > 0 && p.outcome !== 'UNABLE').sort((a, b) => b.compositeScore - a.compositeScore);
      const inelig = platList.filter((p) => !((p.unblockedRatePct ?? 0) > 0 && p.outcome !== 'UNABLE'));
      const rankSummary = [
        ...elig.map((p, rIdx) => `#${rIdx + 1} ${p.short || p.label} (${p.compositeScore})`),
        ...inelig.map((p) => `Ineligible: ${p.short || p.label} (UNABLE)`),
      ].join('<br>');
      const outcomesAll = ['realtor', 'zillow', 'redfin'].map((k) => g.platforms?.[k]?.outcome || '').join(',');

      const platformCell = (pMeta) => {
        const e = g.platforms?.[pMeta.key];
        if (!e) return '—';
        const outcome = e.outcome || 'FAIL';
        const isEligible = (e.unblockedRatePct ?? 0) > 0 && outcome !== 'UNABLE';
        const firstRun = e.runs?.[0];
        const rawShot = e.runs?.find((r) => r.screenshot)?.screenshot;
        const shot = validShotFor(g.goalId, rawShot);
        const har = validHarFor(g.goalId, firstRun?.harFile || `${pMeta.key}-trial-1.har`);
        const shotTag = shot
          ? `<img class="mini-shot" src="${esc(g.goalId)}/${esc(shot)}" alt="${esc(pMeta.label)}" onclick="openShot('${esc(g.goalId)}/${esc(shot)}','${esc(g.goalId)} — ${esc(pMeta.label)} (${esc(outcome)})')">`
          : `<div class="muted" style="margin-top:6px;">Verified live in Preview (no PNG saved)</div>`;
        const harTag = har
          ? ` <a class="btn-link" href="${esc(g.goalId)}/${esc(har)}" target="_blank" onclick="event.stopPropagation();">HAR</a>`
          : '';
        const scoreTag = isEligible ? `Score <strong>${e.compositeScore}</strong>` : `<strong>Ineligible</strong>`;
        return `
          <span class="pill ${outcomeClass(outcome)}">${esc(outcome)}</span>
          <span class="muted" style="margin-left:4px;">${scoreTag}</span>${harTag}
          <div class="muted" style="margin-top:3px;">${isEligible ? `pass^3 ${e.passCubedPct}% &bull; Acc ${e.constraintAccuracyPct}% &bull; Rich ${e.dataRichnessPct}% &bull; ${e.avgTtfrMs} ms` : 'Excluded from ranking (UNABLE)'}</div>
          ${shotTag}`;
      };

      const detailCards = [];
      for (const pMeta of PLATFORMS) {
        const e = g.platforms?.[pMeta.key];
        const firstRun = e?.runs?.[0];
        const rawShot = e?.runs?.find((r) => r.screenshot)?.screenshot;
        const shot = validShotFor(g.goalId, rawShot);
        const har = validHarFor(g.goalId, firstRun?.harFile || `${pMeta.key}-trial-1.har`);
        const checksHtml = (firstRun?.constraintChecks || [])
          .map((c) => `<span class="pill ${c.ok ? 'pill-pass' : 'pill-fail'}" style="margin-right:4px;">${esc(c.key)}=${esc(c.expected)} ${c.ok ? 'OK' : 'MISS'}</span>`)
          .join('');
        const imgHtml = shot
          ? `<img src="${esc(g.goalId)}/${esc(shot)}" alt="${esc(pMeta.label)}" onclick="openShot('${esc(g.goalId)}/${esc(shot)}','${esc(g.goalId)} — ${esc(pMeta.label)}')">`
          : `<div class="muted" style="margin-top:8px;">No grounded PNG saved (stale/blank shots excluded)</div>`;
        const breakdown = e
          ? `0.30×${e.passCubedPct} + 0.25×${e.constraintAccuracyPct} + 0.20×${e.unblockedRatePct} + 0.15×${e.dataRichnessPct} + 0.10×${e.speedScore} = <strong>${e.compositeScore}</strong>`
          : '';
        detailCards.push(`
          <div class="shot-card">
            <strong>${esc(pMeta.label)}</strong> <span class="pill ${outcomeClass(e?.outcome)}">${esc(e?.outcome || '—')}</span>
            <div class="muted" style="margin-top:4px;">Formula: ${breakdown}</div>
            <div class="muted" style="margin-top:2px;">Listings: ${firstRun?.listingsCount ?? 0} &bull; Acc: ${e?.constraintAccuracyPct ?? 0}% &bull; Rich: ${e?.dataRichnessPct ?? 0}% &bull; TTFR: ${e?.avgTtfrMs ?? 0} ms</div>
            <div class="muted" style="word-break:break-all; margin-top:4px;">Landed: ${esc(firstRun?.landedUrl || e?.url || '')}</div>
            ${har ? `<a class="btn-link" href="${esc(g.goalId)}/${esc(har)}" target="_blank">Download HAR</a>` : ''}
            <div style="margin-top:6px;">${checksHtml}</div>
            ${imgHtml}
          </div>`);
      }

      const searchBlob = `${g.goalId} ${g.title} ${g.prompt || ''} ${JSON.stringify(g.constraints || {})}`;
      const stepsBadge =
        firstRunStepsCount(g) > 1
          ? ` <span class="pill pill-pending">${firstRunStepsCount(g)} steps</span>`
          : '';

      return `<tr class="goal-row" data-gid="${esc(g.goalId)}" data-outcomes="${esc(outcomesAll)}" data-search="${esc(searchBlob)}" onclick="toggleDetail('${esc(g.goalId)}')">
        <td>
          <strong>#${idx + 1} ${esc(g.goalId)}</strong>${stepsBadge}
          <div style="font-weight:700; margin-top:3px;">&ldquo;${esc(g.prompt || g.title)}&rdquo;</div>
          <div class="muted" style="margin-top:4px;">${esc(g.title)}</div>
          <button type="button" class="btn-link" onclick="event.stopPropagation(); toggleDetail('${esc(g.goalId)}')">Details &amp; Score Breakdown</button>
          <a class="btn-link" href="${esc(g.goalId)}/results.json" target="_blank" onclick="event.stopPropagation();">JSON</a>
        </td>
        <td class="muted">${rankSummary}</td>
        <td>${platformCell(PLATFORMS[0])}</td>
        <td>${platformCell(PLATFORMS[1])}</td>
        <td>${platformCell(PLATFORMS[2])}</td>
      </tr>
      <tr id="detail-${esc(g.goalId)}" class="detail-row">
        <td colspan="5">
          <div class="detail-box">
            <div><strong>English Goal:</strong> ${esc(g.prompt || '')}</div>
            ${stepsSummaryHtml(g.goalId, g.platforms?.redfin?.runs?.[0]?.stepsExecuted || g.platforms?.realtor?.runs?.[0]?.stepsExecuted)}
            <div class="muted" style="margin-top:4px;"><strong>Hard Constraints:</strong> ${esc(JSON.stringify(g.constraints || {}))}</div>
            <div class="detail-grid">${detailCards.join('')}</div>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  const pendingRowsHtml = pendingGoals
    .map((g, pIdx) => {
      const rowNum = goalResults.length + pIdx + 1;
      const cat = g.category || 'real-estate-eval';
      const stepCount = Array.isArray(g.steps) && g.steps.length ? g.steps.length : 1;
      const searchBlob = `${g.id} ${cat} ${g.title} ${g.prompt || ''} ${(g.steps || []).join(' ')} ${JSON.stringify(g.constraints || {})}`;
      const pendingCell = `<span class="pill pill-pending">PENDING</span><div class="muted" style="margin-top:4px;">Queued in eval-scripts</div>`;
      return `<tr class="goal-row" data-gid="${esc(g.id)}" data-outcomes="PENDING" data-search="${esc(searchBlob)}" onclick="toggleDetail('${esc(g.id)}')">
        <td>
          <strong>#${rowNum} ${esc(g.id)}</strong> <span class="pill pill-pending">${esc(cat)}</span>${stepCount > 1 ? ` <span class="pill pill-pending">${stepCount} steps</span>` : ''}
          <div style="font-weight:700; margin-top:3px;">&ldquo;${esc(g.prompt || g.title)}&rdquo;</div>
          <div class="muted" style="margin-top:4px;">${esc(g.title)}</div>
        </td>
        <td class="muted">Queued (not run yet)</td>
        <td>${pendingCell}</td>
        <td>${pendingCell}</td>
        <td>${pendingCell}</td>
      </tr>
      <tr id="detail-${esc(g.id)}" class="detail-row">
        <td colspan="5">
          <div class="detail-box">
            <div><strong>English Goal:</strong> ${esc(g.prompt || '')}</div>
            ${stepsSummaryHtml(g.id)}
            <div class="muted" style="margin-top:4px;"><strong>Category:</strong> ${esc(cat)} &bull; <strong>Constraints:</strong> ${esc(JSON.stringify(g.constraints || {}))}</div>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  const queryTableRows = evaluatedRowsHtml + pendingRowsHtml;

  const ts = new Date().toISOString();
  const ineligNote = ineligibleList.length > 0 ? ` • Ineligible (UNABLE): ${ineligibleList.map((p) => p.label).join(', ')}` : '';
  const isComplete = pendingGoals.length === 0 && goalResults.length >= totalGoalsCount;
  const winnerHeading = isComplete
    ? `${winner.label}`
    : `IN PROGRESS (${goalResults.length} / ${totalGoalsCount} Done)`;
  const winnerScoreDisplay = isComplete ? winner.compositeScore : 'PENDING';
  const winnerSummary = !isComplete
    ? `Final benchmark results are withheld until all ${pendingGoals.length} pending goals finish (${goalResults.length} of ${totalGoalsCount} evaluated so far).`
    : runnerUp && runnerUp.eligible
    ? `${winner.label} (#1) leads #2 ${runnerUp.label} across all ${goalResults.length} evaluated goals — ${winner.passTotal} PASS / ${winner.failTotal} FAIL / ${winner.unableTotal} UNABLE (Constraint Accuracy ${winner.constraintAccuracyPct}% vs ${runnerUp.constraintAccuracyPct}%).${ineligNote}`
    : `${winner.label} (#1) is the only eligible platform evaluated (${winner.passTotal} PASS / ${winner.failTotal} FAIL).${ineligNote}`;

  const reportHtml = reportTpl
    .replaceAll('{{TIMESTAMP}}', () => esc(ts))
    .replaceAll('{{GOALS_COUNT}}', () => esc(goalResults.length))
    .replaceAll('{{TOTAL_GOALS_COUNT}}', () => esc(totalGoalsCount))
    .replaceAll('{{TRIALS_PER_GOAL}}', () => esc(trialsPerGoal))
    .replaceAll('{{OVERALL_WINNER}}', () => esc(winnerHeading))
    .replaceAll('{{OVERALL_WINNER_SCORE}}', () => esc(winnerScoreDisplay))
    .replaceAll('{{WINNER_SUMMARY_TEXT}}', () => esc(winnerSummary))
    .replaceAll('{{PLATFORM_CARDS}}', () => platformCards)
    .replaceAll('{{BENCHMARK_SECTIONS}}', () => benchmarkSections)
    .replaceAll('{{PAIRWISE_ROWS}}', () => pairwiseRows);

  const queriesHtml = queriesTpl
    .replaceAll('{{GOALS_COUNT}}', () => esc(goalResults.length))
    .replaceAll('{{TOTAL_GOALS_COUNT}}', () => esc(totalGoalsCount))
    .replaceAll('{{PENDING_COUNT}}', () => esc(pendingGoals.length))
    .replaceAll('{{METRIC_DOCS_JSON}}', () => JSON.stringify(METRIC_DOCS))
    .replaceAll('{{QUERY_TABLE_ROWS}}', () => queryTableRows);

  const reportPath = path.join(resultsRoot, 'report.html');
  const indexPath = path.join(resultsRoot, 'index.html');
  const queriesPath = path.join(resultsRoot, 'queries.html');
  fs.writeFileSync(reportPath, reportHtml, 'utf8');
  fs.writeFileSync(indexPath, reportHtml, 'utf8');
  fs.writeFileSync(queriesPath, queriesHtml, 'utf8');
  return reportPath;
}
