# HScan strategy reconstruction — evidence-based status

## Product boundary
TIDELINE is a paper-signal / paper-trade research system. It never submits exchange orders and does not use private exchange credentials.

## What is publicly documented about HunterScan
Public HunterScan material describes a market-wide radar, separate long/short pools, AI capital validation and historical wave/round analysis. Publicly named market dimensions include price, open interest (OI), turnover/volume, funding, long/short account ratio, spot flow and derivatives flow.

Public pages do not publish the production thresholds, feature weights, exact wave segmentation, entry confirmation formula, stop/invalidation rules, partial-close quantities or final exit logic. This work is therefore an evidence-based reconstruction, not a source-code clone.

## Data actually available in the current Library
The only currently retrievable HScan raw export is `粘贴的文本 (1).txt`, normalized into `data/hscan-alert-replay-2026-12.json`:
- 40 recent BTC/ETH alerts: 36 Win, 4 Lose.
- 170 recorded TP milestone events across those alerts.
- The highest observed milestone is TP14.
- Each alert includes direction, displayed entry price/time, recorded TP milestone time/price, maximum ROI price/time and Win/Lose label.

A separate 159-row closed-trade archive was referred to in earlier discussions, but its raw file and row-level contents are not present in the currently accessible Library or repository. The earlier claim that it had been recovered as a file is not verifiable. Do not build stop/exit logic from an unavailable archive or from invented aggregates.

## Historical replay
The replay is implemented in `scripts/replay-hscan-history.mjs` and executed by `.github/workflows/hscan-history-replay.yml`.

### Time alignment
- Empirical best fit: displayed timestamps interpreted as UTC+8, then converted to UTC.
- 40/40 alerts matched a corresponding OKX 5-minute candle.
- Median absolute close-price error: 0.1213%.
- 37/40 entry prices fell inside the matched candle's high/low range.
- UTC+8 is a price-fit hypothesis, not definitive proof of the source application's timezone. Runtime and database timestamps remain UTC.

### Historical inputs recovered per asset
For BTC and ETH, OKX public historical APIs returned:
- 16,700 one-minute candles;
- 3,400 five-minute candles;
- 1,169/1,170 fifteen-minute candles;
- 293 hourly candles;
- 304 hourly OI observations;
- 304 hourly long/short account-ratio observations;
- 304 hourly spot taker buy/sell observations;
- 304 hourly derivatives taker buy/sell observations;
- 285 funding-rate rows returned by the history endpoint; all 40 alert timestamps had a prior funding observation within the 36-hour freshness window.

Every feature is aligned at or before the alert time. Missing values are null, not zero.

### Win/Lose evidence
Source maximum favorable ROI:
- Win: 36/36 at or above +50.27%; median +272.70%; maximum +1,210.30%.
- Lose: 4/4 at or below +41.35%; median +31.25%.

One-minute OHLC path replay:
- 35/36 Win alerts crossed +50% margin ROI (approximately +0.5% underlying move at 100x); 0/4 Lose alerts did.
- The remaining Win record's source ROI is +50.27%; reconstructed candle path reaches +49.94%, a near-threshold difference.
- 34/36 Win records contain a second TP event; none of the Lose records do.
- 169/170 TP event prices were touched by the recorded event minute plus one minute; one BTC TP6 event remains unreconciled.
- Median absolute difference between source MFE and reconstructed one-minute MFE: 1.89 margin-ROI percentage points; mean signed difference: -0.055 points.

This strongly suggests the displayed Win/Lose label is associated with maximum favorable ROI reaching approximately +50%. It does not prove a +50% exit rule or actual TP2 execution.

### TP milestone distribution
These are source-reported margin ROI values, not actual close fills or guaranteed trigger thresholds.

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

### Entry-context comparison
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

The four negative examples are too few to establish stable entry thresholds. The 40 records are selected alerts, not a full positive/negative market-window sample, so they cannot identify false-positive rates or the production signal-generation rule.

## Leverage and adverse excursion
The one-minute replay found a median maximum adverse excursion of approximately -37.05 margin-ROI percentage points; 8/40 records had adverse excursions worse than -100% under a simple 100x price-move calculation, even though their later maximum favorable excursion was positive.

This means the source alert's later MFE cannot be treated as a realizable isolated 100x paper-trade result without a verified stop, liquidation model or cross-margin buffer. Do not infer a stop price from MFE. Do not copy the 20x stop-distance aggregates previously described in notes into a 100x account.

## What is identifiable
Higher-confidence observations:
- displayed entry time and direction;
- entry reference price;
- TP milestone times/prices, including extended milestones through TP14;
- a Win/Lose outcome boundary near +50% maximum favorable margin ROI.

Not identifiable from this export:
- exact production entry scoring/thresholds;
- partial-close sizes or fractions at each milestone;
- protective stop/invalidation event;
- actual final close time and fill price;
- funding and fee accounting used by HScan;
- whether the source positions used isolated or cross margin.

The source's "maximum ROI price/time" is a maximum favorable excursion, not a verified close fill. It must never be written as realized PnL.

## Engine activation gate
The existing `hscan-reconstruction-v0.1-experimental` engine is not a faithful copy; it uses EMA momentum checks, a 0.55% stop, eight TP stages, fixed TP fractions and 100 USDT margin. The database engine remains disabled.

The user's target paper configuration is 10,000 USDT margin per position and 100x leverage (1,000,000 USDT notional). This configuration has not been applied to a new trading engine.

Do not enable a replacement that fabricates an entry formula, stop, TP reduction fractions or final exit rule. The current evidence supports a replay/monitoring implementation and TP milestone tracking, but not a complete autonomous trade engine. The missing 159-row closed-trade archive or equivalent explicit open/TP/close/stop event data is required to reproduce actual exits.
