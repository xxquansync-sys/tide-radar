# HScan observed-sample replay — 2026-12-26

## Scope and source
- Source file: `data/hscan-alert-replay-2026-12.json`.
- Parsed records: 40 recent BTC/ETH alerts, 36 marked Win and 4 marked Lose.
- Recorded take-profit milestones: 170 total, maximum stage 14.
- The currently retrievable source file contains these 40 alerts only. The separate 159 closed-trade archive mentioned in earlier research notes is not present in the current Library or repository source set; no row-level entries/exits from that archive were available for this replay.
- Therefore this report does not claim to reproduce the private HScan entry formula or final close logic.

## Time alignment
- The best fit of displayed alert timestamps to OKX 5-minute candle closes is UTC+8.
- All 40 records have a corresponding candle under that offset.
- Median absolute close-price error: 0.1213%.
- 37 of 40 alert prices lie inside the corresponding candle high/low range.
- UTC+8 is an empirical price-fit hypothesis, not proof of the source application's timezone. Runtime/database timestamps remain UTC.

## Historical market data recovered
Per asset (BTC and ETH), OKX public history returned:
- 304 hourly open-interest observations;
- 304 hourly long/short account-ratio observations;
- 304 hourly spot taker buy/sell observations;
- 304 hourly derivatives taker buy/sell observations;
- 285 funding-rate observations.

All features are sampled at or before the entry timestamp. Missing values remain null. OI one-hour change is based on the closest prior hourly observations.

## Win/Lose label separation
The source maximum favorable ROI is:
- Win: 36/36 at or above +50.27%; median +272.70%; maximum +1,210.30%.
- Lose: 4/4 at or below +41.35%; median +31.25%.

This is strong evidence that the source's Win/Lose label is associated with reaching roughly +50% margin ROI (about +0.5% underlying price move at 100x). It is not evidence that HScan closes a position at +50%, nor that the second TP notification always fires.

## Entry-context comparison (direction-aligned where applicable)
| Feature | Win median | Lose median |
|---|---:|---:|
| 15m RSI | 53.02 | 72.11 |
| 1h RSI | 50.34 | 44.45 |
| 15m volume ratio | 2.47 | 5.09 |
| 24h direction-aligned return | -1.46% | +0.34% |
| 1h OI change | -0.61% | -0.68% |
| Long/short account ratio | 2.31 | 2.00 |
| Direction-aligned swap taker imbalance | -9.37% | -2.88% |
| Funding rate | 0.00004 | 0.00006 |

The OI change and funding distributions do not separate these labels strongly. RSI, volume ratio and taker-flow alignment differ more, but four negative labels are far too few to establish stable thresholds. The 40 records are selected alerts, not a complete set of positive and negative market windows, so they cannot identify the full signal-generation rule without severe selection bias.

## Observed TP milestone distribution
ROI percentages are source-reported margin ROI values; stage medians are descriptive, not guaranteed trigger thresholds.

| Stage | N | Median ROI | Min | Max |
|---:|---:|---:|---:|---:|
| 1 | 38 | 22.59% | 20.02% | 62.91% |
| 2 | 34 | 55.79% | 50.05% | 102.36% |
| 3 | 28 | 106.66% | 100.19% | 201.98% |
| 4 | 19 | 203.06% | 200.13% | 317.47% |
| 5 | 16 | 303.60% | 300.02% | 428.40% |
| 6 | 12 | 409.98% | 400.17% | 606.67% |
| 7 | 10 | 503.89% | 500.06% | 701.42% |
| 8 | 6 | 607.41% | 600.17% | 800.06% |
| 9 | 2 | 704.84% | 703.02% | 706.66% |
| 10 | 1 | 800.00% | 800.00% | 800.00% |
| 11 | 1 | 912.07% | 912.07% | 912.07% |
| 12 | 1 | 1,078.09% | 1,078.09% | 1,078.09% |
| 13 | 1 | 1,104.25% | 1,104.25% | 1,104.25% |
| 14 | 1 | 1,205.84% | 1,205.84% | 1,205.84% |

## One-minute path verification

A second replay loaded 16,700 one-minute candles each for BTC and ETH and compared the full path from each alert entry to the source-reported maximum-favorable-excursion time:
- 35 of 36 Win records crossed +50% margin ROI (+0.5% underlying move); none of the 4 Lose records did.
- The one exception was ETH-35: the source reports +50.27% maximum ROI, while the reconstructed one-minute high/low path reaches +49.94%. This is a near-threshold discrepancy, not evidence against the threshold.
- 34 of 36 Win records contain a recorded second TP milestone; no Lose record does.
- 169 of 170 recorded TP milestone prices were touched in the one-minute OHLC path by the recorded milestone minute plus one minute. One BTC stage-6 event did not reconcile and remains flagged for timestamp/price review.
- Reconstructed MFE differs from the source maximum ROI by a median absolute 1.89 margin-ROI percentage points; mean signed difference is -0.055 points.

The same path replay exposes a leverage constraint: 8 of 40 alerts experienced a maximum adverse excursion worse than -100% of initial margin under a simple 100x price-move calculation before reaching their later MFE. Several ultimately winning signals therefore would not survive an isolated 100x position without a verified stop, cross-margin buffer or other risk mechanism. This is not a recommendation to alter leverage; it means the alert MFE record cannot be treated as a realizable 100x trade PnL.

## What is and is not identifiable
Can be reconstructed with reasonable confidence:
- alert timestamp alignment hypothesis;
- entry direction and displayed entry price;
- recorded TP milestone times/prices through stage 14;
- source Win/Lose label boundary around +50% maximum favorable ROI.

Cannot be reconstructed from the 40-alert export:
- actual partial-close quantities or fractions;
- actual final close timestamp and fill price;
- protective stop/invalidation events;
- the production entry scoring thresholds and weights;
- the complete set of non-alert market windows needed to measure false positives.

The displayed “maximum ROI price/time” is a maximum favorable excursion observation, not a verified close fill. It must not be written to the ledger as realized PnL.

## Activation gate
The experimental EMA engine is not a faithful copy and must not be relabeled as one. The 10,000 USDT margin / 100x configuration can be applied to a new paper account, but a faithful trade engine still requires the missing row-level closed-trade archive or explicit HScan close/stop events. Until then, the correct production state is shadow/replay only; do not fabricate a stop, exit rule or TP reduction fraction.
