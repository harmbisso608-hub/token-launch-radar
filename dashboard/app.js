/* Token Launch Radar dashboard.
   Reads window.RADAR from ../data.js (written by main.ts from the sealed snapshot),
   renders the ranked pre-token board, filters, a per-protocol detail view with the
   valuation arithmetic and farm plan, the methodology, and the live-token reference
   set the multiples were calibrated from. No network, no framework. */
'use strict';

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function usd(n) {
  if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'k';
  return '$' + Math.round(n);
}
function pct(x) {
  if (x === null || x === undefined) return '<span class="flat">—</span>';
  const cls = x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat';
  return '<span class="' + cls + '">' + (x > 0 ? '+' : '') + x.toFixed(1) + '%</span>';
}
function age(days) {
  if (days === null) return '—';
  return days >= 365 ? (days / 365.25).toFixed(1) + 'y' : Math.round(days / 30.4) + 'mo';
}

/* ---------- header + stats ---------- */
$('meta').innerHTML =
  'Snapshot <b>' + esc(R.as_of) + '</b> · sealed DefiLlama fetch<br>' +
  'Watchlist floor <b>' + usd(R.floor_usd) + '</b> TVL · board <b>' + R.rows.length + '</b> protocols';

const S = R.stats;
$('stats').innerHTML = [
  [S.protocols, 'protocols scanned', ''],
  [S.pre_token, 'record no token', ''],
  [S.watchlist, 'on the watchlist', ''],
  [S.early_rows, 'early finds below the floor', ''],
  [S.global_median_multiple.toFixed(2) + '×', 'median live mcap / TVL', 'amber'],
  [usd(S.board_implied_total), 'board implied value', 'amber'],
].map(([v, k, cls]) => '<div class="stat"><div class="v ' + cls + '">' + v + '</div><div class="k">' + k + '</div></div>').join('');

/* ---------- filter options ---------- */
function fillSelect(id, values, allLabel) {
  $(id).innerHTML = '<option value="">' + allLabel + '</option>' +
    values.map((v) => '<option>' + esc(v) + '</option>').join('');
}
fillSelect('cat', [...new Set(R.rows.map((r) => r.category))].sort(), 'All categories');
const chainCounts = new Map();
for (const r of R.rows) for (const c of r.chains) chainCounts.set(c, (chainCounts.get(c) || 0) + 1);
fillSelect('chain', [...chainCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([c]) => c), 'All chains');

/* ---------- board ---------- */
let selectedSlug = R.rows[0].slug;

function visibleRows() {
  const q = $('q').value.trim().toLowerCase();
  const cat = $('cat').value, chain = $('chain').value, tier = $('tier').value;
  const watchOnly = $('watchOnly').checked, earlyOnly = $('earlyOnly').checked;
  let rows = R.rows.filter((r) =>
    (!cat || r.category === cat) &&
    (!chain || r.chains.includes(chain)) &&
    (!tier || r.tier === tier) &&
    (!watchOnly || r.watchlist) &&
    (!earlyOnly || !r.watchlist) &&
    (!q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
  const sort = $('sort').value;
  const key = {
    rank: (r) => r.rank,
    tvl: (r) => -r.tvl_usd,
    growth: (r) => -(r.change_7d === null ? -999 : r.change_7d),
    score: (r) => -r.score,
    multiple: (r) => -r.multiple,
  }[sort];
  return rows.sort((a, b) => key(a) - key(b) || a.rank - b.rank);
}

function rowHtml(r) {
  const badge = r.watchlist
    ? ' <span class="badge watch">watchlist</span>'
    : ' <span class="badge early">early</span>';
  return '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === selectedSlug ? ' class="selected"' : '') + '>' +
    '<td class="num rank">' + r.rank + '</td>' +
    '<td class="proto"><b>' + esc(r.name) + '</b>' + badge +
      '<span class="slug">' + esc(r.slug) + ' · <span class="chains">' + esc(r.chains.slice(0, 3).join(', ')) +
      (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</span></span></td>' +
    '<td>' + esc(r.category) + '</td>' +
    '<td class="num">' + usd(r.tvl_usd) + '</td>' +
    '<td class="num">' + pct(r.change_7d) + '</td>' +
    '<td class="num">' + age(r.age_days) + '</td>' +
    '<td class="num value">' + usd(r.implied_value_usd) + '</td>' +
    '<td class="num">' + r.multiple.toFixed(2) + '×</td>' +
    '<td><div class="scoreBar"><div class="track"><div class="fill" style="width:' + r.score + '%"></div></div>' + r.score + '</div></td>' +
    '<td><span class="tier ' + r.tier + '">' + r.tier + '</span></td></tr>';
}

function renderBoard() {
  const rows = visibleRows();
  $('rows').innerHTML = rows.map(rowHtml).join('');
  $('empty').hidden = rows.length > 0;
  $('count').textContent = rows.length + ' of ' + R.rows.length + ' protocols';
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => { selectedSlug = tr.dataset.slug; renderBoard(); renderDetail(); });
  }
}

/* ---------- detail ---------- */
function comparables(row) {
  return R.live.filter((l) => l.category === row.category).slice(0, 4);
}

function renderDetail() {
  const r = R.rows.find((x) => x.slug === selectedSlug) || R.rows[0];
  const comps = comparables(r);
  const compHtml = comps.length
    ? '<h3>Live comparables in ' + esc(r.category) + '</h3><table><thead><tr><th>Token</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">×TVL</th></tr></thead><tbody>' +
      comps.map((l) => '<tr><td>' + esc(l.name) + (l.symbol ? ' <span class="note">' + esc(l.symbol) + '</span>' : '') +
        '</td><td class="num">' + usd(l.tvl_usd) + '</td><td class="num">' + usd(l.mcap_usd) +
        '</td><td class="num">' + l.multiple.toFixed(2) + '×</td></tr>').join('') + '</tbody></table>'
    : '<p class="note">No live token in this category carries a market cap in the snapshot, so the multiple falls back to the global median.</p>';

  $('detail').innerHTML =
    '<div class="head"><div><h2>' + esc(r.name) + '</h2>' +
    '<div class="sub">#' + r.rank + ' · ' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) + '</div></div>' +
    '<span class="tier ' + r.tier + '">' + r.tier + '</span></div>' +
    '<p class="bigValue">' + usd(r.implied_value_usd) + ' <small>implied launch value</small></p>' +
    '<p class="note">' + esc(r.rationale) + ' Confidence: ' + r.confidence + '.</p>' +
    '<h3>The arithmetic</h3><div class="formula">TVL ' + usd(r.tvl_usd) +
      '\n× ' + r.multiple.toFixed(3) + '  category mcap/TVL multiple (live tokens)' +
      '\n× ' + r.growth_factor.toFixed(3) + '  7d momentum (' + (r.change_7d === null ? 'unreported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + ')' +
      '\n× ' + r.age_factor.toFixed(3) + '  age curve (' + age(r.age_days) + ' tracked)' +
      '\n× ' + r.chain_factor.toFixed(3) + '  breadth (' + r.chains.length + ' chains)' +
      '\n= ' + usd(r.implied_value_usd) + ' implied value</div>' +
    '<dl class="kv">' +
      '<dt>Radar score</dt><dd>' + r.score + ' / 100</dd>' +
      '<dt>TVL</dt><dd>' + usd(r.tvl_usd) + '</dd>' +
      '<dt>7-day TVL change</dt><dd>' + (r.change_7d === null ? 'unreported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%') + '</dd>' +
      '<dt>Tracked for</dt><dd>' + (r.age_days === null ? 'unknown' : r.age_days + ' days') + '</dd>' +
      '<dt>5% community pool</dt><dd>' + usd(r.airdrop_pool_usd) + '</dd>' +
      '<dt>Status</dt><dd>' + (r.watchlist ? 'watchlist (above the floor)' : 'early find (below the floor)') + '</dd>' +
    '</dl>' +
    '<h3>How to farm it</h3><ol class="steps">' +
      r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    compHtml +
    '<p class="note">One wallet, your own funds, activity spread over weeks. Splitting across wallets to multiply a claim is the fastest way to be filtered out of one.</p>';
}

/* ---------- methodology + live reference ---------- */
function renderPanels() {
  const topCal = R.calibration.filter((c) => c.samples >= 3).slice(0, 8);
  $('method').innerHTML =
    '<h2>How the radar prices a launch that has not happened</h2>' +
    '<p><b>1. Calibrate on live tokens.</b> ' + S.live_tokens + ' protocols in the snapshot already trade. ' +
    'For each category we take the median market-cap-per-TVL multiple and shrink it toward the global median (' +
    S.global_median_multiple.toFixed(2) + '×) when the sample is thin, so two wild prints cannot run the board.</p>' +
    '<p><b>2. Apply to pre-token TVL.</b> Implied value = TVL × category multiple, then three adjustments: ' +
    'seven-day momentum (damped, ±18% at most), an age curve peaking near eighteen months tracked, and +3% per extra chain.</p>' +
    '<p><b>3. Cover the floor, hunt below it.</b> All ' + S.watchlist + ' watchlist protocols are on the board; the other ' +
    S.early_rows + ' rows are early finds the floor leaves out. Wrapped, staked, bridged and exchange products are excluded with the same rule the watchlist uses.</p>' +
    '<p><b>4. Farm plans carry a budget.</b> Every row states starting capital scaled to protocol size, a weekly action, ' +
    'gas budget by chain, an 8–12 week horizon and an exit rule. A 5% community allocation on the implied value sizes the prize.</p>' +
    '<h3>Category multiples in use</h3><table><thead><tr><th>Category</th><th class="num">Live samples</th><th class="num">Median ×TVL</th><th class="num">Used</th></tr></thead><tbody>' +
    topCal.map((c) => '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.samples + '</td><td class="num">' +
      c.median.toFixed(2) + '×</td><td class="num">' + c.used.toFixed(2) + '×</td></tr>').join('') +
    '</tbody></table>';

  $('live').innerHTML =
    '<h2>Already launched — the calibration set</h2>' +
    '<p>These tokens trade today, so they are <b>not</b> on the board. They exist here so the multiples above can be audited: ' +
    'this is what the market actually pays per dollar of TVL.</p>' +
    '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">×TVL</th></tr></thead><tbody>' +
    R.live.slice(0, 14).map((l) => '<tr><td>' + esc(l.name) + (l.symbol ? ' <span class="note">' + esc(l.symbol) + '</span>' : '') +
      '</td><td>' + esc(l.category) + '</td><td class="num">' + usd(l.tvl_usd) + '</td><td class="num">' + usd(l.mcap_usd) +
      '</td><td class="num">' + l.multiple.toFixed(2) + '×</td></tr>').join('') +
    '</tbody></table><p class="note">Largest live tokens by market cap in the snapshot. The board above prices tomorrow\u2019s launches with today\u2019s multiples.</p>';
}

for (const id of ['q', 'cat', 'chain', 'tier', 'sort', 'watchOnly', 'earlyOnly']) {
  $(id).addEventListener('input', renderBoard);
  $(id).addEventListener('change', renderBoard);
}
/* Keyboard: "/" jumps to search, arrows walk the visible board and update the detail. */
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && document.activeElement !== $('q')) {
    event.preventDefault();
    $('q').focus();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const rows = visibleRows();
  const at = rows.findIndex((r) => r.slug === selectedSlug);
  const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
  if (next) {
    event.preventDefault();
    selectedSlug = next.slug;
    renderBoard();
    renderDetail();
    const tr = document.querySelector('#rows tr.selected');
    if (tr) tr.scrollIntoView({ block: 'nearest' });
  }
});
renderBoard();
renderDetail();
renderPanels();
