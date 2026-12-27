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
  { key: 'realtor', label: 'Realtor.com (Real Assist)', fillClass: 'fill-realtor' },
  { key: 'zillow', label: 'Zillow', fillClass: 'fill-zillow' },
  { key: 'redfin', label: 'Redfin', fillClass: 'fill-redfin' },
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
  return {
    key: platKey,
    label: meta.label,
    fillClass: meta.fillClass,
    passTotal: sum(entries.map((e) => e.passCount || 0)),
    failTotal: sum(entries.map((e) => e.failCount || 0)),
    unableTotal: sum(entries.map((e) => e.unableCount || 0)),
    passCubedPct: Math.round(avg(entries.map((e) => e.passCubedPct || 0))),
    passAt1Pct: Math.round(avg(entries.map((e) => e.passAt1Pct || 0))),
    constraintAccuracyPct: Math.round(avg(entries.map((e) => e.constraintAccuracyPct || 0))),
    unblockedRatePct: Math.round(avg(entries.map((e) => e.unblockedRatePct || 0))),
    dataRichnessPct: Math.round(avg(entries.map((e) => e.dataRichnessPct || 0))),
    avgTtfrMs: Math.round(avg(entries.map((e) => e.avgTtfrMs || 0))),
    avgLatencyMs: Math.round(avg(entries.map((e) => e.avgLatencyMs || 0))),
    speedScore: Math.round(avg(entries.map((e) => e.speedScore || 0))),
    compositeScore: Math.round(avg(entries.map((e) => e.compositeScore || 0))),
  };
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
      for (const k of ['realtor', 'zillow', 'redfin']) {
        const firstShot = g.platforms?.[k]?.runs?.find((r) => r.screenshot)?.screenshot;
        if (firstShot) {
          shots.push(`<a href="${esc(g.goalId)}/${esc(firstShot)}" target="_blank">${esc(k)}.png</a>`);
        }
      }
      shots.push(`<a href="${esc(g.goalId)}/results.json" target="_blank">results.json</a>`);

      return `<tr>
        <td><strong>${esc(g.goalId)}</strong><div class="muted">${esc(g.title)}</div></td>
        <td class="muted">${rankSummary}</td>
        <td>${cell('realtor')}</td>
        <td>${cell('zillow')}</td>
        <td>${cell('redfin')}</td>
        <td><div class="thumbs">${shots.join('')}</div></td>
      </tr>`;
    })
    .join('');

  const winnerSummary = `${winner.label} (#1) leads #2 ${runnerUp.label} by +${winner.compositeScore - runnerUp.compositeScore} composite points (${winner.passTotal} PASS / ${winner.failTotal} FAIL / ${winner.unableTotal} UNABLE vs ${runnerUp.passTotal} PASS / ${runnerUp.failTotal} FAIL / ${runnerUp.unableTotal} UNABLE).`;

  const html = template
    .replaceAll('{{TIMESTAMP}}', esc(new Date().toISOString()))
    .replaceAll('{{GOALS_COUNT}}', esc(goalResults.length))
    .replaceAll('{{TRIALS_PER_GOAL}}', esc(trialsPerGoal))
    .replaceAll('{{OVERALL_WINNER}}', esc(winner.label))
    .replaceAll('{{OVERALL_WINNER_SCORE}}', esc(winner.compositeScore))
    .replaceAll('{{WINNER_SUMMARY_TEXT}}', esc(winnerSummary))
    .replaceAll('{{PLATFORM_CARDS}}', platformCards)
    .replaceAll('{{FIVE_BENCHMARK_CARDS}}', fiveBenchmarkCards)
    .replaceAll('{{PAIRWISE_ROWS}}', pairwiseRows)
    .replaceAll('{{GOAL_ROWS}}', goalRows);

  const reportPath = path.join(resultsRoot, 'report.html');
  const indexPath = path.join(resultsRoot, 'index.html');
  fs.writeFileSync(reportPath, html, 'utf8');
  fs.writeFileSync(indexPath, html, 'utf8');
  return reportPath;
}
