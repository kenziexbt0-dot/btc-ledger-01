// Ledger Trend — a BTC Ledger paper-trading bot.
//
// Strategy in one paragraph: for each of ETH, SOL and RAY (quoted in BTC) the bot
// rides multi-candle trends and sits out the chop. It buys 40% of total holdings
// when the asset's 8-candle (2-hour) return tops +1.20% AND its close sits
// above its 16-candle moving average, and it sells everything when the 8-candle
// return drops under -1.20%, the close falls back under the moving average, or
// the close drops 2% below the best close seen since entry (a trailing stop). A
// dead zone between the entry and exit momentum thresholds keeps the 0.3% fee per
// trade from bleeding the account on noise, and at most two positions are open at
// once so every buy stays fillable from the BTC balance. All price math is exact
// BigInt; there is no randomness, no clock and no network, so two runs on the same
// candles give identical decisions.
//
// The line protocol (agent-fun/btc-ledger/v1): one JSON candle line in per asset
// per 15-minute step, exactly one JSON decision line out per line in, in lockstep.
// A candle line looks like:
//   {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
// with open/high/low/close as decimal integer strings in pBTC per whole unit.
// A decision is {"action":"hold"} or {"action":"buy","pct":N} / {"action":"sell","pct":N}
// with N a whole number from 20 to 100 (percent of total holdings). Orders fill at
// the asset's next candle open, so an order decided on line t is settled by the time
// the asset's line at t + 15 minutes arrives; a line that arrives later means the
// order was rejected (no candle at the next step) and nothing changed.

const STEP_MS = 15 * 60_000; // one candle step
const MOMENTUM_LOOKBACK = 8; // candles behind the current close for the return
const TREND_WINDOW = 16; // candles in the moving-average trend filter
const ENTER_BP = 120; // enter only when the 8-candle return tops +1.20%
const EXIT_BP = -120; // exit when the 8-candle return drops under -1.20%
const TRAIL_STOP_BP = 200; // exit when the close falls 2.00% under the peak since entry
const BUY_PCT = 40; // percent of total holdings spent on each entry
const SELL_PCT = 100; // exits always close the whole position
const MAX_POSITIONS = 2; // cap on open positions (held plus buys still waiting to fill)
const COOLDOWN_STEPS = 3; // candles to wait before re-entering an asset just sold
const LATE_CUTOFF = 280; // stop opening new positions in the final 8 candles
const HOLD = { action: 'hold' } as const;

/** Everything the bot remembers about one asset. */
interface AssetState {
  closes: bigint[]; // most recent closes, oldest first, at most TREND_WINDOW long
  held: boolean; // a position is open (a buy has filled and no sell has filled since)
  pending: { side: 'buy' | 'sell'; t: number } | null; // order decided on the last line
  peak: bigint; // best close since the current position opened (0n when flat)
  step: number; // lines seen for this asset
  cooldownUntil: number; // asset step before which no new buy is allowed
}

const states = new Map<string, AssetState>();

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { closes: [], held: false, pending: null, peak: 0n, step: 0, cooldownUntil: 0 };
    states.set(asset, s);
  }
  return s;
}

/** Open positions across all assets, counting buys that are still waiting to fill. */
function openPositions(): number {
  let n = 0;
  for (const s of states.values()) {
    if (s.held || s.pending?.side === 'buy') n += 1;
  }
  return n;
}

/**
 * The 8-candle return in basis points, as a signed BigInt:
 * (close - close8ago) * 10000 / close8ago. Needs MOMENTUM_LOOKBACK closes
 * before the current one, so the caller checks history length first.
 */
function momentumBp(closes: bigint[]): bigint {
  const now = closes[closes.length - 1];
  const then = closes[closes.length - 1 - MOMENTUM_LOOKBACK];
  return ((now - then) * 10000n) / then;
}

/** The mean of the last TREND_WINDOW closes (exact integer division). */
function movingAverage(closes: bigint[]): bigint {
  let sum = 0n;
  for (const c of closes) sum += c;
  return sum / BigInt(closes.length);
}

/**
 * Decide one candle line. The words candle, hold, buy, sell and pct all matter
 * here: a candle line is answered with hold, buy or sell, and a buy or sell
 * carries a pct of total holdings.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, close: closeStr } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof closeStr !== 'string' ||
    !/^[0-9]{1,20}$/.test(closeStr)
  ) {
    return HOLD;
  }

  const s = stateFor(asset);
  const close = BigInt(closeStr);
  const tNum = t as number;
  s.step += 1;

  // Settle the order decided on this asset's previous line: it filled at this
  // candle's open only when this line is exactly one step later.
  if (s.pending !== null && tNum === s.pending.t + STEP_MS) {
    if (s.pending.side === 'buy') {
      s.held = true;
      s.peak = close;
    } else {
      s.held = false;
      s.cooldownUntil = s.step + COOLDOWN_STEPS;
    }
  }
  s.pending = null;

  // Record the close, keeping only the window the trend filter needs.
  s.closes.push(close);
  if (s.closes.length > TREND_WINDOW) s.closes.shift();

  // While a position is open, the peak is the best close since entry.
  if (s.held && close > s.peak) s.peak = close;

  // Not enough history yet: warm up, answer hold.
  if (s.closes.length < TREND_WINDOW) return HOLD;

  const mom = momentumBp(s.closes);
  const ma = movingAverage(s.closes);

  if (s.held) {
    // Exit on a momentum reversal, a break of the trend filter, or the
    // trailing stop tripping 3% under the peak since entry.
    const stopPrice = (s.peak * BigInt(10000 - TRAIL_STOP_BP)) / 10000n;
    if (mom < BigInt(EXIT_BP) || close < ma || close < stopPrice) {
      s.pending = { side: 'sell', t: tNum };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Flat: enter only on a confirmed uptrend, with room in the book, after any
  // cooldown, and not in the final candles where a fill has no time to work.
  if (
    s.step < LATE_CUTOFF &&
    s.step >= s.cooldownUntil &&
    openPositions() < MAX_POSITIONS &&
    mom > BigInt(ENTER_BP) &&
    close > ma
  ) {
    s.pending = { side: 'buy', t: tNum };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

/**
 * Read stdin line by line, split on "\n" alone, and answer each line before
 * reading the next one. A trailing line without a newline is answered too.
 * Nothing is written to stderr and nothing after stdin closes.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  const out = `${JSON.stringify(decide(line))}\n`;
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
