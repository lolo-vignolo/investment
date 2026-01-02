import { lastSwingsFractal } from '../../analysis/swings';
import { Candle } from '../../types/market';

export function lastSwingsFractalConfirmed(candles: Candle[], left = 2, right = 2) {
  const usable = candles.slice(0, Math.max(0, candles.length - right));
  return lastSwingsFractal(usable, left, right);
}
