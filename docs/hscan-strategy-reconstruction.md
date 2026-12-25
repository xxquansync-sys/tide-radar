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
