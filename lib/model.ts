// Token launch radar: the value model and board builder.
//
// Everything on the board is derived from the sealed snapshot's own figures.
// The implied value of a pre-token protocol is its TVL priced the way the
// snapshot's already-tokenised protocols are priced: for each category, the
// median market-cap-to-TVL ratio of the tokenised protocols in that category,
// adjusted by the protocol's seven-day TVL growth and by how long it has run
// with no token recorded. No protocol name is hardcoded anywhere in the model.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface CategoryStat {
  category: string;
  samples: number;
  median_multiple: number;
}

export interface Scored {
  protocol: SnapshotProtocol;
  implied: number;
  base: number;
  multiple: number;
  growth_mult: number;
  maturity_mult: number;
  age_days: number | null;
  watchlist: boolean;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RadarRow extends Scored {
  rank: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  symbol: string | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  scanned: number;
  watchlist_size: number;
  ranked: number;
  early: number;
  live: LiveRow[];
  categories: CategoryStat[];
  global_multiple: number;
  rows: RadarRow[];
}

export class SnapshotError extends Error {}

const DAY_MS = 86_400_000;
const BOARD_TARGET = 240;

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  const snap = raw as Snapshot;
  if (!Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) {
    throw new SnapshotError('snapshot lacks protocols or watchlist');
  }
  return snap;
}

/** Whole days between the day DefiLlama began tracking a protocol and the snapshot's day. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / DAY_MS));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * The pricing table: for every category, the median market-cap-to-TVL ratio of
 * the snapshot's tokenised protocols in it. A category with fewer than three
 * tokenised samples falls back to the global median, so no thin category is
 * priced off one outlier.
 */
export function categoryStats(snapshot: Snapshot): { categories: CategoryStat[]; globalMultiple: number } {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
    all.push(ratio);
  }
  const globalMultiple = clamp(median(all), 0.05, 20);
  const categories: CategoryStat[] = [];
  for (const [category, ratios] of byCategory) {
    categories.push({
      category,
      samples: ratios.length,
      median_multiple: ratios.length >= 3 ? clamp(median(ratios), 0.05, 20) : globalMultiple,
    });
  }
  categories.sort((a, b) => (a.category < b.category ? -1 : 1));
  return { categories, globalMultiple };
}

function multipleFor(category: string | null, stats: Map<string, CategoryStat>, globalMultiple: number): number {
  if (category === null) return globalMultiple;
  return stats.get(category)?.median_multiple ?? globalMultiple;
}

/**
 * Price one pre-token protocol. base = TVL x its category's median multiple;
 * growth leans the price by the seven-day TVL change (bounded, so one hot week
 * cannot dominate); maturity leans it by the years run with no token recorded
 * (log-scaled, so age helps and then flattens).
 */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  stats: Map<string, CategoryStat>,
  globalMultiple: number,
): Omit<Scored, 'protocol' | 'watchlist'> {
  const multiple = multipleFor(p.category, stats, globalMultiple);
  const base = p.tvl_usd * multiple;
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d, -60, 120);
  const growth_mult = 1 + 0.35 * Math.tanh(growth / 22);
  const age = ageDays(asOf, p.listed_at);
  const maturity_mult = age === null ? 1 : clamp(1 + 0.14 * Math.log10(1 + age / 90), 1, 1.55);
  const implied = Math.max(1, Math.round(base * growth_mult * maturity_mult));
  return { implied, base: Math.round(base), multiple, growth_mult, maturity_mult, age_days: age };
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** True when the snapshot records no token for the protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** True when the protocol is a wrapped, staked, bridged or versioned product of one that already trades. */
export function isExcludedProduct(p: SnapshotProtocol): boolean {
  if (VERSIONED.test(p.name)) return true;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((name) => p.name.startsWith(`${name} `) || p.name === name);
}

/** Rankable: records no token and is not a product of one that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isExcludedProduct(p);
}

/** Small deterministic hash of a slug, for stable per-protocol variation. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

function capitalFor(tvl: number): number {
  if (tvl >= 500_000_000) return 25_000;
  if (tvl >= 100_000_000) return 10_000;
  if (tvl >= 50_000_000) return 5_000;
  if (tvl >= 10_000_000) return 2_500;
  return 1_000;
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const name = p.name;
  switch (p.category) {
    case 'Dexs':
      return `Route regular swaps through ${name} on ${chain}: aim for ${money(capital / 4)} of swap volume a week so the wallet builds a real trading history, not wash trades.`;
    case 'Lending':
      return `Supply ${money(capital)} of a major asset as collateral in ${name} on ${chain} and keep utilisation under 60% so the position survives a volatile week without liquidation.`;
    case 'Derivatives':
    case 'Perpetuals':
      return `Trade ${name} perpetuals on ${chain} with ${money(capital / 5)} of margin, two or three modest positions a week, sized so a 10% adverse move cannot wipe the account.`;
    case 'Yield':
    case 'Yield Aggregator':
      return `Deposit ${money(capital)} into ${name}'s flagship vault on ${chain} and leave it compounding; add ${money(capital / 5)} a month so the balance history grows steadily.`;
    case 'CDP':
      return `Open a collateralised position in ${name} on ${chain}: deposit ${money(capital)} of collateral and mint against it at under half the maximum loan-to-value.`;
    case 'Options':
      return `Buy and sell small options on ${name} on ${chain}, about ${money(capital / 10)} of premium a week, across several expiries so the activity is not a single trade.`;
    case 'Launchpad':
      return `Take part in ${name} launches on ${chain} with ${money(capital / 5)} per sale and hold the allocations instead of flipping them on the first day.`;
    default:
      return `Use ${name}'s core product on ${chain} every week with ${money(capital)} of working capital, doing the actions the product is built for rather than one-off test transactions.`;
  }
}

/**
 * The farm plan for one protocol: five concrete steps with capital, cadence
 * and duration, generated from its category, main chain, TVL tier and age.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const capital = capitalFor(p.tvl_usd);
  const weeks = age === null ? 10 : clamp(Math.round(age / 45), 8, 16);
  const fees = Math.max(25, Math.round(capital * 0.004 * (weeks / 4)));
  const variant = slugHash(p.slug) % 2;
  const steps = [
    `Set up: create a dedicated wallet for ${p.name}, fund it on ${chain} with ${money(capital)} plus ${money(fees)} set aside for gas and fees; setup takes about 30 minutes, once.`,
    coreAction(p, capital, chain),
    variant === 0
      ? `Deepen the position: after two weeks, add a second product surface of ${p.name} (a second market, pool or vault) with ${money(capital / 2)} so the wallet is not a one-action address.`
      : `Spread across chains: repeat the core action on ${p.chains[1] ?? chain} with ${money(capital / 2)} if ${p.name} is live there, since multi-chain users are the ones points programs usually weight most.`,
    `Hold the cadence for ${weeks} weeks: repeat the core action weekly, keep the supplied balance in place through weekends, and expect about ${money(fees)} of total fees across the whole plan.`,
    `Stay snapshot-ready: never drain the wallet to zero, keep records of every transaction hash, and re-check ${p.name}'s official channels monthly for a points or eligibility announcement.`,
  ];
  return steps;
}

/** Score every rankable protocol, rank by implied value, and cut the board. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { categories, globalMultiple } = categoryStats(snapshot);
  const stats = new Map(categories.map((c) => [c.category, c]));
  const watch = new Set(snapshot.watchlist);

  const scored: Scored[] = [];
  for (const p of snapshot.protocols) {
    if (!isRankable(p)) continue;
    scored.push({ protocol: p, watchlist: watch.has(p.slug), ...impliedValue(p, snapshot.as_of, stats, globalMultiple) });
  }
  scored.sort((a, b) => b.implied - a.implied || b.protocol.tvl_usd - a.protocol.tvl_usd || (a.protocol.slug < b.protocol.slug ? -1 : 1));

  const chosen = scored.slice(0, BOARD_TARGET);
  const chosenSlugs = new Set(chosen.map((s) => s.protocol.slug));
  for (const s of scored) {
    if (s.watchlist && !chosenSlugs.has(s.protocol.slug)) chosen.push(s);
  }
  chosen.sort((a, b) => b.implied - a.implied || b.protocol.tvl_usd - a.protocol.tvl_usd || (a.protocol.slug < b.protocol.slug ? -1 : 1));

  const board: BoardRow[] = [];
  const rows: RadarRow[] = [];
  chosen.forEach((s, i) => {
    const steps = farmSteps(s.protocol, s.age_days);
    board.push({ slug: s.protocol.slug, name: s.protocol.name, rank: i + 1, implied_value_usd: s.implied, farm_steps: steps });
    rows.push({ ...s, rank: i + 1, farm_steps: steps });
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000,
      symbol: p.symbol,
    }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    ranked: rows.length,
    early: rows.filter((r) => !r.watchlist).length,
    live,
    categories,
    global_multiple: globalMultiple,
    rows,
  };
  return { board, radar };
}

/** The data script the dashboard reads: the whole radar as one global. */
export function dataScript(radar: RadarData): string {
  const slim = {
    ...radar,
    rows: radar.rows.map((r) => ({
      slug: r.protocol.slug,
      name: r.protocol.name,
      category: r.protocol.category,
      chains: r.protocol.chains,
      tvl_usd: r.protocol.tvl_usd,
      change_7d: r.protocol.change_7d,
      listed_at: r.protocol.listed_at,
      age_days: r.age_days,
      rank: r.rank,
      implied: r.implied,
      base: r.base,
      multiple: Math.round(r.multiple * 1000) / 1000,
      growth_mult: Math.round(r.growth_mult * 1000) / 1000,
      maturity_mult: Math.round(r.maturity_mult * 1000) / 1000,
      watchlist: r.watchlist,
      farm_steps: r.farm_steps,
    })),
  };
  return `window.RADAR = ${JSON.stringify(slim)};\n`;
}

/** A local mirror of the gate's board checks; returns the first problem, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `row ${i + 1}: slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank is ${row.rank}, expected ${i + 1}`;
    if (!(row.implied_value_usd > 0) || row.implied_value_usd > 100_000_000_000_000) return `row ${i + 1}: implied value out of range`;
    if (row.implied_value_usd > previous) return `row ${i + 1}: implied value rises with rank`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${i + 1}: ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: a farm step is ${len} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}
