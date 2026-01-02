import { Candle } from '../../types/market';

export function pctChange(from: number, to: number) {
  return (to - from) / from;
}

export function highestHigh(candles: Candle[]) {
  return Math.max(...candles.map((c) => c.high));
}

export function lowestLow(candles: Candle[]) {
  return Math.min(...candles.map((c) => c.low));
}
