import {
  atrEma,
  atrPct,
  atrWilder,
  ema,
  last,
  rsi,
  rvol20,
  vwapSeries,
} from '../analysis/indicators';
import { Candle } from '../types/market';

export class IndicatorsService {
  getATR14(candles: Candle[]): number {
    return last(atrWilder(candles, 14))!;
  }

  getATRPct(price: number, atr14: number | null): number | null {
    return atrPct(price, atr14);
  }

  getEMA20(closes: number[]): number {
    return last(ema(closes, 20))!;
  }

  getEMA50(closes: number[]): number {
    return last(ema(closes, 50))!;
  }

  getVwapSeries(candles: Candle[]): (number | null)[] {
    return vwapSeries(candles);
  }

  getRvol20(candles: Candle[]): number | null {
    return rvol20(candles);
  }

  getRSI14(closes: number[]): number {
    return last(rsi(closes, 14))!;
  }

  getATR_EMA14(candles: Candle[]): number {
    return last(atrEma(candles, 14))!;
  }
}
