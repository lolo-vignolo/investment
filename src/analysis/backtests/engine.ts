import {
  BacktestParams,
  BacktestRunResult,
  BacktestTrade,
  ExecutionParams,
} from '../../types/backtestTypes';
import { Candle } from '../../types/market';
import { buildIntradayAssessment } from '../builders/buildIntradayAssessment';
import { buildMarketContext15m } from '../builders/buildMarketContext15m';
import { evaluateIntradayBreakout15m } from '../intraday/evaluators/intradayBreakout15m';
import { evaluateIntradayPullback15m } from '../intraday/evaluators/intradayPullback15m';
import { evaluateIntradayTrend15m } from '../intraday/evaluators/intradayTrend15m';

function bpsToPct(bps: number) {
  return bps / 10_000;
}

function inferDirection(entry: number, target: number): 'LONG' | 'SHORT' {
  return target >= entry ? 'LONG' : 'SHORT';
}

function applyEntryCosts(price: number, side: 'BUY' | 'SELL', exec: ExecutionParams): number {
  const spreadPct = bpsToPct(exec.spread_bps);
  const slipPct = bpsToPct(exec.entry_slippage_bps);
  const feesPct = bpsToPct(exec.fees_bps);

  const spreadHalf = spreadPct / 2;

  if (side === 'BUY') return price * (1 + spreadHalf + slipPct + feesPct);
  return price * (1 - spreadHalf - slipPct - feesPct);
}

function applyStopSlippage(stopPrice: number, direction: 'LONG' | 'SHORT', exec: ExecutionParams) {
  const stopSlip = bpsToPct(exec.stop_slippage_bps);
  return direction === 'LONG' ? stopPrice * (1 - stopSlip) : stopPrice * (1 + stopSlip);
}

function withinTradeStopOrTarget(
  candle: Candle,
  direction: 'LONG' | 'SHORT',
  stop: number,
  target: number,
) {
  if (direction === 'LONG') {
    return { hitStop: candle.low <= stop, hitTarget: candle.high >= target };
  }
  return { hitStop: candle.high >= stop, hitTarget: candle.low <= target };
}

// Conservador: si ambos tocan misma vela, asumimos STOP primero.
function resolveIfBothHit() {
  return { exit_reason: 'STOP' as const };
}

export function runBacktestIntraday(params: BacktestParams): BacktestRunResult {
  const {
    symbol,
    candles15m,
    strategies,
    execution_params,
    startIndex = 140,
    endIndex = candles15m.length - 2,
    maxBarsInTrade = 16,
    minScore = 0,
  } = params;

  const trades: BacktestTrade[] = [];

  if (!candles15m?.length || candles15m.length < startIndex + 5) {
    return { symbol, trades: [] };
  }

  for (let i = startIndex; i <= Math.min(endIndex, candles15m.length - 2); i++) {
    const window = candles15m.slice(0, i + 1);
    const lastC = window[window.length - 1];

    const ctx = buildMarketContext15m({ candles: window, expectedLimit: 200 });

    for (const strategy of strategies) {
      const ev =
        strategy === 'INTRADAY_BREAKOUT'
          ? evaluateIntradayBreakout15m(window, ctx)
          : strategy === 'INTRADAY_PULLBACK'
            ? evaluateIntradayPullback15m(window, ctx)
            : evaluateIntradayTrend15m(window, ctx);

      if (!ev.ok) continue;

      const { assessment, score } = buildIntradayAssessment({
        strategy_id: strategy,
        candles15m: window,
        key_levels: {
          reference_level: null,
          invalidation_level: ev.key_levels.invalidation_level ?? null,
          support: ev.key_levels.support ?? null,
          resistance: ev.key_levels.resistance ?? null,
          target_level: ev.key_levels.target_level ?? null,
          units: 'PRICE',
        } as any,
        context: {
          vwap: ctx.vwap,
          rvol20: ctx.rvol20,
          regime: ctx.regime,
        },
        execution_params,
      });

      if (assessment.verdict.setup_state !== 'VALID') continue;
      if (score.total < minScore) continue;

      const entryClose = lastC.close;
      const invalidation = assessment.risk.invalidation_level;
      const target = assessment.reward.target_level;

      if (invalidation == null || target == null) continue;

      const direction = inferDirection(entryClose, target);
      const side = direction === 'LONG' ? 'BUY' : 'SELL';

      const entryPrice = applyEntryCosts(entryClose, side, execution_params);
      const stopPrice = applyStopSlippage(invalidation, direction, execution_params);
      const targetPrice = target;

      const stopAbs = Math.abs(entryPrice - stopPrice);
      const rewardAbs = Math.abs(targetPrice - entryPrice);

      const rr_theoretical = stopAbs > 0 ? rewardAbs / stopAbs : 0;
      const rr_after_costs = rr_theoretical;

      // forward sim
      let exit_reason: 'STOP' | 'TARGET' | 'TIMEOUT' = 'TIMEOUT';
      let exit_price = entryClose;
      let exit_ts = lastC.ts;
      let bars_held = 0;

      const forwardEnd = Math.min(candles15m.length - 1, i + maxBarsInTrade);

      for (let j = i + 1; j <= forwardEnd; j++) {
        const c = candles15m[j];
        bars_held++;

        const { hitStop, hitTarget } = withinTradeStopOrTarget(
          c,
          direction,
          stopPrice,
          targetPrice,
        );

        if (hitStop && hitTarget) {
          exit_reason = resolveIfBothHit().exit_reason;
          exit_price = stopPrice;
          exit_ts = c.ts;
          break;
        }

        if (hitStop) {
          exit_reason = 'STOP';
          exit_price = stopPrice;
          exit_ts = c.ts;
          break;
        }

        if (hitTarget) {
          exit_reason = 'TARGET';
          exit_price = targetPrice;
          exit_ts = c.ts;
          break;
        }

        // timeout progression: track close
        exit_price = c.close;
        exit_ts = c.ts;
      }

      const pnl_abs = direction === 'LONG' ? exit_price - entryPrice : entryPrice - exit_price;

      const pnl_r = stopAbs > 0 ? pnl_abs / stopAbs : 0;

      trades.push({
        symbol,
        strategy_id: strategy,
        entry_ts: lastC.ts,
        exit_ts,
        direction,
        entry_price: entryPrice,
        stop_price: stopPrice,
        target_price: targetPrice,
        exit_price,
        exit_reason,
        rr_theoretical,
        rr_after_costs,
        pnl_r,
        bars_held,
        score: score.total,
        notes: assessment.verdict.notes,
      });

      // 1 trade máximo por candle
      break;
    }
  }

  return { symbol, trades };
}
