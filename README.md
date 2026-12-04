# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/vivid-beacon-76/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/vivid-beacon-76/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built from one sealed DefiLlama snapshot: it scans all 758 protocols in the snapshot, accounts for every one of them exactly once (ranked, already tokenised, or set aside for a stated reason), covers the full 40-protocol watchlist, and ranks the protocols that record no token yet by an implied value: what a launch would be worth, weighted by the odds of one happening. Both halves of that figure are fitted models, and both are held to the same standard — every term must earn its place out-of-sample, and the page prints the evidence. The launch value is a power law fitted by least squares on log-log axes to the snapshot's tokenised protocols, with candidate terms (a per-category adjustment, a fitted growth term, a fitted maturity term) kept only if they lower the held-out pricing miss under three splits: two random folds and a walk-forward split (fit on earlier-listed tokens, price the later ones). The odds are a logistic model fitted on every dated protocol in the snapshot, its terms kept only if they lower the Brier score under a ten-fold and a walk-forward split. A shuffled control term is tested too, and must not help. Each price prints a P25-P75 and P10-P90 range built from the model's cross-fitted residuals, with the ranges' own out-of-sample coverage printed beside them, and a rank range from bootstrap refits. The evidence panel also prints the raw record behind the odds (dated peers bucketed by years tracked), a calibration table for the odds (cross-fitted predictions against actual tokenised shares, in fifths), a calibration table for the value curve (fitted against actual cap-to-TVL multiples, bucketed by size), and a bootstrap sign-stability table for every kept coefficient (120 seeded refits; the weakest kept term's flip count is printed, not hidden). Each row's farm plan is costed under one stated scenario (a 7% drop share, a plan size of 0.02% of TVL, transaction fees priced by chain) and ends in a verdict with the net of fees, the hourly rate, and the same capital's T-bill comparison; the dashboard's scenario sliders recompute every verdict live under other assumptions while the printed steps keep the stated scenario. The static dashboard (no network, no framework) is sortable and filterable, with a per-protocol detail view that decomposes every figure. Protocols that already have a token are never ranked; the largest of them are shown separately as the yardsticks the prices come from.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <directory holding snapshot.json>
```

The program (Node 22, standard library only) writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory. Open `out/dashboard/index.html` in a browser to read the board.

---

<sub>Entered on [make.fun](https://make.fun/?ref=vf6yenpr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
