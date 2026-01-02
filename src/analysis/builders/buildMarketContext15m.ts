import { detectRegime15m } from '../../domain/utils/detectTegime15m';
import { DailyLevels, MarketContext15m } from '../../types/intradayContext';
import { Candle } from '../../types/market';
import { atrWilder, dollarVolumeLast, ema, last, rvol20, vwapSeries } from '../indicators';

export function buildMarketContext15m(params: {
  candles: Candle[];
  expectedLimit?: number;
  daily?: Partial<DailyLevels>;
}): MarketContext15m {
  const { candles, expectedLimit } = params;

  const lastC = last(candles);
  if (!lastC) {
    throw new Error('buildMarketContext15m: no candles');
  }

  const closes = candles.map((c) => c.close);
  const ema20 = last(ema(closes, 20)) ?? lastC.close;
  const ema50 = last(ema(closes, 50)) ?? lastC.close;
  const atr14 = last(atrWilder(candles, 14)) ?? 0;

  const price = lastC.close;
  const atr_pct = price > 0 ? atr14 / price : 0;

  const missingVolumeCandles = candles.reduce((acc, c) => acc + (c.volume == null ? 1 : 0), 0);

  const missingCandles = expectedLimit != null ? Math.max(0, expectedLimit - candles.length) : 0;

  const vwap = missingVolumeCandles === 0 ? (last(vwapSeries(candles)) ?? null) : null;
  const dist_to_vwap_pct = vwap != null && price > 0 ? (price - vwap) / price : null;

  const rv = missingVolumeCandles === 0 ? rvol20(candles) : null;
  const dv = missingVolumeCandles === 0 ? dollarVolumeLast(lastC) : null;

  const daily: DailyLevels = {
    prev_high: params.daily?.prev_high ?? null,
    prev_low: params.daily?.prev_low ?? null,
    prev_close: params.daily?.prev_close ?? null,
    today_open: params.daily?.today_open ?? null,
    gap_pct: params.daily?.gap_pct ?? null,
  };

  const regime = detectRegime15m({ price, ema20, ema50, atr14, atr_pct });

  return {
    timeframe: '15m',
    as_of_ts: lastC.ts,
    price,

    ema20,
    ema50,
    atr14,
    atr_pct,

    vwap,
    dist_to_vwap_pct,

    rvol20: rv,
    dollar_volume_last: dv,

    daily,

    regime,

    data_health: {
      expected_limit: expectedLimit ?? null,
      candles_received: candles.length,
      missing_candles: missingCandles,
      missing_volume_candles: missingVolumeCandles,
    },
  };
}
