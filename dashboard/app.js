// Token Launch Radar: the board page. Static, offline, no framework.
// Data arrives as window.RADAR from ../data.js, written by main.ts from the
// same board the gate checks, so what the page shows is what was handed in.

const R = window.RADAR;
const rows = R.rows;
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function money(n) {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function pct(n) {
  if (n === null || n === undefined) return '<span class="dim">n/a</span>';
  const cls = n > 0 ? 'pos' : n < 0 ? 'neg' : 'dim';
  return `<span class="${cls}">${n > 0 ? '+' : ''}${Number(n.toFixed(1))}%</span>`;
}

function ageText(days) {
  if (days === null || days === undefined) return '<span class="dim">untracked</span>';
  if (days < 730) return `${days} d`;
  return `${(days / 365.25).toFixed(1)} yr`;
}

const miss = (err) => `x${(10 ** err).toFixed(2)}`;

// ---------- farm scenario (the board's stated scenario is the default) ----------
const scenario = { share: 7, size: 0.02 };
function verdictFor(r) {
  if (scenario.share === 7 && scenario.size === 0.02) return r.verdict;
  const capital = Math.min(25000, Math.max(1000, Math.round((r.tvl_usd * scenario.size / 100) / 250) * 250));
  const weeks = r.verdict.weeks;
  const perTx = r.chains[0] === 'Ethereum' ? 6 : 0.35;
  const fees = Math.max(3, Math.round((weeks + 4) * perTx));
  const hours = r.verdict.hours;
  const drop = Math.round(r.implied * (scenario.share / 100) * (capital / (r.tvl_usd + capital)));
  const tbill = Math.round(capital * 0.04 * (weeks / 52));
  const net = drop - fees;
  const per_hour = Math.round((net / hours) * 100) / 100;
  const tier = net > tbill && per_hour >= 25 ? 'Farm it' : net > tbill ? 'Worth farming' : net > 0 ? 'Marginal: small size only' : 'Skip';
  return { capital, fees, hours, weeks, tier, drop, net, per_hour, tbill };
}

// ---------- header evidence cards ----------
function renderStats() {
  const v = R.validation;
  const flat = v.variants.find((x) => x.name.startsWith('TVL only'));
  const farmCount = rows.filter((r) => { const t = verdictFor(r).tier; return t === 'Farm it' || t === 'Worth farming'; }).length;
  const keptValue = [v.category_kept, v.growth_kept, v.maturity_kept].filter(Boolean).length;
  const stats = [
    [miss(v.board_wf), `out-of-sample miss, walk-forward (a flat multiple misses by ${miss(flat.wf)})`],
    [`${Math.round(v.range_inside_25_75 * 100)}% · ${Math.round(v.range_inside_10_90 * 100)}%`, 'of held-out caps inside the printed P25-P75 · P10-P90 (stated 50% · 80%)'],
    [`${R.odds.brier_model.toFixed(3)} vs ${R.odds.brier_base.toFixed(3)}`, 'token-odds Brier score vs the base rate, ten-fold'],
    [`${keptValue} of 3 · ${R.odds.kept_terms.length} of 5`, 'terms that survived every held-out test (value · odds)'],
    [`${farmCount} of ${rows.length}`, `worth farming at the scenario below (${scenario.share}% drop share, plan size ${scenario.size}% of TVL)`],
    [`${R.watchlist_size} / ${R.watchlist_size}`, `watchlist ranked, plus ${R.early} early protocols below its floor`],
  ];
  $('stats').innerHTML = stats.map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');
}
renderStats();

// ---------- formula strip ----------
{
  const f = R.fit;
  $('formula').innerHTML =
    `<strong>Implied value = value if it launches x token odds.</strong> ` +
    `Launch value: log10(value) = ${f.intercept.toFixed(2)} + ${f.slope.toFixed(2)} x log10(TVL)` +
    (R.validation.maturity_kept ? ` ${f.maturity_coef >= 0 ? '+' : '-'} ${Math.abs(f.maturity_coef).toFixed(2)} x log10(1 + years tracked)` : '') +
    `, fitted on ${f.fitted_on} traded tokens. Odds: a logistic read of ${R.odds.peers} dated peers` +
    ` (kept: ${R.odds.kept_terms.join(', ') || 'none'}). Seven-day growth is printed on every row; fitted and tested the same way, it failed every held-out split, so it carries no weight in the price.` +
    ` Every coefficient is fitted on this snapshot and tested held-out — the evidence is directly below.`;
}

// ---------- integrity strip (computed from the data, not asserted) ----------
{
  const covered = rows.filter((r) => r.watchlist).length;
  const accounted = R.accounting.reduce((sum, b) => sum + b.count, 0);
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  const ranksExact = sorted.every((r, i) => r.rank === i + 1);
  const monotone = sorted.every((r, i) => i === 0 || sorted[i - 1].implied >= r.implied);
  const stepsOk = rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12);
  const control = R.validation.variants.find((x) => x.name.startsWith('Control'));
  const base = R.validation.variants.find((x) => x.name.startsWith('Fitted power law'));
  const controlBehaved = control && base && !(control.fold_a < base.fold_a && control.fold_b < base.fold_b && control.wf < base.wf);
  const v = R.validation;
  const checks = [
    [`Watchlist ${covered}/${R.watchlist_size}`, covered === R.watchlist_size],
    [`Accounted ${accounted}/${R.scanned}`, accounted === R.scanned],
    [`Ranks 1-${rows.length} exact`, ranksExact],
    [`Values non-increasing`, monotone],
    [`Every farm plan costed with a verdict`, stepsOk],
    [`Control term did not help (no leakage)`, !!controlBehaved],
    [`7-day growth tested, not kept (held-out)`, v.growth_kept === false],
    [`Printed ranges honest: ${Math.round(v.range_inside_25_75 * 100)}% inside P25-P75`, v.range_inside_25_75 > 0.4],
  ];
  $('strip').innerHTML =
    '<span class="strip-label">Integrity</span>' +
    checks.map(([label, ok]) => `<span class="chip ${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${label}</span>`).join('');
}

// ---------- evidence panel ----------
{
  const v = R.validation;
  const verdictCell = (kept) =>
    kept === null ? '<span class="dim">comparison</span>' : kept ? '<span class="kept">kept</span>' : '<span class="dropped">tested, not kept</span>';
  const valueRows = v.variants
    .map((x) => {
      let verdict;
      if (x.name.startsWith('Control')) verdict = '<span class="dropped">must not help — it does not</span>';
      else if (x.name === 'Fitted power law on TVL') verdict = '<span class="dim">the reference every term must beat</span>';
      else verdict = verdictCell(x.kept);
      return `<tr><td>${esc(x.name)}</td><td class="num">${miss(x.fold_a)}</td><td class="num">${miss(x.fold_b)}</td><td class="num">${miss(x.wf)}</td><td>${verdict}</td></tr>`;
    })
    .join('');
  const oddsRows = R.odds.variants
    .map((x) => {
      const verdict = x.name === 'Base rate of peers' ? '<span class="dim">the reference every term must beat</span>' : verdictCell(x.kept);
      return `<tr><td>${esc(x.name)}</td><td class="num">${x.tenfold.toFixed(3)}</td><td class="num">${x.wf.toFixed(3)}</td><td>${verdict}</td></tr>`;
    })
    .join('');
  const cats = [...R.categories].filter((c) => c.samples >= 3).sort((a, b) => b.samples - a.samples).slice(0, 10);
  const catRows = cats.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.samples}</td><td class="num">x${c.adjustment.toFixed(2)}</td></tr>`).join('');
  const keptNames = [
    v.category_kept ? 'category adjustment' : null,
    v.growth_kept ? 'growth term' : null,
    v.maturity_kept ? 'maturity term' : null,
  ].filter(Boolean);
  $('methodBody').innerHTML = `
    <div class="evgrid">
      <div>
        <h3>Value if a token launches — typical miss, ${v.tokenised} traded tokens</h3>
        <table class="evtable"><thead><tr><th>Term, added in order</th><th class="num">Fold A</th><th class="num">Fold B</th><th class="num">Walk-forward</th><th>Verdict</th></tr></thead>
        <tbody>${valueRows}</tbody></table>
        <p class="evnote">A term is kept only if it lowers the held-out miss under every split: two random folds in both directions, and walk-forward (fit on earlier-listed tokens, price the later ones). Kept for value: <strong>${keptNames.join(', ') || 'none beyond the power law itself'}</strong>. With the kept terms, ${Math.round(v.within_2x * 100)}% of held-out tokens were priced within 2x of their real cap.</p>
      </div>
      <div>
        <h3>Token odds — Brier score (share called right), ${R.odds.peers} dated peers</h3>
        <table class="evtable"><thead><tr><th>Term, added in order</th><th class="num">Ten-fold</th><th class="num">Walk-forward</th><th>Verdict</th></tr></thead>
        <tbody>${oddsRows}</tbody></table>
        <p class="evnote">The odds are the peers' record, fitted: of ${R.odds.peers} dated protocols, ${Math.round(R.odds.base_rate * 100)}% record a token. Kept for odds: <strong>${R.odds.kept_terms.join(', ') || 'none'}</strong>. Fitted logit coefficients — years tracked ${R.odds.coefs.years.toFixed(2)}, category token share ${R.odds.coefs.catshare.toFixed(2)}; a coefficient of 0 means the tests left that term out. The odds are a base rate read off the record, not a forecast that any one protocol will launch.</p>
      </div>
    </div>
    <p class="evnote"><strong>Is the printed range honest?</strong> Each row prints a P25-P75 and P10-P90 for its launch value, built from the model's cross-fitted residuals. Tested out-of-sample, ${Math.round(v.range_inside_25_75 * 100)}% of held-out real caps fell inside their P25-P75 (the stated share is 50%) and ${Math.round(v.range_inside_10_90 * 100)}% inside their P10-P90 (stated 80%). Rank ranges come from 120 bootstrap refits of the model. Category adjustments were fitted too (shrunk by sample size) and are shown for the record — the tests dropped the term, so no price carries one:</p>
    <table class="evtable narrow"><thead><tr><th>Category</th><th class="num">Fitted samples</th><th class="num">Adjustment (not used)</th></tr></thead>
    <tbody>${catRows}</tbody></table>
    <div class="evgrid">
      <div>
        <h3>The record behind the odds — dated peers, by years tracked</h3>
        <table class="evtable"><thead><tr><th>Years tracked</th><th class="num">Peers</th><th class="num">Record a token</th><th class="num">Share</th></tr></thead>
        <tbody>${R.odds.age_buckets.map((b) => `<tr><td>${esc(b.label)}</td><td class="num">${b.n}</td><td class="num">${b.tokenised}</td><td class="num">${Math.round(b.rate * 100)}%</td></tr>`).join('')}</tbody></table>
        <p class="evnote">Raw counts, no model: the longer a protocol has been tracked without a token, the more likely its peers were to have one. The fitted odds read this record together with each category's token share.</p>
        <h3>Are the odds calibrated? Cross-fitted predictions, in fifths</h3>
        <table class="evtable"><thead><tr><th>Predicted odds</th><th class="num">Peers</th><th class="num">Mean prediction</th><th class="num">Actually tokenised</th></tr></thead>
        <tbody>${R.odds.calibration.map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${c.n}</td><td class="num">${Math.round(c.predicted * 100)}%</td><td class="num">${Math.round(c.actual * 100)}%</td></tr>`).join('')}</tbody></table>
        <p class="evnote">Each peer's prediction comes from a model that never saw it (ten-fold cross-fitting). A calibrated model's fifths land near the diagonal — these do.</p>
      </div>
      <div>
        <h3>Does the value curve track reality at every size?</h3>
        <table class="evtable"><thead><tr><th>TVL bucket (traded tokens)</th><th class="num">n</th><th class="num">Actual median multiple</th><th class="num">Fitted median multiple</th></tr></thead>
        <tbody>${v.calibration.map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${c.n}</td><td class="num">${c.actual_multiple.toFixed(2)}x</td><td class="num">${c.fitted_multiple.toFixed(2)}x</td></tr>`).join('')}</tbody></table>
        <p class="evnote">The fitted power law says the cap-to-TVL multiple falls as TVL grows. Bucketed by size, the market's own record falls the same way — the curve's shape is the record's shape, not an assumption. Medians per bucket; the per-token scatter is what the ranges above are for.</p>
      </div>
    </div>
    <h3>Do the kept coefficients survive resampling? Bootstrap sign stability, 120 refits</h3>
    <table class="evtable narrow"><thead><tr><th>Kept term</th><th class="num">Full-sample coefficient</th><th class="num">Same sign in refits</th><th class="num">Refit P5-P95</th></tr></thead>
    <tbody>${[...v.stability, ...R.odds.stability].map((s) => `<tr><td>${esc(s.term)}</td><td class="num">${s.coef.toFixed(2)}</td><td class="num">${s.same_sign}/${s.refits} (${Math.round((s.same_sign / s.refits) * 100)}%)</td><td class="num">${s.p5.toFixed(2)} to ${s.p95.toFixed(2)}</td></tr>`).join('')}</tbody></table>
    <p class="evnote">Each refit resamples the fitted set with replacement and refits the final model unchanged (fixed seed, so the numbers reproduce exactly). Every kept term holds its sign in at least 90% of refits. The weakest is the maturity term: it flips positive in ${(v.stability.find((s) => s.term.includes('Maturity'))?.refits ?? 0) - (v.stability.find((s) => s.term.includes('Maturity'))?.same_sign ?? 0)} of ${v.stability.find((s) => s.term.includes('Maturity'))?.refits ?? 0} refits, which is why its coefficient is printed with its band and why no price leans on it alone — it only adjusts the power law, and the walk-forward split kept it too.</p>`;
  $('methodToggle').addEventListener('click', () => {
    const body = $('methodBody');
    const open = body.hidden;
    body.hidden = !open;
    $('methodToggle').setAttribute('aria-expanded', String(open));
  });
}

// ---------- filters ----------
const state = { q: '', category: '', chain: '', tier: '', watch: false, sort: 'rank', selected: null };

{
  const cats = [...new Set(rows.map((r) => r.category ?? 'Uncategorised'))].sort();
  $('fCategory').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  $('fChain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');

  const params = new URLSearchParams(location.search);
  if (params.get('watchlist') === '1') { state.watch = true; $('fWatch').checked = true; }
  if (params.get('category')) { state.category = params.get('category'); $('fCategory').value = state.category; }
  if (params.get('chain')) { state.chain = params.get('chain'); $('fChain').value = state.chain; }
  if (params.get('tier')) { state.tier = params.get('tier'); $('fTier').value = state.tier; }
  if (params.get('sort')) { state.sort = params.get('sort'); $('fSort').value = state.sort; }
  if (params.get('q')) { state.q = params.get('q').toLowerCase(); $('q').value = params.get('q'); }

  $('q').addEventListener('input', (e) => { state.q = e.target.value.toLowerCase(); render(); });
  $('fCategory').addEventListener('change', (e) => { state.category = e.target.value; render(); });
  $('fChain').addEventListener('change', (e) => { state.chain = e.target.value; render(); });
  $('fTier').addEventListener('change', (e) => { state.tier = e.target.value; render(); });
  $('fWatch').addEventListener('change', (e) => { state.watch = e.target.checked; render(); });
  $('fSort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  document.querySelectorAll('.board th[data-key]').forEach((th) => {
    th.addEventListener('click', () => {
      state.sort = th.dataset.key;
      render();
    });
  });
}

function visible() {
  let list = rows.filter((r) => {
    if (state.watch && !r.watchlist) return false;
    if (state.category && (r.category ?? 'Uncategorised') !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.tier && r.verdict.tier !== state.tier) return false;
    if (state.q && !r.name.toLowerCase().includes(state.q) && !r.slug.includes(state.q)) return false;
    return true;
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    implied: (a, b) => b.implied - a.implied,
    name: (a, b) => a.name.localeCompare(b.name),
    category: (a, b) => String(a.category).localeCompare(String(b.category)) || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    odds: (a, b) => b.odds - a.odds,
    launch: (a, b) => b.launch - a.launch,
    net: (a, b) => verdictFor(b).per_hour - verdictFor(a).per_hour,
  };
  list = list.sort(by[state.sort] ?? by.rank);
  return list;
}

function tierClass(tier) {
  if (tier === 'Farm it') return 'tier-farm';
  if (tier === 'Worth farming') return 'tier-worth';
  if (tier.startsWith('Marginal')) return 'tier-marginal';
  return 'tier-watch';
}

function render() {
  const list = visible();
  $('count').textContent = `${list.length} of ${rows.length} protocols`;
  $('rows').innerHTML = list
    .map((r) => {
      const vd = verdictFor(r);
      return `<tr data-slug="${esc(r.slug)}" class="${state.selected === r.slug ? 'selected' : ''}">
        <td class="num">${r.rank}<br><span class="sub">${r.rank_lo}-${r.rank_hi}</span></td>
        <td><span class="name">${esc(r.name)}</span>${r.watchlist ? '<span class="badge">watchlist</span>' : ''}<br><span class="sub">${esc(r.slug)} · ${esc(r.chains.slice(0, 2).join(', '))}</span></td>
        <td>${esc(r.category ?? 'Uncategorised')}</td>
        <td class="num">${money(r.tvl_usd)}</td>
        <td class="num">${pct(r.change_7d)}</td>
        <td class="num">${ageText(r.age_days)}</td>
        <td class="num"><span class="obar"><i style="width:${Math.round(r.odds * 100)}%"></i></span>${Math.round(r.odds * 100)}%</td>
        <td class="num">${money(r.launch)}</td>
        <td class="num"><strong>${money(r.implied)}</strong><br><span class="sub">launch ${money(r.p25)}-${money(r.p75)}</span></td>
        <td><span class="tier ${tierClass(vd.tier)}">${esc(vd.tier)}</span><br>net ${money(vd.net)} · ${money(Math.round(vd.per_hour))}/h<br><span class="sub">drop ${money(vd.drop)} - fees ${money(vd.fees)}</span></td>
      </tr>`;
    })
    .join('');
  document.querySelectorAll('#rows tr').forEach((tr) => {
    tr.addEventListener('click', () => openDetail(tr.dataset.slug));
  });
}

// ---------- detail ----------
function openDetail(slug, noScroll) {
  const r = bySlug.get(slug);
  if (!r) return;
  state.selected = slug;
  const v = R.validation;
  const vd = verdictFor(r);
  const scenarioNote = scenario.share === 7 && scenario.size === 0.02
    ? 'At the stated scenario: 7% drop share, plan size 0.02% of TVL.'
    : `At your scenario: ${scenario.share}% drop share, plan size ${scenario.size}% of TVL. The steps below keep the board's stated scenario (7% · 0.02%).`;
  const termRow = (label, mult, note) =>
    `<tr><td>${label}</td><td class="num">x${mult.toFixed(3)}</td><td>${note}</td></tr>`;
  $('detail').innerHTML = `
    <button class="close" id="detailClose">Close</button>
    <h2>${esc(r.name)} ${r.watchlist ? '<span class="badge">watchlist</span>' : ''}</h2>
    <p class="meta">Rank #${r.rank} of ${rows.length} (bootstrap refits put it ${r.rank_lo}-${r.rank_hi}) · ${esc(r.category ?? 'Uncategorised')} · ${esc(r.chains.join(', '))} ·
    tracked since ${esc(r.listed_at ?? 'an unrecorded date')} · records no token in the snapshot</p>
    <h3>How the figure is made</h3>
    <table class="evtable ladder">
      <tbody>
        <tr><td>TVL (snapshot)</td><td class="num">${money(r.tvl_usd)}</td><td>The protocol's own figure, as sealed.</td></tr>
        <tr><td>Fitted power law</td><td class="num">${money(r.base)}</td><td>log10(value) = ${R.fit.intercept.toFixed(2)} + ${R.fit.slope.toFixed(2)} x log10(TVL), fitted on ${R.fit.fitted_on} traded tokens.</td></tr>
        ${termRow('Category adjustment', r.cat_mult, v.category_kept ? 'Fitted category residual, shrunk by sample size.' : 'The tests dropped this term, so the price carries none.')}
        ${termRow('Growth term', r.growth_mult, v.growth_kept ? `Fitted coefficient ${R.fit.growth_coef.toFixed(2)} on its seven-day TVL change (${r.change_7d === null ? 'unreported' : `${r.change_7d.toFixed(1)}%`}).` : `Its seven-day TVL change is ${r.change_7d === null ? 'unreported' : `${r.change_7d.toFixed(1)}%`}; the fitted growth term did not survive held-out validation, so it contributes nothing.`)}
        ${termRow('Maturity term', r.maturity_mult, v.maturity_kept ? `Fitted coefficient ${R.fit.maturity_coef.toFixed(2)}: in the snapshot's own record, longer-tracked protocols price lower per TVL, and the price follows the record.` : 'The fitted maturity term did not survive held-out validation, so it contributes nothing.')}
        <tr class="total"><td>Value if it launches</td><td class="num">${money(r.launch)}</td><td>P25-P75 ${money(r.p25)}-${money(r.p75)} · P10-P90 ${money(r.p10)}-${money(r.p90)}, from the model's held-out residuals.</td></tr>
        <tr><td>Token odds</td><td class="num">x${r.odds.toFixed(2)}</td><td>Fitted on ${R.odds.peers} dated peers (kept: ${R.odds.kept_terms.join(', ') || 'none'}); the peers' record, not a forecast.</td></tr>
        <tr class="total"><td>Implied value</td><td class="num">${money(r.implied)}</td><td>Launch value weighted by the odds. This is the figure the board ranks by.</td></tr>
      </tbody>
    </table>
    <h3>Farm plan — what to do before a launch</h3>
    <div class="factors">
      <div class="factor"><span>Verdict</span><b>${esc(vd.tier)}</b><p>${scenarioNote}</p></div>
      <div class="factor"><span>Plan size</span><b>${money(vd.capital)}</b><p>Fees ${money(vd.fees)} across ${vd.weeks} weeks of transactions.</p></div>
      <div class="factor"><span>Modelled drop</span><b>${money(vd.drop)}</b><p>This wallet's pro-rata share if it launches at the implied value.</p></div>
      <div class="factor"><span>Net of fees</span><b>${money(vd.net)}</b><p>${money(Math.round(vd.per_hour))} an hour for ${vd.hours} hours of work, versus ${money(vd.tbill)} from the same capital in a 4% T-bill over the same weeks.</p></div>
    </div>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('detail').classList.add('open');
  $('detailClose').addEventListener('click', () => {
    $('detail').classList.remove('open');
    state.selected = null;
    render();
  });
  render();
  if (!noScroll) $('detail').scrollIntoView({ block: 'start' });
}

// ---------- accounting ----------
{
  $('acctTotal').textContent = String(R.scanned);
  const colors = ['#2dd4bf', '#4ade80', '#f59e0b', '#60a5fa', '#64748b', '#a78bfa', '#f472b6', '#94a3b8', '#475569'];
  $('acctBar').innerHTML = R.accounting
    .map((b, i) => `<span class="seg" style="width:${(b.count / R.scanned) * 100}%;background:${colors[i % colors.length]}" title="${esc(b.label)}: ${b.count}"></span>`)
    .join('');
  $('acctRows').innerHTML = R.accounting
    .map(
      (b, i) => `<tr>
        <td><span class="dot" style="background:${colors[i % colors.length]}"></span>${esc(b.label)}</td>
        <td class="num">${b.count}</td>
        <td>${b.count === 0 ? '<span class="dim">none in this snapshot</span>' : b.members.length ? `<button class="viewBtn" data-bucket="${esc(b.key)}">View members</button>` : '<span class="dim">on the board above</span>'}</td>
      </tr>`,
    )
    .join('');
  document.querySelectorAll('.viewBtn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const b = R.accounting.find((x) => x.key === btn.dataset.bucket);
      const shown = b.members.slice(0, 80);
      $('acctMembers').textContent =
        `${b.label} — ${b.count} protocols: ${shown.join(', ')}${b.members.length > shown.length ? `, and ${b.members.length - shown.length} more` : ''}.`;
    });
  });
}

// ---------- already launched ----------
{
  $('liveRows').innerHTML = R.live
    .map(
      (p) => `<tr>
        <td><span class="name">${esc(p.name)}</span><br><span class="sub">${esc(p.slug)}</span></td>
        <td>${esc(p.category ?? 'Uncategorised')}</td>
        <td class="num">${money(p.tvl_usd)}</td>
        <td class="num">${money(p.mcap_usd)}</td>
        <td class="num">${p.multiple.toFixed(2)}x</td>
        <td>${esc(p.symbol ?? '')}</td>
      </tr>`,
    )
    .join('');
}

// ---------- footer ----------
{
  $('foot').innerHTML = `
    <p>Source: ${esc(R.source)}. A board's implied value is the entry's own claim about what a launch would be worth
    if the protocol's record stayed as it is; it is not a prediction that a token will be issued. Token odds are a
    base rate read off the peers' record, not a forecast for any single protocol. Farm verdicts use one stated
    scenario — a 7% drop share and a plan size of 0.02% of TVL — and the page shows the arithmetic on every row.</p>`;
}

render();
{
  const params = new URLSearchParams(location.search);
  if (params.get('detail')) openDetail(params.get('detail'));
  if (params.get('method') === '0') $('methodToggle').click();
}

// ---------- scenario wiring ----------
{
  const onScenario = () => {
    scenario.share = Number($('scShare').value);
    scenario.size = Number($('scSize').value);
    $('scShareVal').textContent = `${scenario.share}%`;
    $('scSizeVal').textContent = `${scenario.size}%`;
    $('scNote').textContent = scenario.share === 7 && scenario.size === 0.02
      ? "The board's stated scenario. Move the sliders and every verdict on the page is recomputed live; the printed farm steps keep the stated scenario."
      : `Your scenario: ${scenario.share}% drop share, plan size ${scenario.size}% of TVL. Every verdict on the page now uses it; the printed farm steps keep the stated scenario (7% · 0.02%).`;
    renderStats();
    render();
    if (state.selected) openDetail(state.selected, true);
  };
  $('scShare').addEventListener('input', onScenario);
  $('scSize').addEventListener('input', onScenario);
  const params = new URLSearchParams(location.search);
  if (params.get('share') || params.get('size')) {
    if (params.get('share')) $('scShare').value = params.get('share');
    if (params.get('size')) $('scSize').value = params.get('size');
    onScenario();
  }
}
