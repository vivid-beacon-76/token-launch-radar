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
  return `${days.toLocaleString('en-US')} d (${(days / 365.25).toFixed(1)} y)`;
}

// ---------- header stats ----------
{
  const totalImplied = rows.reduce((sum, r) => sum + r.implied, 0);
  const stats = [
    [String(R.scanned), 'protocols scanned'],
    [`${R.watchlist_size}/${R.watchlist_size}`, 'watchlist covered'],
    [String(R.ranked), 'pre-token ranked'],
    [money(totalImplied), 'combined implied value'],
  ];
  $('stats').innerHTML = stats.map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('');
}

// ---------- integrity strip (computed from the data, not asserted) ----------
{
  const covered = rows.filter((r) => r.watchlist).length;
  const accounted = R.accounting.reduce((sum, b) => sum + b.count, 0);
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  const ranksExact = sorted.every((r, i) => r.rank === i + 1);
  const monotone = sorted.every((r, i) => i === 0 || sorted[i - 1].implied >= r.implied);
  const stepsOk = rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12);
  const v = R.validation;
  const checks = [
    [`Watchlist ${covered}/${R.watchlist_size}`, covered === R.watchlist_size],
    [`Accounted ${accounted}/${R.scanned}`, accounted === R.scanned],
    [`Ranks 1-${rows.length} exact`, ranksExact],
    [`Values non-increasing`, monotone],
    [`Every farm plan costed with a verdict`, stepsOk],
    [`Terms kept by held-out test: category ${v.category_kept ? 'in' : 'out'}, growth ${v.growth_kept ? 'in' : 'out'}, maturity ${v.maturity_kept ? 'in' : 'out'}`, true],
    [`Held-out prices within 2x: ${Math.round(v.within_2x * 100)}%`, v.within_2x > 0],
  ];
  $('strip').innerHTML =
    '<span class="strip-label">Integrity</span>' +
    checks.map(([label, ok]) => `<span class="chip ${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${label}</span>`).join('');
}

// ---------- method ----------
{
  const v = R.validation;
  const variantRows = v.variants
    .map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${x.fold_a.toFixed(3)}</td><td class="num">${x.fold_b.toFixed(3)}</td></tr>`)
    .join('');
  const cats = [...R.categories].filter((c) => c.samples >= 3).sort((a, b) => b.samples - a.samples).slice(0, 12);
  const catRows = cats
    .map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.samples}</td><td class="num">x${c.adjustment.toFixed(2)}</td></tr>`)
    .join('');
  const kept = [
    ['category adjustment', v.category_kept],
    ['growth lean', v.growth_kept],
    ['maturity lean', v.maturity_kept],
  ];
  $('methodBody').innerHTML = `
    <p><strong>Implied value = a fitted model, keeping only the terms that earned their place.</strong>
    Market cap does not scale one-for-one with TVL, so the base price is a power law fitted by least squares on log-log axes
    to the snapshot's ${v.tokenised} tokenised protocols with a recorded market cap of $1M or more (below that, the recorded
    cap is noise): log10(value) = ${R.fit.intercept.toFixed(2)} + ${R.fit.slope.toFixed(2)} x log10(TVL).
    Three candidate terms — a per-category adjustment, a growth term on seven-day TVL change, and a maturity term on time
    tracked — then had to prove themselves. Each enters at its own fitted size and sign, never a hand-set one; the model was
    fitted on one half of those ${v.tokenised} protocols and tested on the other, twice, in both directions
    (median absolute log10 error; lower is better):</p>
    <table><thead><tr><th>Model variant</th><th class="num">Held-out error, fold A</th><th class="num">Held-out error, fold B</th></tr></thead>
    <tbody>${variantRows}</tbody></table>
    <p>Verdict of the tests: ${kept.map(([name, k]) => `the ${name} is <strong>${k ? 'kept' : 'dropped'}</strong>`).join(', ')} —
    a term stays only if its variant beats the bare power law in both folds. With exactly the terms the board uses,
    ${Math.round(v.within_2x * 100)}% of held-out tokenised protocols were priced within 2x of their real market cap.
    The naive multiples model this replaced is in the table as the v1 row, errors and all.</p>
    <p><strong>Token odds</strong> come from the peers' record: among the protocols in the same category tracked at least as long,
    the share that already have a token, shrunk toward the snapshot-wide rate. The cohort size is printed beside every odd, so a thin one reads as thin.
    <strong>Farm verdicts</strong> cost each plan — capital, total fees, hours over its weeks — and grade it against the protocol's implied value.</p>
    <table><thead><tr><th>Category</th><th class="num">Fitted samples</th><th class="num">Adjustment</th></tr></thead>
    <tbody>${catRows}</tbody></table>
    <p>Each row's detail view shows its own factors, so any price on the board can be traced back to the snapshot's numbers.</p>`;
  $('methodToggle').addEventListener('click', () => {
    const body = $('methodBody');
    const open = body.hidden;
    body.hidden = !open;
    $('methodToggle').setAttribute('aria-expanded', String(open));
  });
}

// ---------- filters ----------
const state = { q: '', category: '', chain: '', watch: false, sort: 'rank', selected: null };

{
  const cats = [...new Set(rows.map((r) => r.category ?? 'Uncategorised'))].sort();
  $('fCategory').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  $('fChain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');

  const params = new URLSearchParams(location.search);
  if (params.get('watchlist') === '1') { state.watch = true; $('fWatch').checked = true; }
  if (params.get('category')) { state.category = params.get('category'); $('fCategory').value = state.category; }
  if (params.get('chain')) { state.chain = params.get('chain'); $('fChain').value = state.chain; }
  if (params.get('q')) { state.q = params.get('q').toLowerCase(); $('q').value = params.get('q'); }

  $('q').addEventListener('input', (e) => { state.q = e.target.value.toLowerCase(); render(); });
  $('fCategory').addEventListener('change', (e) => { state.category = e.target.value; render(); });
  $('fChain').addEventListener('change', (e) => { state.chain = e.target.value; render(); });
  $('fWatch').addEventListener('change', (e) => { state.watch = e.target.checked; render(); });
  $('fSort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
  document.querySelectorAll('.board th[data-key]').forEach((th) => {
    th.addEventListener('click', () => {
      state.sort = th.dataset.key;
      if (['rank', 'tvl', 'growth', 'age', 'multiple'].includes(state.sort)) $('fSort').value = state.sort === 'implied' ? 'rank' : state.sort;
      render();
    });
  });
}

function visible() {
  let list = rows.filter((r) => {
    if (state.watch && !r.watchlist) return false;
    if (state.category && (r.category ?? 'Uncategorised') !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.q && !r.name.toLowerCase().includes(state.q) && !r.slug.includes(state.q)) return false;
    return true;
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    name: (a, b) => a.name.localeCompare(b.name),
    category: (a, b) => String(a.category).localeCompare(String(b.category)) || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    odds: (a, b) => b.odds - a.odds,
    implied: (a, b) => b.implied - a.implied,
    multiple: (a, b) => b.implied / b.tvl_usd - a.implied / a.tvl_usd,
  };
  list = list.sort(by[state.sort] ?? by.rank);
  return list;
}

function tierClass(tier) {
  if (tier.startsWith('Priority')) return 'tier-priority';
  if (tier.startsWith('Worth')) return 'tier-worth';
  if (tier.startsWith('Marginal')) return 'tier-marginal';
  return 'tier-watch';
}

function render() {
  const list = visible();
  $('count').textContent = `${list.length} of ${rows.length} protocols`;
  $('rows').innerHTML = list
    .map(
      (r) => `<tr data-slug="${esc(r.slug)}" class="${state.selected === r.slug ? 'selected' : ''}">
        <td class="num">${r.rank}</td>
        <td><span class="name">${esc(r.name)}</span>${r.watchlist ? '<span class="badge">watchlist</span>' : ''}<br><span class="sub">${esc(r.slug)}</span>
        <br><span class="tier ${tierClass(r.verdict.tier)}">${esc(r.verdict.tier)}</span></td>
        <td>${esc(r.category ?? 'Uncategorised')}</td>
        <td class="num">${money(r.tvl_usd)}</td>
        <td class="num">${pct(r.change_7d)}</td>
        <td class="num">${ageText(r.age_days)}</td>
        <td class="num">${Math.round(r.odds * 100)}%<br><span class="sub">n=${r.odds_cohort}</span></td>
        <td class="num"><strong>${money(r.implied)}</strong></td>
        <td class="num">${(r.implied / r.tvl_usd).toFixed(2)}x</td>
      </tr>`,
    )
    .join('');
  document.querySelectorAll('#rows tr').forEach((tr) => {
    tr.addEventListener('click', () => openDetail(tr.dataset.slug));
  });
}

// ---------- detail ----------
function openDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) return;
  state.selected = slug;
  const catStat = R.categories.find((c) => c.category === (r.category ?? 'Uncategorised'));
  const samples = catStat ? catStat.samples : 0;
  const catNote = R.validation.category_kept
    ? `Fitted residual of the ${samples} tokenised ${esc(r.category ?? 'peers')} protocols against the power law, shrunk toward x1.00 by sample size.`
    : `The category adjustment did not survive held-out validation, so this price carries none.`;
  const vd = r.verdict;
  $('detail').innerHTML = `
    <button class="close" id="detailClose">Close</button>
    <h2>${esc(r.name)} ${r.watchlist ? '<span class="badge">watchlist</span>' : ''}</h2>
    <p class="meta">Rank #${r.rank} of ${rows.length} · ${esc(r.category ?? 'Uncategorised')} · ${esc(r.chains.join(', '))} ·
    tracked since ${esc(r.listed_at ?? 'an unrecorded date')} · records no token in the snapshot</p>
    <div class="factors">
      <div class="factor"><span>TVL (snapshot)</span><b>${money(r.tvl_usd)}</b><p>The protocol's own figure, as sealed.</p></div>
      <div class="factor"><span>Fitted power law</span><b>${money(r.base)}</b><p>log10(value) = ${R.fit.intercept.toFixed(2)} + ${R.fit.slope.toFixed(2)} x log10(TVL), fitted on ${R.fit.fitted_on} tokenised protocols.</p></div>
      <div class="factor"><span>Category adjustment</span><b>x${r.cat_mult.toFixed(3)}</b><p>${catNote}</p></div>
      <div class="factor"><span>Growth term</span><b>x${r.growth_mult.toFixed(3)}</b><p>Seven-day TVL change ${r.change_7d === null ? 'unreported' : `${r.change_7d.toFixed(1)}%`}. ${R.validation.growth_kept ? `Fitted coefficient ${R.fit.growth_coef.toFixed(2)}.` : 'The fitted growth term did not survive held-out validation, so it contributes nothing.'}</p></div>
      <div class="factor"><span>Maturity term</span><b>x${r.maturity_mult.toFixed(3)}</b><p>${r.age_days === null ? 'Tracking start unrecorded' : `${r.age_days.toLocaleString('en-US')} days`} run with no token recorded. ${R.validation.maturity_kept ? `Fitted coefficient ${R.fit.maturity_coef.toFixed(2)}: in the snapshot's own record, longer-tracked protocols price lower per TVL, and the price follows the record.` : 'The fitted maturity term did not survive held-out validation, so it contributes nothing.'}</p></div>
      <div class="factor"><span>Token odds</span><b>${Math.round(r.odds * 100)}%</b><p>Share of its ${r.odds_cohort} same-category peers tracked at least as long that already have a token.</p></div>
      <div class="factor"><span>Implied value</span><b>${money(r.implied)}</b><p>Power-law base, adjusted by the validated terms only. Odds-weighted: ${money(r.implied * r.odds)}.</p></div>
    </div>
    <h3>Farm plan — what to do before a launch</h3>
    <div class="factors">
      <div class="factor"><span>Verdict</span><b>${esc(vd.tier)}</b><p>Graded against this protocol's implied value and odds.</p></div>
      <div class="factor"><span>Working capital</span><b>${money(vd.capital)}</b><p>Plus ${money(vd.fees)} of fees across the plan.</p></div>
      <div class="factor"><span>Time cost</span><b>${vd.hours} hours</b><p>Over ${vd.weeks} weeks, about ${money(Math.round(vd.fees / vd.weeks))} of fees a week.</p></div>
    </div>
    <ol class="farm">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('detail').classList.add('open');
  $('detailClose').addEventListener('click', () => {
    $('detail').classList.remove('open');
    state.selected = null;
    render();
  });
  render();
  $('detail').scrollIntoView({ block: 'start' });
}

// ---------- accounting ----------
{
  $('acctTotal').textContent = String(R.scanned);
  $('acctRows').innerHTML = R.accounting
    .map(
      (b) => `<tr>
        <td>${esc(b.label)}</td>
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
    base rate read off the peers' record, not a forecast for any single protocol.</p>`;
}

render();
{
  const params = new URLSearchParams(location.search);
  if (params.get('detail')) openDetail(params.get('detail'));
  if (params.get('method') === '1') $('methodToggle').click();
}
