# HScan-style BTC/ETH signal reconstruction for TIDELINE

## Product boundary
This is a paper-signal and paper-trade tracker. It never submits exchange orders and never requires private exchange credentials. The configured universe is BTC-USDT-SWAP, ETH-USDT-SWAP, and WLD-USDT-SWAP. Leverage is fixed at 100x for the paper PnL calculation.

## What is publicly documented by HunterScan
The public HunterScan product material describes:
- a market-wide radar scan advertised at 5-second intervals;
- separate long and short radar pools;
- price, open interest, turnover/volume, funding rate, long/short ratio, spot flows, and derivatives flows as confirmation dimensions;
- long radar candidates based on price, OI, turnover, and volatility structure;
- short radar candidates based on fading attention/heat, falling out of the heat ranking, and continued downside;
- wave/round tracking and historical archive comparison;
- staged TP events and open/TP/close notifications in the BTC/ETH quantitative-alert area.

The public material does not publish the production thresholds, feature weights, exact wave segmentation, entry confirmation timing, stop logic, TP ladder formula, or win/loss classification formula. These are proprietary/undocumented and cannot be claimed as exact from the public page alone.

## Reconstruction inputs
The user's supplied archives are the calibration set:
- 159 closed BTC/ETH examples with direction, entry, exit, exit label, ROI, time and PnL.
- 40 recent BTC/ETH radar alerts with alert price/time, TP milestones, maximum ROI and Win/Lose outcome.

The 159 closed examples are outcome labels, not raw market feature snapshots. The 40 radar examples are a small, selected recent sample. Neither alone identifies the original scoring function. Avoid fitting only to the winning examples or using future prices to create entry features.

## Empirical findings from the supplied archives

A deterministic parse of the supplied 159-row closed-trade table and the 39 recent BTC/ETH alert records that expose a complete final outcome produced these observations:

- The 159 closed trades use a 20x ROI label in the source table. Entry timestamps fall on 15-minute boundaries. Their take-profit exits have a median underlying price move of about +1.21%; stop-loss exits have a median adverse underlying move of about -1.26%. These are descriptive statistics for the historical 20x sample, not safe 100x stop distances.
- The recent alert sample's staged TP milestones cluster around margin ROI thresholds of +20%, +50%, +100%, +200%, +300%, +400%, +500%, and +600% (and higher for extended runs). Observed median milestones were approximately +22.9%, +55.2%, +107.2%, +203.1%, +302.6%, +409.1%, +503.8%, and +607.0%.
- Among 39 records with a parseable final result, all 33 Win labels had maximum ROI at or above +50.27%, while all 6 Lose labels had maximum ROI at or below +41.35%. This strongly suggests that reaching the second TP tier near +50% is a key Win/Lose classification threshold. It is an inference from a small, selected sample, not a published HScan rule.
- The observed 100x ROI milestones translate approximately to underlying price moves of +0.20%, +0.50%, +1%, +2%, +3%, +4%, +5%, and +6%, direction-adjusted. Exact fills, fees and price precision explain some dispersion.
- The 159 historical trades' realized ROI divided by underlying price movement has a median near 19.4, with a broad range. Therefore the source's "20x" label is approximate and should not be used as a hard-coded PnL conversion without modeling its margin/fee assumptions.

For the 100x paper tracker, the staged target levels can be reconstructed with much higher confidence than the entry scoring or protective exit logic. Do not copy the 20x historical stop distances into a 100x model. The 100x stop/invalidation model must be separately validated against adverse excursion data and liquidation-distance constraints.

## Required signal engine stages
1. Acquire timestamped market inputs for each symbol: OHLCV/turnover, price changes, OI level/change, funding, long/short ratio, spot taker flow, perp taker flow, and liquidity/spread quality.
2. Normalize each feature by its own trailing distribution and asset-specific baseline. Absolute BTC thresholds must not be copied directly to WLD.
3. Build separate long and short candidate scores. Keep raw factors and source-quality flags with every candidate.
4. Require confirmation using price/OI/turnover plus funding, long/short ratio and spot-vs-perp flow context. Missing feeds must reduce confidence or block a "confirmed" status, not be silently treated as zero.
5. Track signal waves/rounds by symbol and direction. Deduplicate repeated scans into one wave; preserve re-activation as a new wave.
6. On confirmed signal, create a paper trade and open alert atomically/idempotently. A signal must not be opened twice.
7. Evaluate staged TP milestones and protective exit rules from subsequent market data only. Persist every milestone and final close event.
8. Calculate gross PnL, fees, funding, net PnL, and margin ROI separately.

## Paper PnL conventions
Default virtual margin is 100 USDT per position, configurable in the engine settings. At 100x, notional = 10,000 USDT. For a long, gross PnL = quantity * (exit - entry); for a short, gross PnL = quantity * (entry - exit). Margin ROI = net PnL / margin * 100. Price move %, margin ROI %, and USDT PnL are distinct fields. Fees and funding must be explicitly modeled; if unavailable, mark them as estimated or omitted.

## Validation gates
- Replay all 159 historical closed examples and 40 radar examples without look-ahead leakage.
- Compare signal time, direction, entry price, staged TP times/prices, exit time/price and Win/Lose labels.
- Report per-symbol and per-direction precision/recall, timing error, TP milestone error, and PnL error.
- Keep BTC/ETH validation separate from WLD extension. WLD must remain in shadow mode until its own historical replay is complete.
- Do not claim "exact HScan replica" until an independent sample reproduces both entries and exits within declared tolerances.

## Implemented experimental paper engine (v0.1)

The current implementation is intentionally labeled experimental and is not the HScan production algorithm. It scans BTC, ETH and WLD perpetual swaps on a five-minute GitHub Actions schedule, using 15-minute OKX candles and contract taker-volume imbalance. Its candidate score uses EMA9/EMA21 alignment, close relative to EMA9, short-horizon momentum, relative volume and taker buy/sell imbalance. A score of at least 4/5 creates a paper entry when the engine is enabled.

Paper positions use 100 USDT virtual margin and 100x leverage (10,000 USDT notional). The current protective stop is a 0.55% adverse underlying move, and the eight take-profit price-move milestones are 0.20%, 0.50%, 1%, 2%, 3%, 4%, 5% and 6%. TP reductions are staged against the original quantity; the event ledger stores each partial close against the originating trade. A confirmed opposite signal closes the remaining original position; it is not counted as a separate trade. A later entry in the opposite direction is a separate position.

The fee model is a configurable estimate (currently 0.05% per fill), not an assertion of actual OKX fees. Funding is not yet accrued into paper PnL. The engine currently uses five-minute scheduled scans, not HScan's advertised five-second cadence. It is not a faithful replication, and its thresholds are hypotheses for forward paper testing only. WLD is included in the same provisional rules but requires separate calibration.
