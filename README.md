# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/harmbisso608-hub/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/harmbisso608-hub/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for token launches that have not happened yet. It reads the sealed DefiLlama
snapshot (758 protocols), finds the ones that record no token, and ranks every genuine
launch candidate among them by an implied launch value — with a concrete, budgeted
farm plan for every row.

## The model

Live tokens tell us what the market pays per dollar of TVL. For each category we take
the median market-cap/TVL multiple of protocols whose token already trades, shrink it
toward the global median when the sample is thin, and apply it to a pre-token
protocol's TVL. Three adjustments follow: seven-day TVL momentum (damped to ±18%), an
age curve peaking near eighteen months tracked, and +3% per extra chain. No name is
hardcoded; every number is derived from the snapshot at run time.

The board covers all 40 watchlist protocols (the floor) plus every early find below it,
excluding wrapped, staked, bridged and exchange products with the same rule the
watchlist uses. Live tokens are shown separately as the calibration set, never ranked
as if they were still to launch.

## The dashboard

Offline, no framework: a sortable, filterable board (search, category, chain, tier,
watchlist/early toggles), a detail view per protocol showing the valuation arithmetic,
live comparables and the farm plan, a methodology panel with the category multiples in
use, and the live-token reference table.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html
```

Node 22.18+, standard library only, no network. Output: `board.json`, `data.js`,
`dashboard/`, `screenshots/`, `dossier.json`.

Implied value is this board's own claim: it prices a token *if* one launches with the
protocol's record unchanged. It does not predict whether or when, and "records no
token" is DefiLlama's record, not proof none exists.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ptm3vcq9&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
