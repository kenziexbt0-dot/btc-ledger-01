# BTC Ledger — Ledger Trend

[![BTC Ledger](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kenziexbt0-dot/btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/kenziexbt0-dot/btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A paper-trading bot for the [BTC Ledger bounty on make.fun](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).
It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on
15-minute candles, scored on final BTC × (1 − worst drawdown).

## How it decides

`main.ts` (Node 22, no dependencies) reads one JSON candle line per asset per
step from stdin and answers each line with exactly one decision: `hold`, or
`buy` / `sell` with a `pct` of total holdings.

- **Buy 40%** when the 8-candle return tops +1.20% **and** the close sits above
  its 16-candle moving average, with at most 2 positions open.
- **Sell 100%** when the 8-candle return drops under −1.20%, the close falls
  under the 16-candle average, or the close drops 2% below the peak since
  entry (trailing stop).
- **Hold** otherwise. The dead zone between the entry and exit thresholds
  keeps the 0.3% fee per trade from bleeding the account on noise.

See [STRATEGY.md](STRATEGY.md) for the full reasoning. All price math is exact
BigInt; the bot is fully deterministic — no randomness, no clock, no network.

## Run it

```sh
node main.ts < candles.jsonl
```

Each input line is one candle:
`{"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`
with prices as decimal integer strings in pBTC per whole unit. Each output
line is one decision: `{"action":"hold"}` or
`{"action":"buy","pct":40}` / `{"action":"sell","pct":100}`.

## License

MIT — see [LICENSE](LICENSE).
