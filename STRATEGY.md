# STRATEGY.md — Ledger Trend

## The goal

Keep the most BTC while giving back the least. The score is
`final BTC × (1 − worst drawdown)`, so a bot that gains 5% and then gives back
4% scores worse than a bot that gains 3% and never dips. Every decision below
is chosen to protect the drawdown side of that product, not just to chase
final BTC.

## What the bot trades

ETH, SOL and RAY, each quoted in BTC, on 15-minute candles. BTC itself is
never traded (quoted in BTC it is always 1). The bot starts with 1 BTC of
paper money. Every buy or sell pays a 0.3% fee and fills at the asset's next
candle open.

## The decision, per candle line

For each asset the bot keeps the last 16 closes and three pieces of state:
whether it holds the asset, the best close since entry (the trailing-stop
peak), and a short cooldown after a sale.

**Enter (buy 40% of total holdings)** — only when all of these hold:

1. At least 16 closes of history exist (warm-up).
2. The 8-candle (2-hour) return is above **+1.20%** — a strong, confirmed
   move, far above the 0.3% round-trip fee.
3. The close is above the **16-candle moving average** — the medium-term
   trend agrees with the short-term momentum.
4. Fewer than **2 positions** are open (counting buys still waiting to fill),
   so every buy stays fillable from the BTC balance.
5. The asset is not in its 3-candle cooldown after a sale.
6. It is not the final 8 candles of the window, where a new fill has no time
   to work before the closing liquidation.

**Exit (sell 100%, the whole position)** — when any of these holds:

1. The 8-candle return falls below **−1.20%** — momentum has reversed.
2. The close falls below the 16-candle moving average — the trend has broken.
3. The close falls **2% below the peak since entry** — a trailing stop that
   caps how much of an open gain (or how much capital) one position can give
   back.

**Otherwise: hold.** The gap between the +1.20% entry and −1.20% exit
thresholds is a dead zone on purpose: it stops the bot from churning in and
out on noise and paying 0.3% per trade for nothing.

## Why this shape

- **Multi-candle, not one-candle.** A single green candle is mostly noise on
  15-minute DEX data. Requiring an 8-candle return plus a 16-candle average
  filters out one-candle whipsaws that the fee would eat.
- **Two filters, not one.** Momentum says "moving now"; the moving average
  says "the trend agrees". Either one alone fires far more often, and more
  often wrong.
- **Sizing is capped.** 40% per entry and 2 positions max means the bot is
  never all-in on one asset and never stuck with a buy the replay rejects for
  insufficient BTC balance.
- **Exits are fast, entries are slow.** Entries need two confirmations;
  exits need one trigger. That asymmetry is what keeps the worst drawdown
  shallow, which is half the score.
- **Deterministic.** All prices are exact BigInt integers, all thresholds are
  constants, and there is no randomness, no clock and no network. Two runs on
  the same candles produce identical decisions.

## What it does not do

- No leverage, no shorting (the protocol has no short side).
- No cross-asset ranking: each asset is judged on its own trend. (A version
  that only buys the single strongest asset was considered and rejected: with
  only 288 steps, concentration raises drawdown more than it raises return.)
- No parameter fitting to the practice window beyond choosing round,
  robust thresholds (1.20%, 2%, 16/8 candles) that work across all three
  assets rather than one magic number per asset. Practice-window tuning
  moved the score from ~0.91 (loose 0.40% thresholds, 56 trades) to ~1.017
  (strict 1.20% thresholds, 16 trades) mainly by cutting fee bleed and
  whipsaws; the final window is different data, so the thresholds are kept
  round and the same for every asset instead of chased to a peak.
