import { Candle } from '../../types/market';
import { evaluateIntradayBreakout15m } from '../../analysis/intraday/evaluators/intradayBreakout15m';
import { evaluateIntradayPullback15m } from '../../analysis/intraday/evaluators/intradayPullback15m';
import { evaluateIntradayTrend15m } from '../../analysis/intraday/evaluators/intradayTrend15m';
import { buildMarketContext15m } from '../builders/buildMarketContext15m';
import { buildIntradayAssessment } from '../builders/buildIntradayAssessment';

export function backtestIntraday15m(params: {
  symbol: string;
  candles: Candle[];
  strategies: Array<'INTRADAY_BREAKOUT' | 'INTRADAY_PULLBACK' | 'INTRADAY_TREND'>;
}): { trades: any[] } {
  const { symbol, candles, strategies } = params;

  const trades: any[] = [];

  // warmup: para EMA/ATR
  for (let i = 200; i < candles.length - 2; i++) {
    const window = candles.slice(0, i + 1);
    const next = candles[i + 1];

    const ctx = buildMarketContext15m({ candles: window, expectedLimit: 200 });

    for (const strategy of strategies) {
      const ev =
        strategy === 'INTRADAY_BREAKOUT'
          ? evaluateIntradayBreakout15m(window, ctx)
          : strategy === 'INTRADAY_PULLBACK'
            ? evaluateIntradayPullback15m(window, ctx)
            : evaluateIntradayTrend15m(window, ctx);

      if (!ev.ok) continue;

      const { assessment } = buildIntradayAssessment({
        strategy_id: strategy,
        candles15m: window,
        key_levels: {
          invalidation_level: ev.key_levels.invalidation_level ?? null,
          target_level: ev.key_levels.target_level ?? null,
          support: ev.key_levels.support ?? null,
          resistance: ev.key_levels.resistance ?? null,
          units: 'PRICE',
        } as any,
        context: { vwap: ctx.vwap, rvol20: ctx.rvol20, regime: ctx.regime },
        execution_params: {
          spread_bps: 2,
          entry_slippage_bps: 3,
          stop_slippage_bps: 5,
          fees_bps: 1,
        },
      });

      if (assessment.verdict.setup_state !== 'VALID') continue;

      // ✅ entry: open de la próxima vela
      const entry = next.open;
      const stop = assessment.risk.invalidation_level;
      const target = assessment.reward.target_level;

      // ✅ simulación intrabar (stop/target)
      const stopHit = next.low <= stop;
      const targetHit = next.high >= target;

      let exit = next.close;
      let outcome: 'WIN' | 'LOSS' | 'BREAKEVEN' = 'BREAKEVEN';

      if (stopHit && targetHit) {
        // tie-break conservador: asumimos que toca stop primero
        exit = stop;
        outcome = 'LOSS';
      } else if (stopHit) {
        exit = stop;
        outcome = 'LOSS';
      } else if (targetHit) {
        exit = target;
        outcome = 'WIN';
      }

      const pnl_abs = exit - entry;
      const pnl_pct = entry > 0 ? pnl_abs / entry : 0;
      const r_mult =
        assessment.risk.stop_distance_abs > 0 ? pnl_abs / assessment.risk.stop_distance_abs : 0;

      trades.push({
        symbol,
        strategy,
        entry_ts: next.ts,
        exit_ts: next.ts,
        entry_price: entry,
        exit_price: exit,
        pnl_abs,
        pnl_pct,
        r_multiple: r_mult,
        outcome,
      });
    }
  }

  return { trades };
}
