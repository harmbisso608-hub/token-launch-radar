// Token launch radar: the valuation model.
//
// Question answered: if a protocol that records no token on DefiLlama issued one today,
// what would the market plausibly pay for the whole supply, and what should a reader do
// now to be in the airdrop if it comes?
//
// Method, in one paragraph: protocols whose token already trades tell us what the market
// pays per dollar of TVL, category by category (market cap / TVL). We take each
// category's median multiple, shrink it toward the global median when the sample is
// thin, and apply it to a pre-token protocol's TVL. Three adjustments follow: seven-day
// TVL momentum, an age curve that peaks around eighteen months (old enough to be real,
// young enough that a launch is still ahead), and a small breadth bonus for running on
// several chains. Nothing is hardcoded by name: every number below is derived from the
// sealed snapshot at run time, so the same code re-ranks any future snapshot honestly.

export interface Protocol {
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
  protocols: Protocol[];
  watchlist: string[];
}

export interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  multiple: number;
  growth_factor: number;
  age_factor: number;
  chain_factor: number;
  score: number;
  tier: string;
  watchlist: boolean;
  airdrop_pool_usd: number;
  confidence: string;
  rationale: string;
}

export interface LiveRef {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  rows: Row[];
  live: LiveRef[];
  stats: Record<string, number>;
  calibration: { category: string; samples: number; median: number; used: number }[];
}

const BOARD_SIZE = 240;
const LIVE_SHOWN = 36;

// Categories that are a wrapper, a bridge or an exchange balance sheet rather than a
// protocol waiting on its own launch. Mirrors the house watchlist rule so the board
// below the floor is drawn with the same pencil as the watchlist above it.
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols or watchlist');
  }
  return raw;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A protocol records no token when DefiLlama carries neither a CoinGecko id nor a symbol. */
export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** True when the protocol is a wrapped/staked/bridged product or an exchange, not a launch candidate. */
export function isProductNotProtocol(p: Protocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  return false;
}

function ageDays(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.round(ms / 86_400_000));
}

/**
 * Age adjustment: a log-normal hump peaking near 1.5 years of tracked history.
 * A protocol tracked for a few weeks may be a relabel; one tracked for six years
 * without a token has probably decided against one. Both get discounted, gently.
 */
function ageFactor(days: number | null): number {
  if (days === null) return 0.9;
  const years = days / 365.25;
  const z = (Math.log(years + 0.25) - Math.log(1.75)) / 0.95;
  return round3(0.78 + 0.42 * Math.exp(-(z * z) / 2));
}

/** Seven-day TVL momentum, damped: a full +/-30% week moves value by at most 18%. */
function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  return round3(1 + (clamp(change7d, -30, 30) / 100) * 0.6);
}

/** Breadth: each extra chain is distribution a token launch can reward. Capped at six. */
function chainFactor(chains: string[]): number {
  return round3(1 + 0.03 * Math.min(Math.max(chains.length - 1, 0), 6));
}

interface Calibration {
  globalMedian: number;
  byCategory: Map<string, { samples: number; median: number; used: number }>;
}

/**
 * Calibrate market-cap-per-TVL multiples from protocols whose token already trades.
 * Category medians are shrunk toward the global median with a prior weight of ten
 * samples, so a category with two wild prints cannot dominate the board: a multiple
 * only earns its distance from the global median with a deep live sample behind it.
 */
function calibrate(protocols: Protocol[]): Calibration {
  const all: number[] = [];
  const grouped = new Map<string, number[]>();
  for (const p of protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const multiple = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(multiple) || multiple <= 0 || multiple > 50) continue;
    all.push(multiple);
    const key = p.category ?? 'Uncategorized';
    const list = grouped.get(key) ?? [];
    list.push(multiple);
    grouped.set(key, list);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, { samples: number; median: number; used: number }>();
  for (const [category, values] of grouped) {
    const med = median(values);
    const used = clamp((values.length * med + 10 * globalMedian) / (values.length + 10), 0.02, 2.5);
    byCategory.set(category, { samples: values.length, median: round3(med), used: round3(used) });
  }
  return { globalMedian: round3(globalMedian), byCategory };
}

function multipleFor(p: Protocol, cal: Calibration): { multiple: number; samples: number } {
  const entry = cal.byCategory.get(p.category ?? 'Uncategorized');
  if (entry === undefined) return { multiple: cal.globalMedian, samples: 0 };
  return { multiple: entry.used, samples: entry.samples };
}

const usd = (n: number): string =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}k`;

/** Starter capital scaled to protocol size: big boards are crowded, small ones are cheap to matter in. */
function budgetFor(tvl: number): number {
  if (tvl >= 5e8) return 2500;
  if (tvl >= 1e8) return 1000;
  if (tvl >= 2.5e7) return 500;
  return 250;
}

function gasNote(chain: string): string {
  if (chain === 'Ethereum') return 'batch actions on quiet-gas hours; budget $15-40 total gas';
  if (chain === 'Bitcoin') return 'fees are the cost here; budget $10-30 and avoid congestion spikes';
  if (chain === 'Solana') return 'fees are negligible; budget under $2 total';
  return `fees on ${chain} are small; budget $2-8 total gas`;
}

/**
 * A concrete farm plan per protocol: what to do, with how much, for how long, and what
 * it costs. Steps are built from the protocol's own category, chains and size, so two
 * protocols never share a plan word for word.
 */
export function farmSteps(p: Protocol, implied: number): string[] {
  const chain = p.chains[0] ?? 'its home chain';
  const budget = budgetFor(p.tvl_usd);
  const pool = Math.round(implied * 0.05);
  const cat = p.category ?? 'DeFi';
  const action: Record<string, string> = {
    Dexs: `Provide liquidity in a core ${p.name} pool on ${chain} and route 2-3 real swaps a week through it`,
    Lending: `Supply a stablecoin on ${p.name} (${chain}), borrow a small amount against it, and repay in full`,
    Yield: `Deposit into a ${p.name} vault on ${chain} and let it compound untouched between weekly top-ups`,
    'Yield Aggregator': `Route a ${p.name} vault deposit on ${chain} and harvest/reinvest rewards once a week`,
    RWA: `Buy and hold a tokenised asset through ${p.name} on ${chain}; keep the position, do not flip it`,
    Derivatives: `Open small, fully-collateralised ${p.name} positions on ${chain} and close them cleanly each week`,
    CDP: `Mint a modest stablecoin position on ${p.name} (${chain}) at a safe ratio and keep it healthy`,
    Restaking: `Restake through ${p.name} on ${chain} and delegate to an operator with a public track record`,
    'Risk Curators': `Deposit into a ${p.name}-curated vault on ${chain}; curator vaults are where points usually accrue`,
    'Onchain Capital Allocator': `Allocate into a ${p.name} strategy vault on ${chain} and stay through at least one rebalance`,
    'Basis Trading': `Hold a delta-neutral ${p.name} position on ${chain} sized so funding swings cannot liquidate it`,
    Payments: `Route real payments through ${p.name} on ${chain} weekly; volume history is the asset here`,
    Insurance: `Buy a small cover policy via ${p.name} on ${chain} and renew it once before it lapses`,
    'Collateral Markets': `Post collateral in a ${p.name} market on ${chain} and keep utilisation in the healthy band`,
  };
  const main = action[cat] ?? `Use ${p.name}'s core ${cat} product on ${chain} with real funds, weekly, and keep receipts`;
  const secondChain = p.chains[1];
  const steps = [
    `Start with about $${budget} you can leave parked for 8-12 weeks; ${gasNote(chain)}. One wallet, your own funds, no borrowed size.`,
    `${main}. Size near $${budget} puts you above dust filters without crowding a ${usd(p.tvl_usd)} TVL protocol.`,
    secondChain
      ? `Repeat the same action once on ${secondChain}: multi-chain history is the cheapest sybil-resistance signal there is.`
      : `Spread activity across at least 6 different weeks on ${chain}; a single-day burst reads as farming, a habit reads as a user.`,
    `Keep a simple log: dates, amounts, tx hashes. If ${p.name} ever opens a claim or an appeal form, this log is your evidence.`,
    `Watch for a points page, a foundation account or governance forum from ${p.name}; register the same wallet the day it appears, not after a snapshot is rumoured.`,
    `Budget the exit too: a 5% community allocation on our ${usd(implied)} implied value is a ${usd(pool)} pool, so even a small share repays the gas; if TVL halves for two straight weeks, withdraw and move on.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 597)}...` : s));
}

function rationale(p: Protocol, multiple: number, samples: number, days: number | null): string {
  const age = days === null ? 'untracked age' : `${(days / 365.25).toFixed(1)}y tracked`;
  const growth = p.change_7d === null ? 'no 7d print' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% TVL in 7d`;
  const basis = samples > 0 ? `${p.category ?? 'category'} median of ${samples} live tokens` : 'global live-token median';
  return `${usd(p.tvl_usd)} TVL x ${multiple.toFixed(2)} (${basis}), ${growth}, ${age}, ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}.`;
}

/** Build the ranked board plus the live-token reference set the page shows separately. */
export function buildRadar(snapshot: Snapshot): Radar {
  const cal = calibrate(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);

  const candidates = snapshot.protocols.filter(
    (p) => recordsNoToken(p) && (watchlist.has(p.slug) || !isProductNotProtocol(p)),
  );

  const scored = candidates.map((p) => {
    const { multiple, samples } = multipleFor(p, cal);
    const days = ageDays(p, snapshot.as_of);
    const gf = growthFactor(p.change_7d);
    const af = ageFactor(days);
    const cf = chainFactor(p.chains);
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * gf * af * cf));
    return { p, multiple, samples, days, gf, af, cf, implied };
  });

  // The watchlist is a floor: every watchlist protocol is on the board even if the
  // model ranks it below the cut; the remaining seats go to the best early finds.
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const chosen: typeof scored = [];
  const seen = new Set<string>();
  for (const s of scored) {
    if (watchlist.has(s.p.slug)) {
      chosen.push(s);
      seen.add(s.p.slug);
    }
  }
  for (const s of scored) {
    if (chosen.length >= BOARD_SIZE) break;
    if (seen.has(s.p.slug)) continue;
    chosen.push(s);
    seen.add(s.p.slug);
  }
  chosen.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const logMin = Math.log(Math.max(1, chosen[chosen.length - 1]!.implied));
  const logMax = Math.log(chosen[0]!.implied);
  const rows: Row[] = chosen.map((s, i) => {
    const rank = i + 1;
    const logNorm = logMax > logMin ? (Math.log(s.implied) - logMin) / (logMax - logMin) : 1;
    const growthNorm = s.p.change_7d === null ? 0.5 : clamp((s.p.change_7d + 15) / 30, 0, 1);
    const score = Math.round(58 * logNorm + 18 * growthNorm + 14 * ((s.af - 0.78) / 0.42) + 10 * ((s.cf - 1) / 0.18));
    return {
      slug: s.p.slug,
      name: s.p.name,
      rank,
      implied_value_usd: s.implied,
      farm_steps: farmSteps(s.p, s.implied),
      category: s.p.category ?? 'Uncategorized',
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      age_days: s.days,
      multiple: round3(s.multiple),
      growth_factor: s.gf,
      age_factor: s.af,
      chain_factor: s.cf,
      score: clamp(score, 1, 100),
      tier: rank <= 10 ? 'S' : rank <= 40 ? 'A' : rank <= 120 ? 'B' : 'C',
      watchlist: watchlist.has(s.p.slug),
      airdrop_pool_usd: Math.round(s.implied * 0.05),
      confidence: s.samples >= 8 ? 'high' : s.samples >= 3 ? 'medium' : 'low',
      rationale: rationale(s.p, s.multiple, s.samples, s.days),
    };
  });

  const live: LiveRef[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category ?? 'Uncategorized',
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: round3(p.mcap_usd! / p.tvl_usd),
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd)
    .slice(0, LIVE_SHOWN);

  const preToken = snapshot.protocols.filter(recordsNoToken).length;
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    rows,
    live,
    stats: {
      protocols: snapshot.protocols.length,
      pre_token: preToken,
      live_tokens: snapshot.protocols.length - preToken,
      watchlist: snapshot.watchlist.length,
      board_rows: rows.length,
      early_rows: rows.filter((r) => !r.watchlist).length,
      global_median_multiple: cal.globalMedian,
      board_implied_total: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
    },
    calibration: [...cal.byCategory.entries()]
      .map(([category, v]) => ({ category, samples: v.samples, median: v.median, used: v.used }))
      .sort((a, b) => b.samples - a.samples),
  };
}

/** Self-check against the gate's board rules; returns the first problem or null. */
export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seenSlugs = new Set<string>();
  const seenRanks = new Set<number>();
  let previous = Number.POSITIVE_INFINITY;
  for (const row of [...rows].sort((a, b) => a.rank - b.rank)) {
    if (!slugs.has(row.slug)) return `slug ${row.slug} is not in the snapshot`;
    if (seenSlugs.has(row.slug)) return `slug ${row.slug} appears twice`;
    seenSlugs.add(row.slug);
    if (seenRanks.has(row.rank) || row.rank < 1 || row.rank > rows.length) return `rank ${row.rank} is not 1..N once each`;
    seenRanks.add(row.rank);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} implied value is not a positive whole number`;
    if (row.implied_value_usd > previous) return `implied value rises at rank ${row.rank}`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} farm_steps outside 3-12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${row.slug} farm step of ${len} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seenSlugs.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size === 1) return 'every implied value is the same';
  return null;
}

/** The dashboard's data as a script the static page loads from beside itself. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

export { round2 };
