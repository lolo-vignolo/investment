import { Candle } from '../types/market';

/**
 * Swing highs/lows (fractal L=2 R=2).
 * Devuelve último swing high/low detectado.
 */
export function lastSwingsFractal(candles: Candle[], left = 2, right = 2) {
  let lastHigh: { price: number; ts: string } | null = null;
  let lastLow: { price: number; ts: string } | null = null;

  // ✅ acá NO recortamos más, ya viene recortado
  const end = candles.length - right;

  for (let i = left; i < end; i++) {
    const cur = candles[i];

    const highsL = candles.slice(i - left, i).every((c) => cur.high > c.high);
    const highsR = candles.slice(i + 1, i + 1 + right).every((c) => cur.high > c.high);

    const lowsL = candles.slice(i - left, i).every((c) => cur.low < c.low);
    const lowsR = candles.slice(i + 1, i + 1 + right).every((c) => cur.low < c.low);

    if (highsL && highsR) lastHigh = { price: cur.high, ts: cur.ts };
    if (lowsL && lowsR) lastLow = { price: cur.low, ts: cur.ts };
  }

  return { lastHigh, lastLow };
}
