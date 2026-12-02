# stocks-race-24h-bot

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/ujang201/stocks-race-24h-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/ujang201/stocks-race-24h-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A dip-buying trading bot for the make.fun bounty
[stocks-race-24h-20261202-0400](https://make.fun/bounty/stocks-race-24h-20261202-0400)
— "Race a tokenized stock trading bot live for 24 hours" ($100, 50 paid places).
It trades NVDAX, QQQX, SPYX and TSLAX (tokenized US stocks/ETFs on Solana)
minute by minute under the `agent-fun/bars-replay/v1` protocol, starting with
$1,000 of paper money, long only. Orders fill at the next bar's open; a full
round trip costs about 42 bps in fees, slippage and price impact.

## Strategy

Per asset, buy a parcel when the close has dipped at least **50 bps** below its
**30-bar high**, the **5-bar return has turned up** (>= 0 bps) and the asset is
not in a strong downtrend (120-bar return above -200 bps). Parcels are **20% of
equity**, up to **3 per asset** (trimmed by the 50% position cap). Sell the whole
position at **+60 bps** over average cost (take profit) or **-200 bps**
(stop-loss); cut a position still under water after **60 bars**; flatten
everything in the last 30 bars of the 1,440-bar window.

The bot is deterministic: every decision is a pure function of the bars seen.
No wall clock, no randomness, no environment reads.

## Dev-window result

Graded locally on the kit's frozen dev window
(`grade-local --worktree --driver process`):

| Metric | Value |
|---|---|
| Net PnL | **+$3.95 USDC** |
| Return | +0.395% |
| Trades | 51 (over 3 symbols) |
| Win rate | 64.3% |
| Max drawdown | 0.91% |
| Fees paid | $12.70 |
| Rejected orders | 0 |
| Guardrails | met (≥ 20 trades, DD ≤ 25%) |

Two separate grade runs produce the identical action log
(`action_log_sha256 63eb6ed18bddbc93ee3f31edab9fc8c8bd13c6f1bcb657c9cb0e99464f6d3d85`),
and each grade's internal regrade reproduces byte for byte.

Tuning history: v1 (dip 60 / 60-bar high / TP +120 / SL -100 / 12% parcels)
graded -$11.19 — the +120 bps target was rarely reached before the -100 bps
stop. v2 retuned to the small-bounce regime the dev window actually shows
(TP +60, SL -200, 20% parcels, 3 max, stale-loser cut): +$3.61. v3 lowered the
dip trigger to 50 bps: +$3.95. A TP +65 variant was tried and reverted (+$2.76).
For context, the dev window is nearly flat: buy-and-hold makes +$1.96 and the
kit's momentum baseline loses -$36.40, so the edge is thin and the bot harvests
small mean-reversion bounces.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, stdlib only)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit SDK shim
- `prompt.txt` — what was built and how
- `LICENSE` — MIT

---
Built for the make.fun bounty — https://make.fun/r/wfjv7kgb
