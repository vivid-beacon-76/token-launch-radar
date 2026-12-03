# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/vivid-beacon-76/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/vivid-beacon-76/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built from one sealed DefiLlama snapshot: it scans all 758 protocols in the snapshot, accounts for every one of them exactly once (ranked, already tokenised, or set aside for a stated reason), covers the full 40-protocol watchlist, and ranks the protocols that record no token yet by an implied launch value. The price of each protocol is derived, never assigned: a power law fitted by least squares on log-log axes to the snapshot's tokenised protocols (market cap against TVL) gives the base price, and three candidate terms — a per-category adjustment, a growth lean from seven-day TVL change, and a maturity lean from how long the protocol has run with no token recorded — are each kept only if they improve the model's error on held-out tokenised protocols in both of two validation folds, with the errors printed on the page next to the naive multiples model they replaced. Each row also carries token odds read off its same-category peers' record, and a farm plan costed in capital, fees and hours with a verdict. The static dashboard (no network, no framework) is sortable and filterable, with a per-protocol detail view that shows every factor behind its price. Protocols that already have a token are never ranked; the largest of them are shown separately as the yardsticks the prices come from.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <directory holding snapshot.json>
```

The program (Node 22, standard library only) writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory. Open `out/dashboard/index.html` in a browser to read the board.

---

<sub>Entered on [make.fun](https://make.fun/?ref=vf6yenpr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
