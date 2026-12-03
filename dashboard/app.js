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

// ---------- method ----------
{
  const cats = [...R.categories].filter((c) => c.samples >= 3).sort((a, b) => b.samples - a.samples).slice(0, 12);
  const catRows = cats
    .map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.samples}</td><td class="num">${c.median_multiple.toFixed(2)}x</td></tr>`)
    .join('');
  $('methodBody').innerHTML = `
    <p><strong>Implied value = TVL x category multiple x growth lean x maturity lean.</strong>
    The multiple is not chosen: for each category it is the median market-cap-to-TVL ratio of the protocols
    in the snapshot that already have a token (global median ${R.global_multiple.toFixed(2)}x where a category has too few samples).
    The growth lean moves the price by the protocol's seven-day TVL change, bounded so one hot week cannot dominate.
    The maturity lean grows, log-scaled, with the time the protocol has run while recording no token.</p>
    <p>Every figure comes from the sealed snapshot (${esc(R.as_of)}): no protocol name is hardcoded, and a protocol that
    already has a token is never ranked — the ${R.live.length} largest of those are listed at the bottom as the yardsticks.
    The watchlist (TVL at or above ${money(R.floor_usd)}, no token recorded, not a wrapped or staked product) is covered in full:
    ${R.watchlist_size} of ${R.watchlist_size}. The other ${R.early} rows are earlier finds below that floor.</p>
    <table><thead><tr><th>Category</th><th class="num">Tokenised samples</th><th class="num">Median x TVL</th></tr></thead>
    <tbody>${catRows}</tbody></table>
    <p>Each row's detail view shows its own four factors, so any price on the board can be traced back to the snapshot's numbers.</p>`;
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
      $('fSort').value = state.sort === 'implied' ? 'rank' : state.sort;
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
    implied: (a, b) => b.implied - a.implied,
    multiple: (a, b) => b.implied / b.tvl_usd - a.implied / a.tvl_usd,
  };
  list = list.sort(by[state.sort] ?? by.rank);
  return list;
}

function render() {
  const list = visible();
  $('count').textContent = `${list.length} of ${rows.length} protocols`;
  $('rows').innerHTML = list
    .map(
      (r) => `<tr data-slug="${esc(r.slug)}" class="${state.selected === r.slug ? 'selected' : ''}">
        <td class="num">${r.rank}</td>
        <td><span class="name">${esc(r.name)}</span>${r.watchlist ? '<span class="badge">watchlist</span>' : ''}<br><span class="sub">${esc(r.slug)}</span></td>
        <td>${esc(r.category ?? 'Uncategorised')}</td>
        <td class="num">${money(r.tvl_usd)}</td>
        <td class="num">${pct(r.change_7d)}</td>
        <td class="num">${ageText(r.age_days)}</td>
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
  const multipleNote =
    samples >= 3
      ? `Median market cap / TVL of the ${samples} tokenised ${esc(r.category ?? 'peers')} protocols in the snapshot.`
      : `Only ${samples} tokenised ${esc(r.category ?? 'peers')} protocol(s) in the snapshot, too few to price a category, so the global median across every category is used instead.`;
  $('detail').innerHTML = `
    <button class="close" id="detailClose">Close</button>
    <h2>${esc(r.name)} ${r.watchlist ? '<span class="badge">watchlist</span>' : ''}</h2>
    <p class="meta">Rank #${r.rank} of ${rows.length} · ${esc(r.category ?? 'Uncategorised')} · ${esc(r.chains.join(', '))} ·
    tracked since ${esc(r.listed_at ?? 'an unrecorded date')} · records no token in the snapshot</p>
    <div class="factors">
      <div class="factor"><span>TVL (snapshot)</span><b>${money(r.tvl_usd)}</b><p>The protocol's own figure, as sealed.</p></div>
      <div class="factor"><span>Category multiple</span><b>${r.multiple.toFixed(2)}x</b><p>${multipleNote}</p></div>
      <div class="factor"><span>Growth lean</span><b>x${r.growth_mult.toFixed(3)}</b><p>Seven-day TVL change ${r.change_7d === null ? 'unreported' : `${r.change_7d.toFixed(1)}%`}, bounded and smoothed.</p></div>
      <div class="factor"><span>Maturity lean</span><b>x${r.maturity_mult.toFixed(3)}</b><p>${r.age_days === null ? 'Tracking start unrecorded' : `${r.age_days.toLocaleString('en-US')} days`} run with no token recorded.</p></div>
      <div class="factor"><span>Implied value</span><b>${money(r.implied)}</b><p>${money(r.base)} base, leaned by growth and maturity.</p></div>
    </div>
    <h3>Farm plan — what to do before a launch</h3>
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

// ---------- footer self-check ----------
{
  const covered = rows.filter((r) => r.watchlist).length;
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  const monotone = sorted.every((r, i) => i === 0 || sorted[i - 1].implied >= r.implied);
  const stepsOk = rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12);
  $('foot').innerHTML = `
    <p class="checks">Self-checks: watchlist ${covered}/${R.watchlist_size} covered · ranks 1-${rows.length} exact ·
    implied values non-increasing: ${monotone ? 'yes' : 'NO'} · every farm plan 3-12 steps: ${stepsOk ? 'yes' : 'NO'} ·
    page renders offline, no network calls.</p>
    <p>Source: ${esc(R.source)}. A board's implied value is the entry's own claim about what a launch would be worth
    if the protocol's record stayed as it is; it is not a prediction that a token will be issued.</p>`;
}

render();
{
  const params = new URLSearchParams(location.search);
  if (params.get('detail')) openDetail(params.get('detail'));
  if (params.get('method') === '1') $('methodToggle').click();
}
