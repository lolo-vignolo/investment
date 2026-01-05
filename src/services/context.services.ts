import { atrWilder, ema, last, slopePct } from '../analysis/indicators';
import { DataHealthCheck } from '../types/dataHealthCheck.types';
import { DailyLevels, MarketContext15m, Regime } from '../types/intraday/intradayContext';
import { Candle } from '../types/market';
import { assessDataHealth } from '../utils/ctxCheck/contextBySymbol';

export class ContextServices {
  getSymbolContext15m(params: {
    candles: Candle[];
    expectedLimit?: number;
    timeframeMinutes?: number; // default 15
    daily?: Partial<DailyLevels>;
    isRth: (ts: string | number | Date) => boolean;
  }): MarketContext15m & { data_health_check: DataHealthCheck } {
    const { candles, expectedLimit = 200, timeframeMinutes = 15, isRth } = params;

    const healthCheck = assessDataHealth({
      candles,
      expectedLimit,
      timeframeMinutes,
      isRth,
    });
    // Volume indicators: tolerancia por % de missing volume
    const regime = this.detectRegime(candles);

    const daily: DailyLevels = {
      prev_high: params.daily?.prev_high ?? null,
      prev_low: params.daily?.prev_low ?? null,
      prev_close: params.daily?.prev_close ?? null,
      today_open: params.daily?.today_open ?? null,
      gap_pct: params.daily?.gap_pct ?? null,
    };

    return {
      regime,
      as_of_ts: last(candles)?.ts ?? new Date().toISOString(),
      daily, // quedará activo cuando pague subscription
      data_health_check: healthCheck,
    } as any;
  }

  private detectRegime(candles: Candle[]): Regime {
    if (candles.length < 50) return 'UNKNOWN';

    const closes = candles.map((c) => c.close);
    const ema20Values = ema(closes, 20);
    const ema50Values = ema(closes, 50);

    const ema20 = last(ema20Values);
    const ema50 = last(ema50Values);

    if (!ema20 || !ema50) return 'UNKNOWN';

    // Slope de EMA20 (últimas 10 velas)
    const slope = slopePct(ema20Values, 10);

    // ATR para volatilidad
    const atr = last(atrWilder(candles, 14));
    const price = last(closes)!;
    const atrPct = atr ? atr / price : 0;

    // High volatility si ATR > 3%
    if (atrPct > 0.03) return 'HIGH_VOL';

    // Trend si EMAs separadas Y slope significativo
    const emaSeparation = Math.abs(ema20 - ema50) / ema50;
    if (emaSeparation > 0.02 && Math.abs(slope) > 0.015) {
      return 'TREND';
    }

    // Range si EMAs planas
    if (Math.abs(slope) < 0.005) {
      return 'RANGE';
    }

    return 'UNKNOWN';
  }
}
