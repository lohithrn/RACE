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

function buildPassKChart(platStats) {
  // SVG line + race chart for k=1, k=2, k=3
  const W = 720;
  const H = 220;
  const padL = 56;
  const padR = 40;
  const padT = 20;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xs = [padL, padL + plotW * 0.5, padL + plotW];
  const yOf = (pct) => padT + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

  const grid = [0, 25, 50, 75, 100]
    .map((v) => {
      const y = yOf(v);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2dad1" stroke-width="1"/>
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#57534e">${v}%</text>`;
    })
    .join('');

  const xLabels = ['pass^1 (Single Run)', 'pass^2 (2-Run)', 'pass^3 (3-Run)']
    .map((lbl, i) => `<text x="${xs[i]}" y="${H - 8}" text-anchor="middle" font-size="12" font-weight="700" fill="#111111">${esc(lbl)}</text>`)
    .join('');

  const lines = platStats
    .map((p, idx) => {
      const ys = [yOf(p.passAt1Pct), yOf(p.passAt2Pct), yOf(p.passCubedPct)];
      const offset = (idx - 1) * 2; // subtle vertical separation if tied
      const pts = xs.map((x, i) => `${x},${ys[i] + offset}`).join(' ');
      const dots = xs
        .map((x, i) => `<circle cx="${x}" cy="${ys[i] + offset}" r="5" fill="${p.color}" stroke="#ffffff" stroke-width="2"/>`)
        .join('');
      return `<polyline fill="none" stroke="${p.color}" stroke-width="3.5" points="${pts}"/>${dots}`;
    })
    .join('');

  const raceBars = [...platStats]
    .sort((a, b) => b.passCubedPct - a.passCubedPct)
    .map(
      (p, idx) => `
      <div class="bar-row">
        <div class="bar-label"><span><strong>#${idx + 1}</strong> ${esc(p.label)}</span><strong>pass^1: ${p.passAt1Pct}% &rarr; pass^2: ${p.passAt2Pct}% &rarr; pass^3: ${p.passCubedPct}%</strong></div>
        <div class="bar-track"><div class="bar-fill ${p.fillClass}" style="width:${Math.max(3, p.passCubedPct)}%"></div></div>
      </div>`
    )
    .join('');

  const legend = platStats
    .map((p) => `<span><span class="dot" style="background:${p.color}"></span>${esc(p.label)}</span>`)
    .join('');

  return `
    <div class="chart-head">
      <h3>pass^k Reliability Curve &amp; Race</h3>
      <div class="chart-legend">${legend}</div>
    </div>
    <div class="grid-2" style="margin-bottom:0; align-items:center;">
      <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">${grid}${xLabels}${lines}</svg>
      <div>${raceBars}</div>
    </div>`;
}

function buildOutcomeMixChart(platStats) {
  const rows = platStats
    .map((p) => {
      const total = Math.max(1, p.passTotal + p.failTotal + p.unableTotal);
      const wP = (p.passTotal / total) * 100;
      const wF = (p.failTotal / total) * 100;
      const wU = (p.unableTotal / total) * 100;
      return `
        <div class="bar-row">
          <div class="bar-label">
            <span><strong>${esc(p.label)}</strong></span>
            <span>${p.passTotal} PASS / ${p.failTotal} FAIL / ${p.unableTotal} UNABLE</span>
          </div>
          <div style="display:flex; height:14px; border-radius:999px; overflow:hidden; background:#f1ece6;">
            <div style="width:${wP}%; background:#15803d;" title="PASS ${p.passTotal}"></div>
            <div style="width:${wF}%; background:#ff3b30;" title="FAIL ${p.failTotal}"></div>
            <div style="width:${wU}%; background:#d97706;" title="UNABLE ${p.unableTotal}"></div>
          </div>
        </div>`;
    })
    .join('');

  return `
    <div class="chart-head">
      <h3>Outcome Mix (PASS / FAIL / UNABLE)</h3>
      <div class="chart-legend">
        <span><span class="dot" style="background:#15803d"></span>PASS</span>
        <span><span class="dot" style="background:#ff3b30"></span>FAIL</span>
        <span><span class="dot" style="background:#d97706"></span>UNABLE</span>
      </div>
    </div>${rows}`;
}

function buildSpeedLatencyChart(platStats) {
  const maxMs = Math.max(1000, ...platStats.map((p) => p.avgLatencyMs || 0));
  const rows = [...platStats]
    .sort((a, b) => a.avgTtfrMs - b.avgTtfrMs)
    .map((p, idx) => {
      const ttfrW = Math.max(3, (p.avgTtfrMs / maxMs) * 100);
      const totW = Math.max(3, (p.avgLatencyMs / maxMs) * 100);
      return `
        <div class="bar-row">
          <div class="bar-label"><span><strong>#${idx + 1}</strong> ${esc(p.label)}</span><strong>TTFR ${p.avgTtfrMs} ms &bull; Total ${p.avgLatencyMs} ms</strong></div>
          <div class="bar-track" style="margin-bottom:4px;"><div class="bar-fill ${p.fillClass}" style="width:${ttfrW}%"></div></div>
          <div class="bar-track" style="height:5px;"><div class="bar-fill" style="width:${totW}%; background:#a8a29e;"></div></div>
        </div>`;
    })
    .join('');
  return `
    <div class="chart-head">
      <h3>Speed &amp; Latency Comparison (Lower = Faster)</h3>
      <div class="muted">Top bar: TTFR • Bottom bar: Full run</div>
    </div>${rows}`;
}

function buildAccuracyRichnessChart(platStats) {
  const W = 760;
  const H = 175;
  const barH = 14;
  const groups = platStats
    .map((p, i) => {
      const y0 = 18 + i * 52;
      const wAcc = Math.max(4, (p.constraintAccuracyPct / 100) * 460);
      const wRich = Math.max(4, (p.dataRichnessPct / 100) * 460);
      return `
        <text x="10" y="${y0 + 13}" font-size="12" font-weight="700" fill="#111111">${esc(p.label)}</text>
        <rect x="200" y="${y0}" width="460" height="${barH}" rx="4" fill="#f1ece6"/>
        <rect x="200" y="${y0}" width="${wAcc}" height="${barH}" rx="4" fill="#ff3b30"/>
        <text x="670" y="${y0 + 11}" font-size="11" font-weight="700" fill="#111111">Acc ${p.constraintAccuracyPct}%</text>
        <rect x="200" y="${y0 + 19}" width="460" height="${barH}" rx="4" fill="#f1ece6"/>
        <rect x="200" y="${y0 + 19}" width="${wRich}" height="${barH}" rx="4" fill="#111111"/>
        <text x="670" y="${y0 + 30}" font-size="11" font-weight="700" fill="#57534e">Rich ${p.dataRichnessPct}%</text>
      `;
    })
    .join('');
  return `
    <div class="chart-head">
      <h3>Constraint Accuracy vs Structured Data Richness</h3>
      <div class="chart-legend">
        <span><span class="dot" style="background:#ff3b30"></span>Constraint Accuracy %</span>
        <span><span class="dot" style="background:#111111"></span>Data Richness %</span>
      </div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">${groups}</svg>`;
}

function renderBenchmarkCard(title, subtitle, platStats, sortFn, valueFn, widthFn) {
  const sorted = [...platStats].sort(sortFn);
  const rows = sorted
    .map(
      (p, idx) => `
      <div class="bar-row">
        <div class="bar-label"><span><strong>#${idx + 1}</strong> ${esc(p.label)}</span><strong>${esc(valueFn(p))}</strong></div>
        <div class="bar-track"><div class="bar-fill ${p.fillClass}" style="width:${Math.max(3, Math.min(100, widthFn(p)))}%"></div></div>
      </div>`
    )
    .join('');
  return `<div class="card"><h3>${esc(title)}</h3><div class="muted">${esc(subtitle)}</div>${rows}</div>`;
}

function comparePair(a, b) {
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
  const templatePath = path.join(path.dirname(new URL(import.meta.url).pathname), 'report-template.html');
  const template = fs.readFileSync(templatePath, 'utf8');

  const dirs = fs
    .readdirSync(resultsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const goalResults = [];
  for (const dir of dirs) {
    const resPath = path.join(resultsRoot, dir, 'results.json');
    if (fs.existsSync(resPath)) {
      goalResults.push(JSON.parse(fs.readFileSync(resPath, 'utf8')));
    }
  }

  if (goalResults.length === 0) {
    return null;
  }

  const platStats = PLATFORMS.map((p) => summarizePlatform(goalResults, p.key));
  const ranked = [...platStats].sort((a, b) => b.compositeScore - a.compositeScore);
  ranked.forEach((p, idx) => {
    p.rank = idx + 1;
  });

  const winner = ranked[0];
  const runnerUp = ranked[1];
  const trialsPerGoal = goalResults[0]?.trials || 3;

  const platformCards = ranked
    .map(
      (p) => `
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
      </div>`
    )
    .join('');

  const fiveBenchmarkCards = [
    renderBenchmarkCard('1. pass^3 (3-Run Consistency)', 'Probability all 3 trials PASS', platStats, (a, b) => b.passCubedPct - a.passCubedPct, (p) => `${p.passCubedPct}%`, (p) => p.passCubedPct),
    renderBenchmarkCard('2. Constraint Accuracy', 'Beds, acres, price, keywords', platStats, (a, b) => b.constraintAccuracyPct - a.constraintAccuracyPct, (p) => `${p.constraintAccuracyPct}%`, (p) => p.constraintAccuracyPct),
    renderBenchmarkCard('3. Evaluable Rate', '100% minus UNABLE rate', platStats, (a, b) => b.unblockedRatePct - a.unblockedRatePct, (p) => `${p.unblockedRatePct}%`, (p) => p.unblockedRatePct),
    renderBenchmarkCard('4. Data Richness', 'Price, beds, baths, lot, address, URL', platStats, (a, b) => b.dataRichnessPct - a.dataRichnessPct, (p) => `${p.dataRichnessPct}%`, (p) => p.dataRichnessPct),
    renderBenchmarkCard('5. Speed Score (TTFR)', 'Faster time-to-first-result ranks #1', platStats, (a, b) => a.avgTtfrMs - b.avgTtfrMs, (p) => `${p.avgTtfrMs} ms`, (p) => p.speedScore),
  ].join('');

  const pairwiseRows = [
    comparePair(ranked[0], ranked[1]),
    comparePair(ranked[1], ranked[2]),
    comparePair(ranked[0], ranked[2]),
  ].join('');

  const goalRows = goalResults
    .map((g) => {
      const platList = ['realtor', 'zillow', 'redfin']
        .map((k) => g.platforms?.[k])
        .filter(Boolean)
        .sort((a, b) => b.compositeScore - a.compositeScore);
      const rankSummary = platList.map((p, idx) => `#${idx + 1} ${p.label} (${p.compositeScore})`).join('<br>');
      const outcomesAll = ['realtor', 'zillow', 'redfin']
        .map((k) => g.platforms?.[k]?.outcome || '')
        .join(',');

      const cell = (k) => {
        const e = g.platforms?.[k];
        if (!e) return '—';
        const outcome = e.outcome || (e.passCubedPct >= 50 ? 'PASS' : e.unblockedRatePct === 0 ? 'UNABLE' : 'FAIL');
        const reason = e.runs?.find((r) => r.unableReason)?.unableReason;
        const humanHelped = e.runs?.some((r) => r.humanAssisted);
        const note = outcome === 'UNABLE' && reason ? ` • ${reason}` : humanHelped ? ' • Human-verified' : '';
        return `<span class="pill ${outcomeClass(outcome)}">${esc(outcome)}</span>
          <div class="muted">${e.passCount || 0}P / ${e.failCount || 0}F / ${e.unableCount || 0}U &bull; pass^3 ${e.passCubedPct}%<br>Score ${e.compositeScore} &bull; ${e.avgTtfrMs} ms${esc(note)}</div>`;
      };

      const shots = [];
      const detailCards = [];
      for (const pMeta of PLATFORMS) {
        const e = g.platforms?.[pMeta.key];
        const firstRun = e?.runs?.[0];
        const shot = e?.runs?.find((r) => r.screenshot)?.screenshot;
        if (shot) {
          shots.push(`<a href="${esc(g.goalId)}/${esc(shot)}" onclick="openShot('${esc(g.goalId)}/${esc(shot)}','${esc(g.goalId)} — ${esc(pMeta.label)}'); return false;">${esc(pMeta.key)}.png</a>`);
        }
        const checksHtml = (firstRun?.constraintChecks || [])
          .map((c) => `<span class="pill ${c.ok ? 'pill-pass' : 'pill-fail'}" style="margin-right:4px;">${esc(c.key)}=${esc(c.expected)} ${c.ok ? 'OK' : 'MISS'}</span>`)
          .join('');
        const imgHtml = shot
          ? `<img src="${esc(g.goalId)}/${esc(shot)}" alt="${esc(pMeta.label)}" onclick="openShot('${esc(g.goalId)}/${esc(shot)}','${esc(g.goalId)} — ${esc(pMeta.label)}')">`
          : `<div class="muted" style="margin-top:8px;">No screenshot captured</div>`;
        detailCards.push(`
          <div class="shot-card">
            <strong>${esc(pMeta.label)}</strong> <span class="pill ${outcomeClass(e?.outcome)}">${esc(e?.outcome || '—')}</span>
            <div class="muted" style="margin-top:4px;">Listings: ${firstRun?.listingsCount ?? 0} &bull; Acc: ${e?.constraintAccuracyPct ?? 0}%</div>
            <div class="muted" style="word-break:break-all; margin-top:4px;">URL: ${esc(firstRun?.landedUrl || e?.url || '')}</div>
            <div style="margin-top:6px;">${checksHtml}</div>
            ${imgHtml}
          </div>`);
      }
      shots.push(`<a href="${esc(g.goalId)}/results.json" target="_blank" onclick="event.stopPropagation();">json</a>`);

      const searchBlob = `${g.goalId} ${g.title} ${g.prompt || ''} ${JSON.stringify(g.constraints || {})}`;

      return `<tr class="goal-row" data-gid="${esc(g.goalId)}" data-outcomes="${esc(outcomesAll)}" data-search="${esc(searchBlob)}" onclick="toggleDetail('${esc(g.goalId)}')">
        <td><strong>${esc(g.goalId)}</strong><div class="muted">${esc(g.title)}</div><div class="muted" style="margin-top:3px;">Query: &ldquo;${esc(g.prompt || '')}&rdquo;</div></td>
        <td class="muted">${rankSummary}</td>
        <td>${cell('realtor')}</td>
        <td>${cell('zillow')}</td>
        <td>${cell('redfin')}</td>
        <td>
          <div class="thumbs">
            <button type="button" class="btn-link" onclick="event.stopPropagation(); toggleDetail('${esc(g.goalId)}')">Trace &amp; Shots</button>
            ${shots.join('')}
          </div>
        </td>
      </tr>
      <tr id="detail-${esc(g.goalId)}" class="detail-row">
        <td colspan="6">
          <div class="detail-box">
            <div><strong>Prompt sent to agents:</strong> ${esc(g.prompt || '')}</div>
            <div class="muted"><strong>Constraints:</strong> ${esc(JSON.stringify(g.constraints || {}))}</div>
            <div class="detail-grid">${detailCards.join('')}</div>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  const winnerSummary = `${winner.label} (#1) leads #2 ${runnerUp.label} by +${winner.compositeScore - runnerUp.compositeScore} composite points (${winner.passTotal} PASS / ${winner.failTotal} FAIL / ${winner.unableTotal} UNABLE vs ${runnerUp.passTotal} PASS / ${runnerUp.failTotal} FAIL / ${runnerUp.unableTotal} UNABLE).`;

  const html = template
    .replaceAll('{{TIMESTAMP}}', () => esc(new Date().toISOString()))
    .replaceAll('{{GOALS_COUNT}}', () => esc(goalResults.length))
    .replaceAll('{{TRIALS_PER_GOAL}}', () => esc(trialsPerGoal))
    .replaceAll('{{OVERALL_WINNER}}', () => esc(winner.label))
    .replaceAll('{{OVERALL_WINNER_SCORE}}', () => esc(winner.compositeScore))
    .replaceAll('{{WINNER_SUMMARY_TEXT}}', () => esc(winnerSummary))
    .replaceAll('{{PLATFORM_CARDS}}', () => platformCards)
    .replaceAll('{{PASS_K_CHART}}', () => buildPassKChart(platStats))
    .replaceAll('{{OUTCOME_MIX_CHART}}', () => buildOutcomeMixChart(platStats))
    .replaceAll('{{SPEED_LATENCY_CHART}}', () => buildSpeedLatencyChart(platStats))
    .replaceAll('{{ACCURACY_RICHNESS_CHART}}', () => buildAccuracyRichnessChart(platStats))
    .replaceAll('{{FIVE_BENCHMARK_CARDS}}', () => fiveBenchmarkCards)
    .replaceAll('{{PAIRWISE_ROWS}}', () => pairwiseRows)
    .replaceAll('{{GOAL_ROWS}}', () => goalRows);

  const reportPath = path.join(resultsRoot, 'report.html');
  const indexPath = path.join(resultsRoot, 'index.html');
  fs.writeFileSync(reportPath, html, 'utf8');
  fs.writeFileSync(indexPath, html, 'utf8');
  return reportPath;
}
