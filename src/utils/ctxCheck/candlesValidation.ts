import { last } from '../../analysis/indicators';
import { evaluateIntradayBreakout15m } from '../../analysis/intraday/evaluators/intradayBreakout15m';
import { evaluateIntradayPullback15m } from '../../analysis/intraday/evaluators/intradayPullback15m';
import { evaluateIntradayTrend15m } from '../../analysis/intraday/evaluators/intradayTrend15m';
import { ContextServices } from '../../services/context.services';
import { IndicatorsService } from '../../services/indicators.services';
import { MarketContext15m } from '../../types/intraday/intradayContext';
import { Candle } from '../../types/market';

export function lastNValidCandlesAreValid(params: {
  last200Candles: Candle[];
  ctx: MarketContext15m;
  strategy: string;
  indicatorService: IndicatorsService;
  contextService: ContextServices;
}): boolean {
  const { last200Candles, ctx, strategy, indicatorService } = params;

  if (last200Candles.length < 2) return false;

  const w1 = last200Candles.slice(0, -1);
  const w2 = last200Candles;

  const computeIndicators = (candles: Candle[]) => {
    const lastC = last(candles);
    const ATR14 = indicatorService.getATR14(candles);
    const EMA20 = indicatorService.getEMA20(candles.map((c) => c.close));
    const EMA50 = indicatorService.getEMA50(candles.map((c) => c.close));
    const RVOL20 = indicatorService.getRvol20(candles);
    const VWAP = last(indicatorService.getVwapSeries(candles));
    const ATR_EMA = indicatorService.getATR_EMA14(candles);
    const RSI14 = indicatorService.getRSI14(candles.map((c) => c.close));

    return {
      ATR14,
      EMA20,
      EMA50,
      RVOL20,
      VWAP,
      ATR_EMA,
      RSI14,
      lastC,
    };
  };

  const runEval = (candles: Candle[]) => {
    const ind = computeIndicators(candles);

    if (strategy === 'INTRADAY_BREAKOUT') {
      return evaluateIntradayBreakout15m(
        candles,
        { rvol20: ind.RVOL20, atr14: ind.ATR14, vwap: ind.VWAP ?? null },
        ctx,
      );
    }

    if (strategy === 'INTRADAY_PULLBACK') {
      return evaluateIntradayPullback15m(
        candles,
        {
          rvol20: ind.RVOL20,
          atr14: ind.ATR14,
          vwap: ind.VWAP ?? null,
          ema20: ind.EMA20 ?? null,
          ema50: ind.EMA50 ?? null,
          atrEma: ind.ATR_EMA ?? null,
          rsi14: ind.RSI14 ?? null,
        },
        ctx,
      );
    }

    if (strategy === 'INTRADAY_TREND') {
      return evaluateIntradayTrend15m(
        candles,
        {
          rvol20: ind.RVOL20,
          atr14: ind.ATR14,
          vwap: ind.VWAP ?? null,
          ema20: ind.EMA20 ?? null,
          ema50: ind.EMA50 ?? null,
          atrEma: ind.ATR_EMA ?? null,
        },
        ctx,
      );
    }

    return null;
  };

  const ev1 = runEval(w1);
  const ev2 = runEval(w2);

  return !!ev1?.ok && !!ev2?.ok;
}
