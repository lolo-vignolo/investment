import {
  BacktestRunParams,
  BacktestRunResult,
  BacktestTrade,
  Side,
} from '../../types/backtestTypes';
import { IntradayStrategyId } from '../../types/intraday/dto.intraday';
import { Candle, MarketDataProvider } from '../../types/market';
import { buildIntradayAssessment } from '../builders/buildIntradayAssessment';
import { evaluateIntradayBreakout15m } from '../intraday/evaluators/intradayBreakout15m';
import { evaluateIntradayPullback15m } from '../intraday/evaluators/intradayPullback15m';
import { evaluateIntradayTrend15m } from '../intraday/evaluators/intradayTrend15m';
import { ContextServices } from '../../services/context.services';
import { isRth15m } from '../../utils/addCandles15mToIso';
import { IndicatorsService } from '../../services/indicators.services';
import { last } from '../indicators';

function sliceByTime(candles: Candle[], from_ts?: string, to_ts?: string) {
  return candles.filter((c) => {
    if (from_ts && c.ts < from_ts) return false;
    if (to_ts && c.ts > to_ts) return false;
    return true;
  });
}

function inferSide(strategy: IntradayStrategyId, assessment: any): Side {
  // básico: si target > entry => LONG, si target < entry => SHORT
  const entry = assessment.entry.last_price;
  const target = assessment.reward.target_level;
  return target >= entry ? 'LONG' : 'SHORT';
}

function exitSimulation15m(params: {
  candlesAfterEntry: Candle[];
  side: Side;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
}): { exit_ts: string; exit_price: number; outcome: 'WIN' | 'LOSS' | 'FLAT' } {
  const { candlesAfterEntry, side, entryPrice, stopPrice, targetPrice } = params;

  for (const c of candlesAfterEntry) {
    // Orden de chequeo conservador:
    // LONG: primero stop (low), luego target (high)
    // SHORT: primero stop (high), luego target (low)
    if (side === 'LONG') {
      if (c.low <= stopPrice) return { exit_ts: c.ts, exit_price: stopPrice, outcome: 'LOSS' };
      if (c.high >= targetPrice) return { exit_ts: c.ts, exit_price: targetPrice, outcome: 'WIN' };
    } else {
      if (c.high >= stopPrice) return { exit_ts: c.ts, exit_price: stopPrice, outcome: 'LOSS' };
      if (c.low <= targetPrice) return { exit_ts: c.ts, exit_price: targetPrice, outcome: 'WIN' };
    }
  }

  // si no tocó nada, cerramos al último close
  const last = candlesAfterEntry[candlesAfterEntry.length - 1];
  if (!last) return { exit_ts: '', exit_price: entryPrice, outcome: 'FLAT' };

  return { exit_ts: last.ts, exit_price: last.close, outcome: 'FLAT' };
}

function calcRMultiple(params: {
  side: Side;
  entryPrice: number;
  stopPrice: number;
  exitPrice: number;
}): number {
  const { side, entryPrice, stopPrice, exitPrice } = params;
  const risk = Math.abs(entryPrice - stopPrice);
  if (risk <= 0) return 0;

  const pnl = side === 'LONG' ? exitPrice - entryPrice : entryPrice - exitPrice;
  return pnl / risk;
}

export async function runBacktestIntraday15m(
  provider: MarketDataProvider,
  params: BacktestRunParams,
): Promise<BacktestRunResult> {
  const trades: BacktestTrade[] = [];

  const contextService = new ContextServices();
  const indicatorService = new IndicatorsService();

  const maxTradesPerDay = params.max_trades_per_day ?? 5;
  const maxLossRPerDay = params.max_loss_r_per_day ?? -2;
  const cooldownCandles = params.cooldown_candles_after_stop ?? 2;

  for (const symbol of params.symbols) {
    const md = await provider.getCandles({
      symbol,
      timeframe: '15m',
      limit: 50000,
      from_ts: params.from_ts,
      to_ts: params.to_ts,
    });
    const candles = sliceByTime(md.candles, params.from_ts, params.to_ts);

    if (candles.length < 200) continue;

    let tradesToday = 0;
    let lossRToday = 0;
    let cooldownIndexUntil = -1;
    let currentDay = candles[0].ts.slice(0, 10);

    for (let i = 200; i < candles.length - 1; i++) {
      const day = candles[i].ts.slice(0, 10);
      if (day !== currentDay) {
        currentDay = day;
        tradesToday = 0;
        lossRToday = 0;
        cooldownIndexUntil = -1;
      }

      if (i <= cooldownIndexUntil) continue;
      if (tradesToday >= maxTradesPerDay) continue;
      if (lossRToday <= maxLossRPerDay) continue;

      const window = candles.slice(0, i + 1); // ✅ sólo hasta "ahora"
      const lastC = window[window.length - 1];

      // Indicators
      const ATR14 = indicatorService.getATR14(window);
      const EMA20 = indicatorService.getEMA20(window.map((c) => c.close));
      const EMA50 = indicatorService.getEMA50(window.map((c) => c.close));
      const ATR_PCT = indicatorService.getATRPct(lastC ? lastC.close : 0, ATR14);
      const RVOL20 = indicatorService.getRvol20(window);
      const VWAP_SERIES = indicatorService.getVwapSeries(window);
      const VWAP = last(VWAP_SERIES);
      const ATR_EMA = indicatorService.getATR_EMA14(window);
      const RSI14 = indicatorService.getRSI14(window.map((c) => c.close));

      const ctx = contextService.getSymbolContext15m({
        candles: window,
        expectedLimit: 200,
        timeframeMinutes: 15,
        isRth: isRth15m,
        ...({ symbol } as any),
      });

      for (const strategy of params.strategies) {
        if (
          strategy === 'INTRADAY_BREAKOUT' &&
          !ctx.data_health_check?.can_trade_volume_dependent
        ) {
          continue;
        }
        let ev: any = null;

        switch (strategy) {
          case 'INTRADAY_BREAKOUT':
            ev = evaluateIntradayBreakout15m(
              window,
              {
                rvol20: RVOL20,
                atr14: ATR14,
                vwap: VWAP ?? null,
              },
              ctx,
            );
            break;
          case 'INTRADAY_PULLBACK':
            ev = evaluateIntradayPullback15m(
              window,
              {
                rvol20: RVOL20,
                atr14: ATR14,
                vwap: VWAP ?? null,
                ema20: EMA20 ?? null,
                ema50: EMA50 ?? null,
                atrEma: ATR_EMA ?? null,
                rsi14: RSI14 ?? null,
              },
              ctx,
            );

            break;
          case 'INTRADAY_TREND':
            ev = evaluateIntradayTrend15m(
              window,
              {
                rvol20: RVOL20,
                atr14: ATR14,
                vwap: VWAP ?? null,
                ema20: EMA20 ?? null,
                ema50: EMA50 ?? null,
                atrEma: ATR_EMA ?? null,
              },
              ctx,
            );
            break;
          default:
            ev = null;
        }

        const { assessment, score } = buildIntradayAssessment({
          strategy_id: strategy,
          candles15m: window,
          key_levels: {
            reference_level: null,
            invalidation_level: ev.key_levels.invalidation_level ?? null,
            support: ev.key_levels?.support ?? null,
            resistance: ev.key_levels?.resistance ?? null,
            target_level: ev.key_levels.target_level ?? null,
            units: 'PRICE',
          } as any,
          capital_usd: params.capital_usd,
          risk_budget_pct: params.risk_budget_pct,
          indicators: {
            vwap: VWAP ?? null,
            rvol20: RVOL20,
            atr14: ATR14,
            ema20: EMA20,
            ema50: EMA50,
            atrEma: ATR_EMA,
            rsi: RSI14,
            regime: ctx.regime,
          },
          execution_params: params.execution_params,
        });

        if (assessment.verdict.setup_state !== 'VALID') continue;

        // ✅ entry ocurre en la próxima vela (evita lookahead)
        const entryCandle = candles[i + 1];
        if (!entryCandle) continue;

        const side = inferSide(strategy, assessment);

        const entryPrice = entryCandle.open; // entry realista: open siguiente vela
        const stopPrice = assessment.risk.invalidation_level;
        const targetPrice = assessment.reward.target_level;

        const sim = exitSimulation15m({
          candlesAfterEntry: candles.slice(i + 1),
          side,
          entryPrice,
          stopPrice,
          targetPrice,
        });

        const rMultiple = calcRMultiple({
          side,
          entryPrice,
          stopPrice,
          exitPrice: sim.exit_price,
        });

        // pnl absoluto usando sizing_hint (si existe)
        const stopAbs = Math.abs(entryPrice - stopPrice);
        const maxLoss = (params.capital_usd * params.risk_budget_pct) / 100;
        const qty = stopAbs > 0 ? Math.floor(maxLoss / stopAbs) : 0;

        const pnlAbs =
          qty * (side === 'LONG' ? sim.exit_price - entryPrice : entryPrice - sim.exit_price);

        trades.push({
          symbol,
          strategy_id: strategy,
          side,
          entry_ts: entryCandle.ts,
          entry_price: entryPrice,
          stop_price: stopPrice,
          target_price: targetPrice,
          exit_ts: sim.exit_ts,
          exit_price: sim.exit_price,
          outcome: sim.outcome,
          r_multiple: rMultiple,
          pnl_abs: pnlAbs,
          meta: {
            score: score.total,
            rr: assessment.rr.rr_ratio,
            rr_after_costs: assessment.rr_after_costs?.rr_ratio,
            gap_filter_applied: ctx.daily?.gap_pct != null,
          },
        });

        tradesToday += 1;

        if (sim.outcome === 'LOSS') {
          lossRToday += rMultiple; // negativo
          cooldownIndexUntil = i + cooldownCandles;
        }

        // ✅ una trade por estrategia por candle (evita spam)
        break;
      }
    }
  }

  // equity curve simple
  let equity = params.capital_usd;
  let peak = equity;

  const equity_curve: Array<{ ts: string; equity: number; dd_pct: number }> = [];
  const sorted = [...trades].sort((a, b) => a.exit_ts.localeCompare(b.exit_ts));

  for (const t of sorted) {
    equity += t.pnl_abs;
    peak = Math.max(peak, equity);
    const dd_pct = peak > 0 ? (equity - peak) / peak : 0;
    equity_curve.push({ ts: t.exit_ts, equity, dd_pct });
  }

  // --- DEBUG: trades por estrategia ---
  const byStrategy = sorted.reduce(
    (acc, t) => {
      acc[t.strategy_id] = (acc[t.strategy_id] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  console.log('Trades by strategy:', byStrategy);

  // --- DEBUG: trades por símbolo ---
  const bySymbol = sorted.reduce(
    (acc, t) => {
      acc[t.symbol] = (acc[t.symbol] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  console.log('Trades by symbol:', bySymbol);

  return { params, trades: sorted, equity_curve };
}
