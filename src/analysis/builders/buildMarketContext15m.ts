import { assessDataHealth, getMinRequiredCandles } from '../../domain/utils/dataHealthCheck';
import { DataHealthCheck } from '../../types/dataHealthCheck.types';
import { DailyLevels, MarketContext15m } from '../../types/intraday/intradayContext';
import { Candle } from '../../types/market';
import { atrWilder, ema, last, rvol20, vwapSeries } from '../indicators';

export function buildMarketContext15m(params: {
  candles: Candle[];
  expectedLimit?: number;
  strategy: string;
  timeframeMinutes?: number; // default 15
  daily?: Partial<DailyLevels>;
  isRth: (ts: string | number | Date) => boolean;
}): MarketContext15m & { data_health_check: DataHealthCheck } {
  const { candles, expectedLimit = 200, strategy, timeframeMinutes = 15, isRth } = params;

  const lastC = last(candles);
  if (!lastC) throw new Error('buildMarketContext15m: no candles');

  const minRequired = getMinRequiredCandles(strategy);

  const healthCheck = assessDataHealth({
    candles,
    expectedLimit,
    minRequired,
    timeframeMinutes,
    isRth,
  });

  const closes = candles.map((c) => c.close);
  const price = lastC.close;

  // Price-only indicators (degradables)
  const ema20 = last(ema(closes, 20)) ?? price;
  const ema50 = candles.length >= 50 ? (last(ema(closes, 50)) ?? null) : null;
  const atr14 = candles.length >= 14 ? (last(atrWilder(candles, 14)) ?? null) : null;
  const atr_pct = atr14 != null && price > 0 ? atr14 / price : null;

  // Volume indicators: tolerancia por % de missing volume
  const canUseVolumeIndicators = healthCheck.can_trade_volume_dependent;

  const vwap = canUseVolumeIndicators ? (last(vwapSeries(candles)) ?? null) : null;
  const rv = canUseVolumeIndicators ? rvol20(candles) : null;

  const daily: DailyLevels = {
    prev_high: params.daily?.prev_high ?? null,
    prev_low: params.daily?.prev_low ?? null,
    prev_close: params.daily?.prev_close ?? null,
    today_open: params.daily?.today_open ?? null,
    gap_pct: params.daily?.gap_pct ?? null,
  };

  return {
    // ✅ tus campos existentes del contexto (ajustalos a tu type)
    price,
    ema20,
    ema50,
    atr14,
    atr_pct,
    vwap,
    rvol20: rv,

    daily, // quedará activo cuando pague subscription

    data_health_check: healthCheck,

    // ✅ compatibilidad hacia atrás
    data_health: {
      expected_limit: expectedLimit,
      candles_received: candles.length,
      missing_candles: healthCheck.missing_candles,
      missing_volume_candles: healthCheck.missing_volume_candles,
    },
  } as any;
}
