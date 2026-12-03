// Token launch radar: the value model, its held-out validation, and the board.
//
// Every number on the board is derived from the sealed snapshot's own figures,
// and every term of the model has to earn its place. The snapshot's tokenised
// protocols with a real market cap are the only ground truth available, so each
// candidate term is fitted on one half of them and tested on the other, twice,
// in both directions. A term that does not improve the held-out error in both
// folds is dropped from the board's prices, and the page prints the errors
// either way. No protocol name is hardcoded anywhere.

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
  /** Fitted category adjustment factor (1 when the term is dropped or the sample is thin). */
  adjustment: number;
}

export interface Scored {
  protocol: SnapshotProtocol;
  implied: number;
  base: number;
  cat_mult: number;
  growth_mult: number;
  maturity_mult: number;
  age_days: number | null;
  watchlist: boolean;
  odds: number;
  odds_cohort: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface FarmVerdict {
  capital: number;
  fees: number;
  hours: number;
  weeks: number;
  tier: string;
}

export interface RadarRow extends Scored {
  rank: number;
  farm_steps: string[];
  verdict: FarmVerdict;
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

export interface VariantError {
  name: string;
  fold_a: number;
  fold_b: number;
}

export interface FitReport {
  intercept: number;
  slope: number;
  growth_coef: number;
  maturity_coef: number;
  fitted_on: number;
}

export interface ValidationReport {
  tokenised: number;
  variants: VariantError[];
  category_kept: boolean;
  growth_kept: boolean;
  maturity_kept: boolean;
  within_2x: number;
}

export interface Bucket {
  key: string;
  label: string;
  count: number;
  members: string[];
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
  fit: FitReport;
  validation: ValidationReport;
  accounting: Bucket[];
  rows: RadarRow[];
}

export class SnapshotError extends Error {}

const DAY_MS = 86_400_000;
/** Tokenised protocols below this recorded market cap are data noise, not signal. */
const FIT_FLOOR_USD = 1_000_000;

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
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Small deterministic hash of a slug: fold assignment and stable variation. */
export function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

/** The ground-truth set: tokenised, with a recorded market cap worth fitting to. */
function fitSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd >= FIT_FLOOR_USD && p.tvl_usd > 0);
}

/** Regression features for one protocol: [log TVL, growth signal, maturity signal]. */
function features(p: SnapshotProtocol, asOf: string): [number, number, number] {
  const growth = p.change_7d === null ? 0 : Math.tanh(clamp(p.change_7d, -60, 120) / 22);
  const age = ageDays(asOf, p.listed_at);
  const maturity = age === null ? 0 : Math.log10(1 + age / 365);
  return [Math.log10(p.tvl_usd), growth, maturity];
}

interface Terms {
  category: boolean;
  growth: boolean;
  maturity: boolean;
}

interface FittedModel {
  intercept: number;
  slope: number;
  growthCoef: number;
  maturityCoef: number;
  adjustments: Map<string, number>;
}

/** Solve a small dense linear system by Gaussian elimination with partial pivoting. */
function solve(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const d = a[col]![col]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / d;
      for (let c = col; c <= n; c++) a[r]![c]! -= f * a[col]![c]!;
    }
  }
  return a.map((row, i) => row[n]! / (row[i]! || 1e-12));
}

/**
 * Fit log10(market cap) on the chosen features by least squares. The growth
 * and maturity coefficients are fitted, never hand-set; the category
 * adjustment is the per-category mean residual, shrunk toward zero.
 */
function fitModel(set: SnapshotProtocol[], asOf: string, terms: Terms): FittedModel {
  const cols: number[] = [0];
  if (terms.growth) cols.push(1);
  if (terms.maturity) cols.push(2);
  const k = cols.length + 1;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (const p of set) {
    const f = features(p, asOf);
    const x = [1, ...cols.map((c) => f[c]!)];
    const y = Math.log10(p.mcap_usd!);
    for (let i = 0; i < k; i++) {
      xty[i]! += x[i]! * y;
      for (let j = 0; j < k; j++) xtx[i]![j]! += x[i]! * x[j]!;
    }
  }
  const beta = solve(xtx, xty);
  const model: FittedModel = {
    intercept: beta[0]!,
    slope: beta[1]!,
    growthCoef: terms.growth ? beta[cols.indexOf(1) + 1]! : 0,
    maturityCoef: terms.maturity ? beta[cols.indexOf(2) + 1]! : 0,
    adjustments: new Map(),
  };
  if (terms.category) {
    const residuals = new Map<string, number[]>();
    for (const p of set) {
      const key = p.category ?? 'Uncategorised';
      const list = residuals.get(key) ?? [];
      list.push(Math.log10(p.mcap_usd!) - predictLog(p, asOf, model, false));
      residuals.set(key, list);
    }
    for (const [key, list] of residuals) {
      const mean = list.reduce((a, b) => a + b, 0) / list.length;
      model.adjustments.set(key, mean * (list.length / (list.length + 4)));
    }
  }
  return model;
}

function predictLog(p: SnapshotProtocol, asOf: string, model: FittedModel, withCategory: boolean): number {
  const [lt, growth, maturity] = features(p, asOf);
  let log = model.intercept + model.slope * lt + model.growthCoef * growth + model.maturityCoef * maturity;
  if (withCategory) log += model.adjustments.get(p.category ?? 'Uncategorised') ?? 0;
  return log;
}

/** Median market-cap/TVL multiples, the naive model the fitted one has to beat. */
function medianMultiples(set: SnapshotProtocol[]): { byCategory: Map<string, number>; global: number } {
  const all = set.map((p) => p.mcap_usd! / p.tvl_usd);
  const global = clamp(median(all), 0.05, 20);
  const byCat = new Map<string, number[]>();
  for (const p of set) {
    const key = p.category ?? 'Uncategorised';
    const list = byCat.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(key, list);
  }
  const byCategory = new Map<string, number>();
  for (const [key, list] of byCat) byCategory.set(key, list.length >= 3 ? clamp(median(list), 0.05, 20) : global);
  return { byCategory, global };
}

function v1Lean(p: SnapshotProtocol, asOf: string): number {
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d, -60, 120);
  const g = 1 + 0.35 * Math.tanh(growth / 22);
  const age = ageDays(asOf, p.listed_at);
  const m = age === null ? 1 : clamp(1 + 0.14 * Math.log10(1 + age / 90), 1, 1.55);
  return g * m;
}

const VARIANTS: { name: string; kind: 'multiples-base' | 'multiples-v1' | 'fitted'; terms: Terms }[] = [
  { name: 'TVL only (one global multiple)', kind: 'multiples-base', terms: { category: false, growth: false, maturity: false } },
  { name: 'Hand-set multiples and leans (v1 model)', kind: 'multiples-v1', terms: { category: true, growth: true, maturity: true } },
  { name: 'Fitted power law on TVL', kind: 'fitted', terms: { category: false, growth: false, maturity: false } },
  { name: 'Power law + category adjustment', kind: 'fitted', terms: { category: true, growth: false, maturity: false } },
  { name: 'Power law + fitted growth term', kind: 'fitted', terms: { category: false, growth: true, maturity: false } },
  { name: 'Power law + fitted maturity term', kind: 'fitted', terms: { category: false, growth: false, maturity: true } },
  { name: 'Full fitted model (all terms)', kind: 'fitted', terms: { category: true, growth: true, maturity: true } },
];

function predictVariant(
  p: SnapshotProtocol,
  asOf: string,
  fitted: FittedModel,
  multiples: { byCategory: Map<string, number>; global: number },
  variant: (typeof VARIANTS)[number],
): number {
  if (variant.kind === 'multiples-base') return Math.max(1, p.tvl_usd * multiples.global);
  if (variant.kind === 'multiples-v1') {
    const multiple = multiples.byCategory.get(p.category ?? 'Uncategorised') ?? multiples.global;
    return Math.max(1, p.tvl_usd * multiple * v1Lean(p, asOf));
  }
  return Math.max(1, 10 ** predictLog(p, asOf, fitted, variant.terms.category));
}

/**
 * Two-fold held-out validation. Each fold fits on one half of the ground-truth
 * set and scores median |log10 error| on the other. A term is kept only if its
 * variant beats the bare fitted power law in both folds.
 */
export function validateModel(snapshot: Snapshot): ValidationReport {
  const truth = fitSet(snapshot);
  const folds: [SnapshotProtocol[], SnapshotProtocol[]] = [
    truth.filter((p) => slugHash(p.slug) % 2 === 0),
    truth.filter((p) => slugHash(p.slug) % 2 === 1),
  ];
  const errors: number[][] = VARIANTS.map(() => []);
  for (let f = 0; f < 2; f++) {
    const fit = folds[f]!;
    const testSet = folds[1 - f]!;
    const multiples = medianMultiples(fit);
    const fittedByVariant = VARIANTS.map((v) => (v.kind === 'fitted' ? fitModel(fit, snapshot.as_of, v.terms) : null));
    VARIANTS.forEach((variant, vi) => {
      const errs = testSet.map((p) =>
        Math.abs(Math.log10(predictVariant(p, snapshot.as_of, fittedByVariant[vi]!, multiples, variant) / p.mcap_usd!)),
      );
      errors[vi]!.push(round3(median(errs)));
    });
  }
  const err = (name: string): [number, number] => {
    const row = VARIANTS.findIndex((v) => v.name === name);
    return [errors[row]![0]!, errors[row]![1]!];
  };
  const base = err('Fitted power law on TVL');
  const beats = (name: string): boolean => {
    const e = err(name);
    return e[0] <= base[0] && e[1] <= base[1] && (e[0] < base[0] || e[1] < base[1]);
  };
  const category_kept = beats('Power law + category adjustment');
  const growth_kept = beats('Power law + fitted growth term');
  const maturity_kept = beats('Power law + fitted maturity term');
  const boardTerms: Terms = { category: category_kept, growth: growth_kept, maturity: maturity_kept };
  let within = 0;
  let tested = 0;
  for (let f = 0; f < 2; f++) {
    const model = fitModel(folds[f]!, snapshot.as_of, boardTerms);
    for (const p of folds[1 - f]!) {
      const e = Math.abs(predictLog(p, snapshot.as_of, model, boardTerms.category) - Math.log10(p.mcap_usd!));
      tested++;
      if (e <= Math.log10(2)) within++;
    }
  }
  return {
    tokenised: truth.length,
    variants: VARIANTS.map((v, vi) => ({ name: v.name, fold_a: errors[vi]![0]!, fold_b: errors[vi]![1]! })),
    category_kept,
    growth_kept,
    maturity_kept,
    within_2x: tested === 0 ? 0 : round3(within / tested),
  };
}

/**
 * Price one pre-token protocol with the validated model: the fitted power law
 * on its TVL, with only the terms validation kept, each at its fitted size.
 */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  model: FittedModel,
  validation: ValidationReport,
): Omit<Scored, 'protocol' | 'watchlist' | 'odds' | 'odds_cohort'> {
  const [lt, growth, maturity] = features(p, asOf);
  const base = 10 ** (model.intercept + model.slope * lt);
  const cat_mult = validation.category_kept ? 10 ** (model.adjustments.get(p.category ?? 'Uncategorised') ?? 0) : 1;
  const growth_mult = validation.growth_kept ? 10 ** (model.growthCoef * growth) : 1;
  const maturity_mult = validation.maturity_kept ? 10 ** (model.maturityCoef * maturity) : 1;
  const implied = Math.max(1, Math.round(base * cat_mult * growth_mult * maturity_mult));
  return { implied, base: Math.round(base), cat_mult, growth_mult, maturity_mult, age_days: ageDays(asOf, p.listed_at) };
}

/**
 * Token odds from the peers' record: among the protocols in the same category
 * that have been tracked at least as long, the share that already have a
 * token, shrunk toward the snapshot-wide rate so thin cohorts stay honest.
 * The cohort size travels with the number, so a reader can weigh it.
 */
export function tokenOdds(p: SnapshotProtocol, snapshot: Snapshot): { odds: number; cohort: number } {
  const globalRate =
    snapshot.protocols.filter((x) => !isPreToken(x)).length / Math.max(1, snapshot.protocols.length);
  const sameCategory = snapshot.protocols.filter((x) => (x.category ?? null) === (p.category ?? null));
  let cohort = sameCategory;
  if (p.listed_at !== null) {
    const asOld = sameCategory.filter((x) => x.listed_at !== null && x.listed_at <= p.listed_at!);
    if (asOld.length >= 8) cohort = asOld;
  }
  if (cohort.length < 8) cohort = snapshot.protocols;
  const withToken = cohort.filter((x) => !isPreToken(x)).length;
  const odds = (withToken + 4 * globalRate) / (cohort.length + 4);
  return { odds: round3(odds), cohort: cohort.length };
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** True when the snapshot records no token for the protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is not rankable, or null when it is. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (VERSIONED.test(p.name)) return 'versioned';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return 'product-category';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped-name';
  if (EXCHANGE_PREFIXES.some((name) => p.name.startsWith(`${name} `) || p.name === name)) return 'exchange-name';
  return null;
}

/** Rankable: records no token and is not a product of one that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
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

/** The economics of one protocol's farm plan: capital, fees, hours, and the verdict they add up to. */
export function farmVerdict(p: SnapshotProtocol, age: number | null, implied: number): FarmVerdict {
  const capital = capitalFor(p.tvl_usd);
  const weeks = age === null ? 10 : clamp(Math.round(age / 45), 8, 16);
  const fees = Math.max(25, Math.round(capital * 0.004 * (weeks / 4)));
  const hours = Math.round((0.5 + 0.4 * weeks) * 10) / 10;
  const tier =
    implied >= 200_000_000 ? 'Priority farm' : implied >= 40_000_000 ? 'Worth farming' : implied >= 8_000_000 ? 'Marginal: small size only' : 'Watch only';
  return { capital, fees, hours, weeks, tier };
}

/** The farm plan for one protocol: five steps plus the verdict, all costed. */
export function farmSteps(p: SnapshotProtocol, age: number | null, verdict: FarmVerdict): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const capital = verdict.capital;
  const weeks = verdict.weeks;
  const fees = verdict.fees;
  const variant = slugHash(p.slug) % 2;
  const steps = [
    `Set up: create a dedicated wallet for ${p.name}, fund it on ${chain} with ${money(capital)} plus ${money(fees)} set aside for gas and fees; setup takes about 30 minutes, once.`,
    coreAction(p, capital, chain),
    variant === 0
      ? `Deepen the position: after two weeks, add a second product surface of ${p.name} (a second market, pool or vault) with ${money(capital / 2)} so the wallet is not a one-action address.`
      : `Spread across chains: repeat the core action on ${p.chains[1] ?? chain} with ${money(capital / 2)} if ${p.name} is live there, since multi-chain users are the ones points programs usually weight most.`,
    `Hold the cadence for ${weeks} weeks: repeat the core action weekly, keep the supplied balance in place through weekends, and expect about ${money(fees)} of total fees across the whole plan.`,
    `Stay snapshot-ready: never drain the wallet to zero, keep records of every transaction hash, and re-check ${p.name}'s official channels monthly for a points or eligibility announcement.`,
    `Verdict: ${verdict.tier}. The plan costs about ${money(fees)} in fees on ${money(capital)} of working capital and roughly ${verdict.hours} hours over ${weeks} weeks (about ${money(Math.round(fees / weeks))} a week). It only pays if a launch happens and early users are rewarded, so size it so a zero outcome is acceptable.`,
  ];
  return steps;
}

/** Every protocol in the snapshot, accounted for exactly once. */
export function buildAccounting(snapshot: Snapshot, rankedSlugs: Set<string>, liveSlugs: Set<string>): Bucket[] {
  const buckets: Bucket[] = [
    { key: 'ranked', label: 'Ranked on the board (no token recorded, not a product of one that trades)', count: 0, members: [] },
    { key: 'live', label: 'Already tokenised: the 24 yardsticks shown below', count: 0, members: [] },
    { key: 'tokenised', label: 'Already tokenised: ground truth for the fit, not ranked', count: 0, members: [] },
    { key: 'versioned', label: 'Not ranked: a later version of a protocol that already trades', count: 0, members: [] },
    { key: 'product-category', label: 'Not ranked: bridge, staking or exchange category (a product of a traded token)', count: 0, members: [] },
    { key: 'wrapped-name', label: 'Not ranked: name marks it a wrapped or staked product', count: 0, members: [] },
    { key: 'exchange-name', label: 'Not ranked: an exchange\u2019s own product', count: 0, members: [] },
  ];
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  for (const p of snapshot.protocols) {
    let key: string;
    if (rankedSlugs.has(p.slug)) key = 'ranked';
    else if (!isPreToken(p)) key = liveSlugs.has(p.slug) ? 'live' : 'tokenised';
    else key = exclusionReason(p) ?? 'ranked';
    const bucket = byKey.get(key)!;
    bucket.count++;
    if (key !== 'ranked') bucket.members.push(p.name);
  }
  for (const b of buckets) b.members.sort();
  return buckets;
}

/** Score every rankable protocol, rank by implied value, and build the board. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const validation = validateModel(snapshot);
  const truth = fitSet(snapshot);
  const boardTerms: Terms = { category: validation.category_kept, growth: validation.growth_kept, maturity: validation.maturity_kept };
  const model = fitModel(truth, snapshot.as_of, boardTerms);
  const multiples = medianMultiples(snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0));
  const sampleCounts = new Map<string, number>();
  for (const p of truth) {
    const key = p.category ?? 'Uncategorised';
    sampleCounts.set(key, (sampleCounts.get(key) ?? 0) + 1);
  }
  const categories: CategoryStat[] = [...sampleCounts.entries()]
    .map(([category, samples]) => ({
      category,
      samples,
      adjustment: validation.category_kept ? round3(10 ** (model.adjustments.get(category) ?? 0)) : 1,
    }))
    .sort((a, b) => (a.category < b.category ? -1 : 1));
  const watch = new Set(snapshot.watchlist);

  const scored: Scored[] = [];
  for (const p of snapshot.protocols) {
    if (!isRankable(p)) continue;
    const odds = tokenOdds(p, snapshot);
    scored.push({
      protocol: p,
      watchlist: watch.has(p.slug),
      ...impliedValue(p, snapshot.as_of, model, validation),
      odds: odds.odds,
      odds_cohort: odds.cohort,
    });
  }
  scored.sort((a, b) => b.implied - a.implied || b.protocol.tvl_usd - a.protocol.tvl_usd || (a.protocol.slug < b.protocol.slug ? -1 : 1));

  const board: BoardRow[] = [];
  const rows: RadarRow[] = [];
  scored.forEach((s, i) => {
    const verdict = farmVerdict(s.protocol, s.age_days, s.implied);
    const steps = farmSteps(s.protocol, s.age_days, verdict);
    board.push({ slug: s.protocol.slug, name: s.protocol.name, rank: i + 1, implied_value_usd: s.implied, farm_steps: steps });
    rows.push({ ...s, rank: i + 1, farm_steps: steps, verdict });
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

  const accounting = buildAccounting(
    snapshot,
    new Set(rows.map((r) => r.protocol.slug)),
    new Set(live.map((p) => p.slug)),
  );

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
    global_multiple: multiples.global,
    fit: {
      intercept: round3(model.intercept),
      slope: round3(model.slope),
      growth_coef: round3(model.growthCoef),
      maturity_coef: round3(model.maturityCoef),
      fitted_on: truth.length,
    },
    validation,
    accounting,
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
      cat_mult: Math.round(r.cat_mult * 1000) / 1000,
      growth_mult: Math.round(r.growth_mult * 1000) / 1000,
      maturity_mult: Math.round(r.maturity_mult * 1000) / 1000,
      odds: r.odds,
      odds_cohort: r.odds_cohort,
      watchlist: r.watchlist,
      verdict: r.verdict,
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
