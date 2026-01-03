import { Regime } from '../../types/intraday/intradayContext';

export function detectRegime15m(params: {
  price: number;
  ema20: number;
  ema50: number;
  atr14: number;
  atr_pct: number;
}): Regime {
  const { price, ema20, ema50, atr14, atr_pct } = params;

  if (!Number.isFinite(price) || price <= 0) return 'UNKNOWN';
  if (!Number.isFinite(atr14) || atr14 <= 0) return 'UNKNOWN';

  const trendStrength = Math.abs(ema20 - ema50) / atr14;

  // volatilidad alta intradía
  if (atr_pct > 0.02) return 'HIGH_VOL';

  // trending si las EMAs están separadas de forma material
  if (trendStrength >= 0.8) return 'TREND';

  // rango si trendStrength es bajo
  if (trendStrength < 0.5) return 'RANGE';

  return 'UNKNOWN';
}
