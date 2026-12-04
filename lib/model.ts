// Token launch radar: the value model, the odds model, their held-out
// validation, and the board.
//
// Every number on the board is derived from the sealed snapshot's own figures,
// and every term of both models has to earn its place. The value model is
// tested on the snapshot's tokenised protocols (the only ground truth for
// prices); the odds model is tested on every dated protocol (the only ground
// truth for who records a token). Each candidate term is fitted on one part of
// the record and tested on another, under two different splits; a term that
// does not improve the held-out score under both is dropped, and the page
// prints the scores either way. A shuffled control term is tested too, and
// must not help: if it ever did, the tests themselves would be leaking.
// No protocol name is hardcoded anywhere.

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
  launch: number;
  implied: number;
  base: number;
  cat_mult: number;
  growth_mult: number;
  maturity_mult: number;
  age_days: number | null;
  watchlist: boolean;
  odds: number;
  odds_cohort: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  rank_lo: number;
  rank_hi: number;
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
  drop: number;
  net: number;
  per_hour: number;
  tbill: number;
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
  wf: number;
  kept: boolean | null;
}

export interface FitReport {
  intercept: number;
  slope: number;
  growth_coef: number;
  maturity_coef: number;
  fitted_on: number;
}

export interface StabilityRow {
  term: string;
  coef: number;
  same_sign: number;
  refits: number;
  p5: number;
  p95: number;
}

export interface ValidationReport {
  tokenised: number;
  variants: VariantError[];
  category_kept: boolean;
  growth_kept: boolean;
  maturity_kept: boolean;
  within_2x: number;
  board_fold_a: number;
  board_fold_b: number;
  board_wf: number;
  range_inside_25_75: number;
  range_inside_10_90: number;
  calibration: { label: string; n: number; actual_multiple: number; fitted_multiple: number }[];
  stability: StabilityRow[];
}

export interface OddsVariant {
  name: string;
  tenfold: number;
  wf: number;
  kept: boolean | null;
}

export interface OddsReport {
  peers: number;
  base_rate: number;
  variants: OddsVariant[];
  kept_terms: string[];
  brier_model: number;
  brier_base: number;
  coefs: { years: number; tvl: number; growth: number; chains: number; catshare: number };
  age_buckets: { label: string; n: number; tokenised: number; rate: number }[];
  calibration: { label: string; n: number; predicted: number; actual: number }[];
  stability: StabilityRow[];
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
  odds: OddsReport;
  drop_share: number;
  accounting: Bucket[];
  rows: RadarRow[];
}

export class SnapshotError extends Error {}

const DAY_MS = 86_400_000;
/** Tokenised protocols below this recorded market cap are data noise, not signal. */
const FIT_FLOOR_USD = 1_000_000;
/** The farm scenario's stated assumption: this share of a launch's value reaches early users. */
export const DROP_SHARE = 0.07;
/** The risk-free comparison rate for the farm verdicts. */
export const TBILL_RATE = 0.04;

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

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[idx]!;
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

/** Deterministic PRNG for the bootstrap refits: same seed, same refits, every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Sign stability of one fitted coefficient across bootstrap refits: how many
 * of the refits gave the coefficient the same sign as the full-sample fit,
 * with the refits' 5th-95th percentile band. A term whose sign flips under
 * resampling is a term the record does not really support.
 */
function stabilityOf(term: string, coef: number, draws: number[]): StabilityRow {
  const sorted = [...draws].sort((a, b) => a - b);
  const same = draws.filter((d) => (coef >= 0 ? d >= 0 : d < 0)).length;
  return {
    term,
    coef: Math.round(coef * 1000) / 1000,
    same_sign: same,
    refits: draws.length,
    p5: Math.round(quantile(sorted, 0.05) * 1000) / 1000,
    p95: Math.round(quantile(sorted, 0.95) * 1000) / 1000,
  };
}

/** The ground-truth set for prices: tokenised, with a recorded market cap worth fitting to. */
function fitSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd >= FIT_FLOOR_USD && p.tvl_usd > 0);
}

/** Regression features for the value model: [log TVL, growth signal, maturity signal]. */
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
 * `growthOverride` feeds the control test: another protocol's growth signal.
 */
function fitModel(
  set: SnapshotProtocol[],
  asOf: string,
  terms: Terms,
  growthOverride?: Map<string, number>,
): FittedModel {
  const cols: number[] = [0];
  if (terms.growth) cols.push(1);
  if (terms.maturity) cols.push(2);
  const k = cols.length + 1;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  const feat = (p: SnapshotProtocol): [number, number, number] => {
    const f = features(p, asOf);
    if (growthOverride) return [f[0], growthOverride.get(p.slug) ?? 0, f[2]];
    return f;
  };
  for (const p of set) {
    const f = feat(p);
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
      list.push(Math.log10(p.mcap_usd!) - predictLog(p, asOf, model, false, growthOverride));
      residuals.set(key, list);
    }
    for (const [key, list] of residuals) {
      const mean = list.reduce((a, b) => a + b, 0) / list.length;
      model.adjustments.set(key, mean * (list.length / (list.length + 4)));
    }
  }
  return model;
}

function predictLog(
  p: SnapshotProtocol,
  asOf: string,
  model: FittedModel,
  withCategory: boolean,
  growthOverride?: Map<string, number>,
): number {
  const f = features(p, asOf);
  const growth = growthOverride ? (growthOverride.get(p.slug) ?? 0) : f[1];
  let log = model.intercept + model.slope * f[0] + model.growthCoef * growth + model.maturityCoef * f[2];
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

/** A rotation of the growth signal across a set, by slug order: the control's shuffled input. */
function rotatedGrowth(set: SnapshotProtocol[], asOf: string): Map<string, number> {
  const sorted = [...set].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const out = new Map<string, number>();
  sorted.forEach((p, i) => {
    const donor = sorted[(i + 1) % sorted.length]!;
    out.set(p.slug, features(donor, asOf)[1]);
  });
  return out;
}

const VARIANTS: { name: string; kind: 'multiples-base' | 'multiples-v1' | 'fitted' | 'control'; terms: Terms }[] = [
  { name: 'TVL only (one global multiple)', kind: 'multiples-base', terms: { category: false, growth: false, maturity: false } },
  { name: 'Hand-set multiples and leans (v1 model)', kind: 'multiples-v1', terms: { category: true, growth: true, maturity: true } },
  { name: 'Fitted power law on TVL', kind: 'fitted', terms: { category: false, growth: false, maturity: false } },
  { name: 'Power law + category adjustment', kind: 'fitted', terms: { category: true, growth: false, maturity: false } },
  { name: 'Power law + fitted growth term', kind: 'fitted', terms: { category: false, growth: true, maturity: false } },
  { name: 'Power law + fitted maturity term', kind: 'fitted', terms: { category: false, growth: false, maturity: true } },
  { name: 'Full fitted model (all terms)', kind: 'fitted', terms: { category: true, growth: true, maturity: true } },
  { name: 'Control: another protocol\u2019s growth (must not help)', kind: 'control', terms: { category: false, growth: true, maturity: false } },
];

function predictVariant(
  p: SnapshotProtocol,
  asOf: string,
  fitted: FittedModel | null,
  multiples: { byCategory: Map<string, number>; global: number },
  variant: (typeof VARIANTS)[number],
  growthOverride?: Map<string, number>,
): number {
  if (variant.kind === 'multiples-base') return Math.max(1, p.tvl_usd * multiples.global);
  if (variant.kind === 'multiples-v1') {
    const multiple = multiples.byCategory.get(p.category ?? 'Uncategorised') ?? multiples.global;
    return Math.max(1, p.tvl_usd * multiple * v1Lean(p, asOf));
  }
  return Math.max(1, 10 ** predictLog(p, asOf, fitted!, variant.terms.category, growthOverride));
}

/**
 * Held-out validation of the value model under two splits: two random folds
 * in both directions, and a walk-forward split (fit on the earlier-listed
 * half of the ground truth, test on the later half). A term is kept only if
 * its variant beats the bare fitted power law under every split.
 */
export function validateModel(snapshot: Snapshot): Omit<ValidationReport, 'range_inside_25_75' | 'range_inside_10_90' | 'board_fold_a' | 'board_fold_b' | 'board_wf'> & { board_fold_a: number; board_fold_b: number; board_wf: number } {
  const truth = fitSet(snapshot);
  const folds: [SnapshotProtocol[], SnapshotProtocol[]] = [
    truth.filter((p) => slugHash(p.slug) % 2 === 0),
    truth.filter((p) => slugHash(p.slug) % 2 === 1),
  ];
  const errors: number[][] = VARIANTS.map(() => []);
  const runSplit = (fit: SnapshotProtocol[], testSet: SnapshotProtocol[]): number[] => {
    const multiples = medianMultiples(fit);
    return VARIANTS.map((variant) => {
      const rotFit = variant.kind === 'control' ? rotatedGrowth(fit, snapshot.as_of) : undefined;
      const rotTest = variant.kind === 'control' ? rotatedGrowth(testSet, snapshot.as_of) : undefined;
      const fitted = variant.kind === 'fitted' || variant.kind === 'control' ? fitModel(fit, snapshot.as_of, variant.terms, rotFit) : null;
      const errs = testSet.map((p) =>
        Math.abs(Math.log10(predictVariant(p, snapshot.as_of, fitted, multiples, variant, rotTest) / p.mcap_usd!)),
      );
      return round3(median(errs));
    });
  };
  for (let f = 0; f < 2; f++) {
    const errs = runSplit(folds[f]!, folds[1 - f]!);
    errs.forEach((e, vi) => errors[vi]!.push(e));
  }
  const dated = truth.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const wfErrs = runSplit(dated.slice(0, half), dated.slice(half));
  wfErrs.forEach((e, vi) => errors[vi]!.push(e));

  const at = (name: string): [number, number, number] => {
    const row = VARIANTS.findIndex((v) => v.name === name);
    return [errors[row]![0]!, errors[row]![1]!, errors[row]![2]!];
  };
  const base = at('Fitted power law on TVL');
  const beats = (name: string): boolean => {
    const e = at(name);
    return e[0] <= base[0] && e[1] <= base[1] && e[2] <= base[2] && (e[0] < base[0] || e[1] < base[1] || e[2] < base[2]);
  };
  const category_kept = beats('Power law + category adjustment');
  const growth_kept = beats('Power law + fitted growth term');
  const maturity_kept = beats('Power law + fitted maturity term');
  const keptByName = new Map<string, boolean | null>([
    ['Power law + category adjustment', category_kept],
    ['Power law + fitted growth term', growth_kept],
    ['Power law + fitted maturity term', maturity_kept],
  ]);
  const boardTerms: Terms = { category: category_kept, growth: growth_kept, maturity: maturity_kept };
  let within = 0;
  let tested = 0;
  const boardErr = (fit: SnapshotProtocol[], testSet: SnapshotProtocol[]): number => {
    const model = fitModel(fit, snapshot.as_of, boardTerms);
    const errs = testSet.map((p) => Math.abs(predictLog(p, snapshot.as_of, model, boardTerms.category) - Math.log10(p.mcap_usd!)));
    return round3(median(errs));
  };
  for (let f = 0; f < 2; f++) {
    const model = fitModel(folds[f]!, snapshot.as_of, boardTerms);
    for (const p of folds[1 - f]!) {
      const e = Math.abs(predictLog(p, snapshot.as_of, model, boardTerms.category) - Math.log10(p.mcap_usd!));
      tested++;
      if (e <= Math.log10(2)) within++;
    }
  }
  // Calibration across sizes: bucket the ground truth by TVL and compare the
  // multiple the fitted model implies against the multiple the market
  // actually recorded, bucket by bucket. A curve that only works at one size
  // would show up here.
  const boardModel = fitModel(truth, snapshot.as_of, boardTerms);
  const byTvl = [...truth].sort((a, b) => a.tvl_usd - b.tvl_usd);
  const calibration: ValidationReport['calibration'] = [];
  const quintSize = Math.ceil(byTvl.length / 5);
  for (let q = 0; q < 5; q++) {
    const slice = byTvl.slice(q * quintSize, (q + 1) * quintSize);
    if (slice.length === 0) continue;
    calibration.push({
      label: `${money(slice[0]!.tvl_usd)} - ${money(slice[slice.length - 1]!.tvl_usd)} TVL`,
      n: slice.length,
      actual_multiple: round3(median(slice.map((p) => p.mcap_usd! / p.tvl_usd))),
      fitted_multiple: round3(median(slice.map((p) => 10 ** predictLog(p, snapshot.as_of, boardModel, boardTerms.category) / p.tvl_usd))),
    });
  }
  // Sign stability of the board model's coefficients: 120 bootstrap refits
  // of the ground truth, same terms, fixed seed. Reported for the slope and
  // for the maturity term, the one fitted term the splits kept.
  const stabRand = mulberry32(20261203);
  const slopeDraws: number[] = [];
  const maturityDraws: number[] = [];
  for (let b = 0; b < 120; b++) {
    const resample = truth.map(() => truth[Math.floor(stabRand() * truth.length)]!);
    const refit = fitModel(resample, snapshot.as_of, boardTerms);
    slopeDraws.push(refit.slope);
    if (boardTerms.maturity) maturityDraws.push(refit.maturityCoef);
  }
  const stability: StabilityRow[] = [stabilityOf('Power-law slope (log TVL)', boardModel.slope, slopeDraws)];
  if (boardTerms.maturity) stability.push(stabilityOf('Maturity term', boardModel.maturityCoef, maturityDraws));
  return {
    tokenised: truth.length,
    variants: VARIANTS.map((v, vi) => ({
      name: v.name,
      fold_a: errors[vi]![0]!,
      fold_b: errors[vi]![1]!,
      wf: errors[vi]![2]!,
      kept: keptByName.get(v.name) ?? null,
    })),
    category_kept,
    growth_kept,
    maturity_kept,
    within_2x: tested === 0 ? 0 : round3(within / tested),
    board_fold_a: boardErr(folds[0]!, folds[1]!),
    board_fold_b: boardErr(folds[1]!, folds[0]!),
    board_wf: boardErr(dated.slice(0, half), dated.slice(half)),
    calibration,
    stability,
  };
}

// ---------------------------------------------------------------------------
// The odds model: a fitted logistic read of the peers' record.
// ---------------------------------------------------------------------------

/** Leave-one-out share of a protocol's category peers that already record a token, shrunk toward the global rate. */
function categoryTokenShare(p: SnapshotProtocol, snapshot: Snapshot): number {
  const globalRate = snapshot.protocols.filter((x) => !isPreToken(x)).length / Math.max(1, snapshot.protocols.length);
  const peers = snapshot.protocols.filter((x) => x.slug !== p.slug && (x.category ?? null) === (p.category ?? null));
  if (peers.length < 4) return globalRate;
  const withToken = peers.filter((x) => !isPreToken(x)).length;
  return (withToken + 4 * globalRate) / (peers.length + 4);
}

/** Odds features: [years tracked (log), size (log TVL), 7-day growth, chain count (log), category token share]. */
function oddsFeatures(p: SnapshotProtocol, asOf: string, snapshot: Snapshot): [number, number, number, number, number] {
  const age = ageDays(asOf, p.listed_at);
  const years = age === null ? 0 : Math.log10(1 + age / 365.25);
  const growth = p.change_7d === null ? 0 : Math.tanh(clamp(p.change_7d, -60, 120) / 22);
  return [years, Math.log10(p.tvl_usd / 100_000_000), growth, Math.log10(1 + p.chains.length), categoryTokenShare(p, snapshot)];
}

interface OddsSample {
  p: SnapshotProtocol;
  y: 0 | 1;
  f: [number, number, number, number, number];
}

interface LogisticFit {
  bias: number;
  coefs: [number, number, number, number, number];
  yearsFill: number;
}

const ODDS_TERMS = ['years tracked', 'size (log TVL)', '7-day TVL growth', 'chain count', 'category token share'] as const;

/** Fit a logistic regression by deterministic full-batch gradient descent. */
function fitLogistic(samples: OddsSample[], mask: boolean[]): LogisticFit {
  const dims = 5;
  const means = [0, 0, 0, 0, 0];
  const sds = [1, 1, 1, 1, 1];
  for (let d = 0; d < dims; d++) {
    if (!mask[d]) continue;
    const vals = samples.map((s) => s.f[d]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) || 1;
    means[d] = mean;
    sds[d] = sd;
  }
  const yearsVals = samples.map((s) => s.f[0]).sort((a, b) => a - b);
  const yearsFill = yearsVals[Math.floor(yearsVals.length / 2)] ?? 0;
  const baseRate = clamp(samples.reduce((a, s) => a + s.y, 0) / samples.length, 0.01, 0.99);
  let bias = Math.log(baseRate / (1 - baseRate));
  const w = [0, 0, 0, 0, 0];
  const lr = 0.1;
  const iterations = 1200;
  for (let it = 0; it < iterations; it++) {
    const grad = [0, 0, 0, 0, 0];
    let gradBias = 0;
    for (const s of samples) {
      let z = bias;
      for (let d = 0; d < dims; d++) if (mask[d]) z += w[d]! * ((s.f[d] - means[d]!) / sds[d]!);
      const pred = 1 / (1 + Math.exp(-z));
      const err = pred - s.y;
      gradBias += err;
      for (let d = 0; d < dims; d++) if (mask[d]) grad[d]! += err * ((s.f[d] - means[d]!) / sds[d]!);
    }
    bias -= (lr * gradBias) / samples.length;
    for (let d = 0; d < dims; d++) if (mask[d]) w[d]! -= (lr * grad[d]!) / samples.length;
  }
  const coefs: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let biasOrig = bias;
  for (let d = 0; d < dims; d++) {
    if (!mask[d]) continue;
    coefs[d] = w[d]! / sds[d]!;
    biasOrig -= (w[d]! * means[d]!) / sds[d]!;
  }
  return { bias: biasOrig, coefs, yearsFill };
}

function predictOdds(fit: LogisticFit, p: SnapshotProtocol, asOf: string, snapshot: Snapshot): number {
  const f = oddsFeatures(p, asOf, snapshot);
  const years = p.listed_at === null ? fit.yearsFill : f[0];
  const z = fit.bias + fit.coefs[0] * years + fit.coefs[1] * f[1] + fit.coefs[2] * f[2] + fit.coefs[3] * f[3] + fit.coefs[4] * f[4];
  return clamp(1 / (1 + Math.exp(-z)), 0.01, 0.99);
}

function brierSamples(fit: LogisticFit, samples: OddsSample[], snapshot: Snapshot): number {
  const sum = samples.reduce((a, s) => a + (predictOdds(fit, s.p, snapshot.as_of, snapshot) - s.y) ** 2, 0);
  return sum / samples.length;
}

/**
 * Validate the odds model the same way as the value model: a term ladder,
 * each term kept only if it lowers the Brier score under both a ten-fold
 * split and a walk-forward split (fit on earlier-listed peers, test on
 * later-listed ones).
 */
export function buildOdds(snapshot: Snapshot): { report: OddsReport; fit: LogisticFit } {
  const dated = snapshot.protocols.filter((p) => p.listed_at !== null);
  const samples: OddsSample[] = dated.map((p) => ({ p, y: isPreToken(p) ? 0 : 1, f: oddsFeatures(p, snapshot.as_of, snapshot) }));
  const baseRate = samples.reduce((a, s) => a + s.y, 0) / samples.length;

  const tenfoldBrier = (mask: boolean[]): number => {
    let total = 0;
    let count = 0;
    for (let fold = 0; fold < 10; fold++) {
      const testSet = samples.filter((s) => slugHash(s.p.slug) % 10 === fold);
      const train = samples.filter((s) => slugHash(s.p.slug) % 10 !== fold);
      if (testSet.length === 0 || train.length === 0) continue;
      const fit = fitLogistic(train, mask);
      total += brierSamples(fit, testSet, snapshot) * testSet.length;
      count += testSet.length;
    }
    return total / Math.max(1, count);
  };
  const sorted = [...samples].sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const half = Math.floor(sorted.length / 2);
  const wfBrier = (mask: boolean[]): number => {
    const fit = fitLogistic(sorted.slice(0, half), mask);
    return brierSamples(fit, sorted.slice(half), snapshot);
  };
  const baseBrier = (list: OddsSample[], rate: number): number =>
    list.reduce((a, s) => a + (rate - s.y) ** 2, 0) / list.length;

  const variants: OddsVariant[] = [];
  const noMask = [false, false, false, false, false];
  let current: [number, number] = [
    (() => {
      let total = 0;
      let count = 0;
      for (let fold = 0; fold < 10; fold++) {
        const testSet = samples.filter((s) => slugHash(s.p.slug) % 10 === fold);
        const train = samples.filter((s) => slugHash(s.p.slug) % 10 !== fold);
        if (testSet.length === 0 || train.length === 0) continue;
        const rate = train.reduce((a, s) => a + s.y, 0) / train.length;
        total += baseBrier(testSet, rate) * testSet.length;
        count += testSet.length;
      }
      return total / Math.max(1, count);
    })(),
    baseBrier(sorted.slice(half), sorted.slice(0, half).reduce((a, s) => a + s.y, 0) / half),
  ];
  variants.push({ name: 'Base rate of peers', tenfold: round3(current[0]), wf: round3(current[1]), kept: null });
  const brierBase = current;
  let mask = [...noMask];
  for (let t = 0; t < 5; t++) {
    const trial = [...mask];
    trial[t] = true;
    const scores: [number, number] = [tenfoldBrier(trial), wfBrier(trial)];
    const kept = scores[0] < current[0] && scores[1] < current[1];
    variants.push({ name: `+ ${ODDS_TERMS[t]}`, tenfold: round3(scores[0]), wf: round3(scores[1]), kept });
    if (kept) {
      mask = trial;
      current = scores;
    }
  }
  const fit = fitLogistic(samples, mask);
  // The record behind the odds, in plain counts: how the tokenised share of
  // dated peers rises with the years they have been tracked.
  const bucketDefs: [string, number, number][] = [
    ['Under 1 year', 0, 1],
    ['1-2 years', 1, 2],
    ['2-3 years', 2, 3],
    ['3 years or more', 3, Number.POSITIVE_INFINITY],
  ];
  const age_buckets = bucketDefs.map(([label, lo, hi]) => {
    const inBucket = samples.filter((s) => {
      const yrs = (ageDays(snapshot.as_of, s.p.listed_at) ?? 0) / 365.25;
      return yrs >= lo && yrs < hi;
    });
    const tokenised = inBucket.reduce((a, s) => a + s.y, 0);
    return { label, n: inBucket.length, tokenised, rate: inBucket.length ? round3(tokenised / inBucket.length) : 0 };
  });
  // Calibration of the odds themselves: ten-fold cross-fitted predictions
  // with the final kept terms, bucketed into fifths by predicted odds. Each
  // fifth's mean prediction is printed beside the share that actually
  // recorded a token.
  const crossPreds: { pred: number; y: number }[] = [];
  for (let fold = 0; fold < 10; fold++) {
    const testSet = samples.filter((s) => slugHash(s.p.slug) % 10 === fold);
    const train = samples.filter((s) => slugHash(s.p.slug) % 10 !== fold);
    if (testSet.length === 0 || train.length === 0) continue;
    const foldFit = fitLogistic(train, mask);
    for (const s of testSet) crossPreds.push({ pred: predictOdds(foldFit, s.p, snapshot.as_of, snapshot), y: s.y });
  }
  crossPreds.sort((a, b) => a.pred - b.pred);
  const fifthLabels = ['Lowest fifth', 'Second fifth', 'Middle fifth', 'Fourth fifth', 'Highest fifth'];
  const oddsCalibration: OddsReport['calibration'] = [];
  const fifthSize = Math.ceil(crossPreds.length / 5);
  for (let q = 0; q < 5; q++) {
    const slice = crossPreds.slice(q * fifthSize, (q + 1) * fifthSize);
    if (slice.length === 0) continue;
    oddsCalibration.push({
      label: fifthLabels[q]!,
      n: slice.length,
      predicted: round3(slice.reduce((a, s) => a + s.pred, 0) / slice.length),
      actual: round3(slice.reduce((a, s) => a + s.y, 0) / slice.length),
    });
  }
  // Sign stability of the kept odds terms, same discipline as the value
  // model: 120 bootstrap refits of the dated peers, fixed seed.
  const oddsStabRand = mulberry32(20261204);
  const yearsDraws: number[] = [];
  const catshareDraws: number[] = [];
  for (let b = 0; b < 120; b++) {
    const resample = samples.map(() => samples[Math.floor(oddsStabRand() * samples.length)]!);
    const refit = fitLogistic(resample, mask);
    if (mask[0]) yearsDraws.push(refit.coefs[0]);
    if (mask[4]) catshareDraws.push(refit.coefs[4]);
  }
  const oddsStability: StabilityRow[] = [];
  if (mask[0]) oddsStability.push(stabilityOf('Years tracked (logit)', fit.coefs[0], yearsDraws));
  if (mask[4]) oddsStability.push(stabilityOf('Category token share (logit)', fit.coefs[4], catshareDraws));
  const report: OddsReport = {
    peers: samples.length,
    base_rate: round3(baseRate),
    variants,
    kept_terms: ODDS_TERMS.filter((_, i) => mask[i]).map((t) => t),
    brier_model: round3(current[0]),
    brier_base: round3(brierBase[0]),
    coefs: {
      years: round3(fit.coefs[0]),
      tvl: round3(fit.coefs[1]),
      growth: round3(fit.coefs[2]),
      chains: round3(fit.coefs[3]),
      catshare: round3(fit.coefs[4]),
    },
    age_buckets,
    calibration: oddsCalibration,
    stability: oddsStability,
  };
  return { report, fit };
}

// ---------------------------------------------------------------------------
// Ranges from the model's own held-out residuals, and their honesty check.
// ---------------------------------------------------------------------------

interface RangeInfo {
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  rankLo: number;
  rankHi: number;
}

interface ResidualBands {
  q10: number;
  q25: number;
  q75: number;
  q90: number;
  errors: number[];
}

function bandsOf(errors: number[]): ResidualBands {
  const sorted = [...errors].sort((a, b) => a - b);
  return {
    q10: quantile(sorted, 0.1),
    q25: quantile(sorted, 0.25),
    q75: quantile(sorted, 0.75),
    q90: quantile(sorted, 0.9),
    errors,
  };
}

/**
 * Cross-fitted residuals of a set: split it in two by slug order, fit each
 * half, and record the log10 errors on the other half. No protocol's residual
 * comes from a model that saw it.
 */
function crossFitResiduals(set: SnapshotProtocol[], terms: Terms, asOf: string): ResidualBands {
  const sorted = [...set].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const halves: [SnapshotProtocol[], SnapshotProtocol[]] = [
    sorted.filter((_, i) => i % 2 === 0),
    sorted.filter((_, i) => i % 2 === 1),
  ];
  const errors: number[] = [];
  for (let h = 0; h < 2; h++) {
    const model = fitModel(halves[h]!, asOf, terms);
    for (const p of halves[1 - h]!) {
      errors.push(Math.log10(p.mcap_usd!) - predictLog(p, asOf, model, terms.category));
    }
  }
  return bandsOf(errors);
}

/**
 * The board's ranges: each protocol's launch value spread by the cross-fitted
 * residual bands, and rank ranges from bootstrap refits of the model itself
 * (resample the ground truth, refit, re-rank; seeded, so every run agrees).
 * The price bands carry the model's scatter; the rank ranges carry the
 * ranking's sensitivity to the fit.
 */
function residualRanges(
  truth: SnapshotProtocol[],
  targets: { protocol: SnapshotProtocol; launch: number; implied: number; odds: number }[],
  terms: Terms,
  asOf: string,
): Map<string, RangeInfo> {
  const bands = crossFitResiduals(truth, terms, asOf);
  const rand = mulberry32(0xc0ffee);
  const rankDraws = new Map<string, number[]>(targets.map((t) => [t.protocol.slug, []]));
  const refits = 120;
  for (let d = 0; d < refits; d++) {
    const sample: SnapshotProtocol[] = [];
    for (let i = 0; i < truth.length; i++) sample.push(truth[Math.floor(rand() * truth.length)]!);
    const model = fitModel(sample, asOf, terms);
    const rescored = targets.map((t) => ({
      slug: t.protocol.slug,
      implied: 10 ** predictLog(t.protocol, asOf, model, terms.category) * t.odds,
    }));
    rescored.sort((a, b) => b.implied - a.implied);
    rescored.forEach((s, i) => rankDraws.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, RangeInfo>();
  for (const t of targets) {
    const rks = rankDraws.get(t.protocol.slug)!.sort((a, b) => a - b);
    out.set(t.protocol.slug, {
      p10: t.launch * 10 ** bands.q10,
      p25: t.launch * 10 ** bands.q25,
      p75: t.launch * 10 ** bands.q75,
      p90: t.launch * 10 ** bands.q90,
      rankLo: quantile(rks, 0.1),
      rankHi: quantile(rks, 0.9),
    });
  }
  return out;
}

/**
 * How often held-out protocols' real caps fall inside the printed bands. The
 * bands for each fold come from cross-fitting inside the other data only, so
 * the coverage figure is itself out-of-sample.
 */
function rangeHonesty(
  truth: SnapshotProtocol[],
  terms: Terms,
  asOf: string,
): { inside2575: number; inside1090: number } {
  const folds: [SnapshotProtocol[], SnapshotProtocol[]] = [
    truth.filter((p) => slugHash(p.slug) % 2 === 0),
    truth.filter((p) => slugHash(p.slug) % 2 === 1),
  ];
  let in2575 = 0;
  let in1090 = 0;
  let total = 0;
  for (let f = 0; f < 2; f++) {
    const fit = folds[f]!;
    const testSet = folds[1 - f]!;
    const bands = crossFitResiduals(fit, terms, asOf);
    const model = fitModel(fit, asOf, terms);
    for (const p of testSet) {
      const pred = 10 ** predictLog(p, asOf, model, terms.category);
      const actual = p.mcap_usd!;
      total++;
      if (actual >= pred * 10 ** bands.q25 && actual <= pred * 10 ** bands.q75) in2575++;
      if (actual >= pred * 10 ** bands.q10 && actual <= pred * 10 ** bands.q90) in1090++;
    }
  }
  return { inside2575: total === 0 ? 0 : round3(in2575 / total), inside1090: total === 0 ? 0 : round3(in1090 / total) };
}

// ---------------------------------------------------------------------------
// Pricing, farm economics, accounting, and the board itself.
// ---------------------------------------------------------------------------

/** True when the snapshot records no token for the protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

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
 * The economics of one protocol's farm plan under the stated scenario: plan
 * size 0.02% of TVL, a 7% drop share of the implied value reaching early users
 * pro-rata, against the plan's fees and the same capital in a 4% T-bill.
 */
export function farmVerdict(p: SnapshotProtocol, age: number | null, implied: number): FarmVerdict {
  const capital = clamp(Math.round((p.tvl_usd * 0.0002) / 250) * 250, 1000, 25000);
  const weeks = age === null ? 10 : clamp(Math.round(age / 45), 8, 16);
  // Fees are transaction costs, not a share of capital: two funding moves, a
  // weekly action, a deepening move and an exit, priced by the chain's class.
  const perTx = p.chains[0] === 'Ethereum' ? 6 : 0.35;
  const fees = Math.max(3, Math.round((weeks + 4) * perTx));
  const hours = Math.round((0.5 + 0.4 * weeks) * 10) / 10;
  const slice = capital / (p.tvl_usd + capital);
  const drop = Math.round(implied * DROP_SHARE * slice);
  const tbill = Math.round(capital * TBILL_RATE * (weeks / 52));
  const net = drop - fees;
  const per_hour = Math.round((net / hours) * 100) / 100;
  const tier = net > tbill && per_hour >= 25 ? 'Farm it' : net > tbill ? 'Worth farming' : net > 0 ? 'Marginal: small size only' : 'Skip';
  return { capital, fees, hours, weeks, tier, drop, net, per_hour, tbill };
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
    `Hold the cadence for ${weeks} weeks: repeat the core action weekly (about 25 minutes a time), keep the supplied balance in place through weekends, and expect about ${money(fees)} of total fees across the whole plan.`,
    `Stay snapshot-ready: never drain the wallet to zero, keep records of every transaction hash, and re-check ${p.name}'s official channels monthly for a points or eligibility announcement.`,
    `Verdict: ${verdict.tier}. At a ${money(capital)} plan size over ${weeks} weeks, if ${p.name} launches at the board's implied value and 7% of it reaches early users pro-rata, this wallet's modelled share is about ${money(verdict.drop)} against ${money(fees)} of fees: net ${money(verdict.net)}, about ${money(Math.round(verdict.per_hour))} an hour for ${verdict.hours} hours of work, versus ${money(verdict.tbill)} from the same capital in a 4% T-bill. A zero outcome is possible; size it so that is acceptable.`,
  ];
  return steps;
}

/** Every protocol in the snapshot, accounted for exactly once. */
export function buildAccounting(snapshot: Snapshot, rankedWatch: Set<string>, rankedEarly: Set<string>, liveSlugs: Set<string>): Bucket[] {
  const buckets: Bucket[] = [
    { key: 'ranked-watchlist', label: 'Ranked: on the house watchlist', count: 0, members: [] },
    { key: 'ranked-early', label: 'Ranked: early (below the watchlist floor or off its list)', count: 0, members: [] },
    { key: 'live', label: 'Already tokenised: the 24 yardsticks shown below', count: 0, members: [] },
    { key: 'tokenised-fit', label: 'Already tokenised with a usable cap: ground truth for the fit', count: 0, members: [] },
    { key: 'tokenised-nocap', label: 'Already tokenised, no usable cap recorded: counted, not fitted', count: 0, members: [] },
    { key: 'versioned', label: 'Not ranked: a later version of a protocol that already trades', count: 0, members: [] },
    { key: 'product-category', label: 'Not ranked: bridge, staking or exchange category (a product of a traded token)', count: 0, members: [] },
    { key: 'wrapped-name', label: 'Not ranked: name marks it a wrapped or staked product', count: 0, members: [] },
    { key: 'exchange-name', label: 'Not ranked: an exchange\u2019s own product', count: 0, members: [] },
  ];
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  for (const p of snapshot.protocols) {
    let key: string;
    if (rankedWatch.has(p.slug)) key = 'ranked-watchlist';
    else if (rankedEarly.has(p.slug)) key = 'ranked-early';
    else if (!isPreToken(p)) {
      if (liveSlugs.has(p.slug)) key = 'live';
      else if (p.mcap_usd !== null && p.mcap_usd >= FIT_FLOOR_USD) key = 'tokenised-fit';
      else key = 'tokenised-nocap';
    } else key = exclusionReason(p) ?? 'ranked-early';
    const bucket = byKey.get(key)!;
    bucket.count++;
    if (key !== 'ranked-watchlist' && key !== 'ranked-early') bucket.members.push(p.name);
  }
  for (const b of buckets) b.members.sort();
  return buckets;
}

/** Score every rankable protocol, rank by implied value, and build the board. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const validated = validateModel(snapshot);
  const truth = fitSet(snapshot);
  const boardTerms: Terms = { category: validated.category_kept, growth: validated.growth_kept, maturity: validated.maturity_kept };
  const model = fitModel(truth, snapshot.as_of, boardTerms);
  const { report: oddsReport, fit: oddsFit } = buildOdds(snapshot);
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
      adjustment: validated.category_kept ? round3(10 ** (model.adjustments.get(category) ?? 0)) : 1,
    }))
    .sort((a, b) => (a.category < b.category ? -1 : 1));
  const watch = new Set(snapshot.watchlist);

  const rankable = snapshot.protocols.filter(isRankable);
  const pre: Omit<Scored, 'p10' | 'p25' | 'p75' | 'p90' | 'rank_lo' | 'rank_hi'>[] = [];
  for (const p of rankable) {
    const odds = round3(predictOdds(oddsFit, p, snapshot.as_of, snapshot));
    const base = 10 ** (model.intercept + model.slope * Math.log10(p.tvl_usd));
    const f = features(p, snapshot.as_of);
    const cat_mult = validated.category_kept ? 10 ** (model.adjustments.get(p.category ?? 'Uncategorised') ?? 0) : 1;
    const growth_mult = validated.growth_kept ? 10 ** (model.growthCoef * f[1]) : 1;
    const maturity_mult = validated.maturity_kept ? 10 ** (model.maturityCoef * f[2]) : 1;
    const launch = Math.max(1, Math.round(base * cat_mult * growth_mult * maturity_mult));
    pre.push({
      protocol: p,
      watchlist: watch.has(p.slug),
      launch,
      implied: Math.max(1, Math.round(launch * odds)),
      base: Math.round(base),
      cat_mult,
      growth_mult,
      maturity_mult,
      age_days: ageDays(snapshot.as_of, p.listed_at),
      odds,
      odds_cohort: oddsReport.peers,
    });
  }

  const ranges = residualRanges(
    truth,
    pre.map((s) => ({ protocol: s.protocol, launch: s.launch, implied: s.implied, odds: s.odds })),
    boardTerms,
    snapshot.as_of,
  );
  const honesty = rangeHonesty(truth, boardTerms, snapshot.as_of);
  const scored: Scored[] = pre.map((s) => {
    const r = ranges.get(s.protocol.slug)!;
    return {
      ...s,
      p10: Math.round(r.p10),
      p25: Math.round(r.p25),
      p75: Math.round(r.p75),
      p90: Math.round(r.p90),
      rank_lo: Math.round(r.rankLo),
      rank_hi: Math.round(r.rankHi),
    };
  });
  scored.sort((a, b) => b.implied - a.implied || b.launch - a.launch || (a.protocol.slug < b.protocol.slug ? -1 : 1));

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
    new Set(rows.filter((r) => r.watchlist).map((r) => r.protocol.slug)),
    new Set(rows.filter((r) => !r.watchlist).map((r) => r.protocol.slug)),
    new Set(live.map((p) => p.slug)),
  );

  const validation: ValidationReport = {
    ...validated,
    range_inside_25_75: honesty.inside2575,
    range_inside_10_90: honesty.inside1090,
  };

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
    odds: oddsReport,
    drop_share: DROP_SHARE,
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
      launch: r.launch,
      implied: r.implied,
      base: r.base,
      cat_mult: Math.round(r.cat_mult * 1000) / 1000,
      growth_mult: Math.round(r.growth_mult * 1000) / 1000,
      maturity_mult: Math.round(r.maturity_mult * 1000) / 1000,
      odds: r.odds,
      p10: r.p10,
      p25: r.p25,
      p75: r.p75,
      p90: r.p90,
      rank_lo: r.rank_lo,
      rank_hi: r.rank_hi,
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
