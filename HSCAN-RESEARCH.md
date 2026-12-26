# HScan-style reconstruction research notes

Updated: 2026-12-25

## 1. What is publicly documented about HunterScan

The public HunterScan product pages describe a research workflow, not a fully disclosed trading algorithm:

1. **Radar discovery** — scan the market for unusual price, open-interest (OI), turnover and volatility structures.
2. **Capital validation** — compare price, OI, turnover, funding, long/short account ratio, spot taker flow and derivatives taker flow. The stated purpose is to look for capital-flow confirmation, leadership and divergence.
3. **Historical archive** — compare the same asset's previous radar waves, including W1–Wn, reactivation after dormancy and failed waves.

The public product map describes:
- Long radar: long-side candidates based on price, OI, turnover and volatility structure.
- Short radar: cooling heat, radar exits and continued downside.
- AI capital tools: price/OI/volume/funding/long-short/spot-flow/perpetual-flow comparisons.
- Archive: per-asset wave history, historical comparisons and second starts.
- The official site claims a five-second scan of the full market. That is a product claim, not independently verified runtime evidence.

Official reference: https://hscan.app/marketing/index.html

## 2. What is not publicly disclosed

The public pages do not provide:
- exact signal thresholds or weights;
- exact heat-score formula;
- exact entry/exit conditions for a radar card;
- exact W1/W2/Wn increment rule;
- exact expiry, hysteresis or out-of-radar timing;
- complete historical raw snapshots needed to reproduce the output.

Therefore this implementation is an **HScan-style experimental reconstruction**, not a source-code clone and not a claim to have recovered HunterScan's internal formula.

## 3. Current TIDELINE baseline audit

Before this change, the paper engine:
- scanned only BTC, ETH and WLD;
- used 15-minute EMA9/EMA21, close-vs-EMA, short momentum, relative volume and taker imbalance;
- required at least 4 of 5 directional checks for a paper entry;
- collected OI, funding, long/short ratio and spot/perpetual flow as auxiliary context, but did not use those fields to create a market-wide radar lifecycle;
- had no operational W1/W2 archive state machine.

Current database verification (2026-12-26): the old experimental strategy engine is disabled; strategy trades and trade events are empty. Legacy v0.1 signals and scan rows were removed during reset. The separate 40-alert HScan export is available; the previously referenced 159-row closed-trade archive is not present in the accessible Library or repository.

The new replay now backfills OKX 1m/5m/15m/1h candles plus historical OI, funding, long/short ratio and spot/derivatives taker volume for BTC/ETH. See [docs/hscan-strategy-reconstruction.md](docs/hscan-strategy-reconstruction.md) for the measured results and activation gate.

This 40-alert selected sample is not sufficient to identify a production entry formula, actual partial-close quantities or final exit logic. Do not claim a faithful HScan replica or enable autonomous paper entries from the old EMA engine.

## 4. New shadow radar design

### Discovery universe
- Query all live OKX USDT-settled perpetual instruments and the full USDT swap ticker list.
- Rank by estimated 24-hour USD turnover, calculated as volCcy24h multiplied by last price.
- Retain instruments above an initial $5 million estimated turnover floor; analyze up to the top 100.
- This is a full-universe discovery pass over OKX USDT perpetuals, not every exchange or every spot market.
- Turnover is explicitly marked as an estimate because the exchange field is converted using the latest price.

### Market features
For each selected instrument:
- confirmed 15-minute candles;
- 15-minute, 1-hour and 4-hour returns;
- latest 15-minute volume versus the median of the preceding 20 confirmed bars;
- OI USD and change versus the previous scan;
- funding rate;
- for the top 35 liquid names, long/short account ratio, spot taker net flow and perpetual taker net flow.

Data that is unavailable or stale remains null and is not silently filled with zero. The data-quality field records partial/estimated coverage.

### Separate activity and direction
The model deliberately does not collapse all inputs into one opaque score:
- **Activity score** is a cross-sectional rank blend of turnover, absolute 1-hour movement, absolute OI change and relative volume.
- **Long/short direction scores** evaluate 1-hour/4-hour price direction, whether OI expands with the move, and spot/perpetual taker-flow direction. Extreme funding or account positioning can reduce a crowded-side score.
- **Heat score** blends activity and the stronger directional score.

Initial experimental weights:
- activity: 35% turnover rank, 25% absolute 1-hour movement rank, 20% absolute OI-change rank, 20% relative-volume rank;
- heat: 55% activity score, 45% directional score;
- directional score: trend 35 points, OI participation up to 20, spot/perpetual flow up to 24, with crowding penalties.

These are transparent starting parameters for calibration, not HScan thresholds.

### Initial radar lifecycle
- Candidate requires direction score at least 60, activity score at least 55 and heat at least 60.
- Confirmation requires two consecutive scans.
- Heating: heat increases by more than 4 points from the previous scan.
- Mature: heat is at least 80 and has not materially fallen.
- Cooling: heat falls at least 12 points from its recorded peak.
- Out of radar: three consecutive scans fail the candidate condition.
- Reactivation within four hours stays in the same wave; a new wave number is created only after at least four hours out of radar.

The Wn logic is an experimental operational definition that can be calibrated against observed HScan cards; it is not asserted to be HunterScan's rule.

## 5. Deployment and safety boundaries

- The new radar writes only to hscan_radar_* tables.
- The existing EMA paper strategy and its 100x / $100 margin / $10,000 notional settings are not modified.
- The new radar is shadow-only. It does not open, close or submit orders.
- The scheduled collector is configured for five-minute runs. It does not claim five-second coverage.
- The dashboard is /hscan-radar.html.
- The data API is read-only at /api/hscan-radar.

## 6. What must be measured before strategy activation

Collect a meaningful sample first. For each candidate and each wave, retain only information observable at the time and measure future outcomes at 15m, 1h, 4h, 12h and 24h:
- forward return distribution;
- maximum favorable excursion and maximum adverse excursion;
- time to peak heat and time to radar exit;
- continuation versus reversal rates;
- wave duration and reactivation rate;
- results by liquidity bucket, volatility regime, market direction and wave number.

Compare candidate, confirmed, heating, mature and cooling states separately. Preserve failed waves, delisted instruments and negative outcomes. Avoid survivorship bias and look-ahead bias. Keep the original EMA strategy as a separate baseline.

Only after the shadow sample is large enough should thresholds be tuned with out-of-sample periods and a versioned paper-execution experiment. Do not activate entries merely because a radar score is high.
