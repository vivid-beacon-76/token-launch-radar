# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/vivid-beacon-76/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/vivid-beacon-76/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built from one sealed DefiLlama snapshot: it scans all 758 protocols in the snapshot, covers the full 40-protocol watchlist, and ranks 240 protocols that record no token yet by an implied launch value. The price of each protocol is derived, never assigned: its TVL is multiplied by the median market-cap-to-TVL ratio of the already-tokenised protocols in its own category, then leaned by its seven-day TVL growth and by how long it has run with no token recorded. Every row carries a concrete farm plan with capital, cadence and duration, and the static dashboard (no network, no framework) is sortable and filterable, with a per-protocol detail view that shows the four factors behind its price. Protocols that already have a token are never ranked; the largest of them are shown separately as the yardsticks the prices come from.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <directory holding snapshot.json>
```

The program (Node 22, standard library only) writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory. Open `out/dashboard/index.html` in a browser to read the board.

---

<sub>Entered on [make.fun](https://make.fun/?ref=vf6yenpr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
