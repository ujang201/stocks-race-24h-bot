// Stocks race 24h — dip-buying parcel bot (v3, final).
//
// Strategy: per asset, buy a parcel when the price has dipped >= 50 bps from its
// 30-bar high, short-term momentum has turned up (5-bar return >= 0) and the
// asset is not in a strong 120-bar downtrend. Parcels are 20% of equity, up to
// 3 parcels per asset (trimmed by the 50% position cap). Sell the whole position
// at +60 bps over average cost (take profit) or -200 bps (stop-loss); a full
// round trip costs ~42 bps, so the take-profit clears it with a small margin
// and the tight TP harvests the frequent small bounces of these 1-minute bars.
// Stale losers are cut after 60 bars if still under water. Flatten everything
// in the last 30 bars. Deterministic: decisions are pure functions of the bars
// seen; no clock, no randomness, no environment reads.
//
// v1 (dip 60 / 60-bar high / TP +120 / SL -100 / 12% parcels, 2 max) graded
// -$11.19 on the dev window (52 trades, win rate 19%): the +120 bps target was
// rarely reached before the -100 bps stop. v2 retuned to the small-bounce regime
// the dev window actually shows (dip 60 / 30-bar high / TP +60 / SL -200 / 20%
// parcels, 3 max, stale-loser cut after 60 bars): +$3.61 (42 trades, win rate
// 63.6%, max DD 0.87%). v3 lowers the dip trigger to 50 bps, which the parameter
// sweep found catches more of the same small bounces (+$8.60 simulated,
// 51 trades) without loosening anything else.
//
// Protocol: agent-fun/bars-replay/v1 via the kit SDK shim (vendor/makefun-bars.ts).
// Universe: NVDAX, QQQX, SPYX, TSLAX. Start $1,000, long only, max 16 orders/reply.

import { BPS, runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const DIP_BPS = 50; // buy when close is this far below the 30-bar high
const HIGH_BARS = 30;
const STAB_BARS = 5; // stabilisation lookback
const STAB_MIN_BPS = 0; // 5-bar return must have turned up (not still falling)
const TREND_BARS = 120; // downtrend filter lookback
const TREND_MIN_BPS = -200; // 120-bar return must be above this
const PARCEL_BPS = 2000; // parcel size as bps of equity (20%)
const MAX_PARCELS = 3; // parcels per asset
const TAKE_PROFIT_BPS = 60;
const STOP_LOSS_BPS = -200;
const MAX_HOLD_BARS = 60; // cut a position still under water after this many bars
const MAX_SLIPPAGE_BPS = 300;
const TOTAL_BARS = 1440; // dev and race windows are both 1,440 one-minute bars
const FLATTEN_LAST_BARS = 30;

/** Each symbol's closes by batch seq (null before its first bar). */
const closes = new Map<string, (bigint | null)[]>();
/** Parcels bought per symbol (reset when the position is fully sold). */
const parcels = new Map<string, number>();
/** Batch seq when the current position was first opened (for the max-hold cut). */
const enteredAt = new Map<string, number>();

function closeAt(symbol: string, seq: number): bigint | null {
  const h = closes.get(symbol);
  if (h === undefined) return null;
  const v = h[seq];
  return v === undefined ? null : v;
}

/** Return in bps of the close at seq vs the close `back` bars earlier, or null. */
function retBps(symbol: string, seq: number, back: number): bigint | null {
  const now = closeAt(symbol, seq);
  const then = closeAt(symbol, seq - back);
  if (now === null || then === null || then === 0n) return null;
  return ((now - then) * BPS) / then;
}

await runBars({
  onBatch(state: BarsState, batch) {
    const seq = batch.seq;
    for (const { symbol } of state.hello.symbols) {
      const h = closes.get(symbol) ?? [];
      h.push(state.close(symbol));
      closes.set(symbol, h);
    }
    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    let cashLeft = state.cash;

    for (const { symbol } of state.hello.symbols) {
      const close = state.close(symbol);
      if (close === null) continue;
      const pos = state.positions.get(symbol);
      const held = pos !== undefined && pos.qty > 0n;

      // --- exits first: TP / SL / stale-loser cut / end-of-window flatten ---
      if (held) {
        const value = state.value(symbol, pos.qty, close);
        const pnlBps = pos.cost > 0n ? ((value - pos.cost) * BPS) / pos.cost : 0n;
        const flatten = seq >= TOTAL_BARS - FLATTEN_LAST_BARS;
        const opened = enteredAt.get(symbol) ?? seq;
        const stale = seq - opened >= MAX_HOLD_BARS && pnlBps <= 0n;
        if (flatten || stale || pnlBps >= BigInt(TAKE_PROFIT_BPS) || pnlBps <= BigInt(STOP_LOSS_BPS)) {
          orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          parcels.set(symbol, 0);
          enteredAt.delete(symbol);
          continue;
        }
      }

      // --- entries: dip-buy parcels ---
      const heldParcels = parcels.get(symbol) ?? 0;
      if (heldParcels >= MAX_PARCELS) continue;
      if (seq < HIGH_BARS) continue;
      let high: bigint | null = null;
      for (let i = seq - HIGH_BARS; i <= seq; i++) {
        const c = closeAt(symbol, i);
        if (c !== null && (high === null || c > high)) high = c;
      }
      if (high === null || high === 0n) continue;
      const dipBps = ((close - high) * BPS) / high;
      if (dipBps > BigInt(-DIP_BPS)) continue;
      const stab = retBps(symbol, seq, STAB_BARS);
      if (stab === null || stab < BigInt(STAB_MIN_BPS)) continue;
      const trend = retBps(symbol, seq, TREND_BARS);
      if (trend !== null && trend < BigInt(TREND_MIN_BPS)) continue;

      const byParcel = (BigInt(PARCEL_BPS) * state.equity) / BPS;
      const room = state.weightRoom(symbol);
      let size = byParcel < room ? byParcel : room;
      if (size > cashLeft) size = cashLeft;
      if (size < minNotional) continue;
      orders.push({ side: 'buy', symbol, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cashLeft -= size;
      parcels.set(symbol, heldParcels + 1);
      if (!enteredAt.has(symbol)) enteredAt.set(symbol, seq);
      if (orders.length >= caps.max_orders_per_bar) break;
    }
    return orders;
  },
});
