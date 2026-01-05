import { lastSwingsFractalConfirmed } from '../../../utils/lastSwingsFractalConfirmed';
import { MarketContext15m } from '../../../types/intraday/intradayContext';
import { Candle } from '../../../types/market';
import { ema, atrEma, last } from '../../indicators';

export type IntradayKeyLevels = {
  entry_reference: number | null;
  invalidation_level: number | null;
  target_level: number | null;
  support?: number | null;
  resistance?: number | null;

  units: 'PRICE';
};

export type IntradayEvaluatorResult = {
  ok: boolean;
  failed_reasons: string[];
  direction: 'LONG' | 'SHORT';
  key_levels: IntradayKeyLevels;
  evidence: any;
};

function slopePct(series: number[], lookback: number) {
  if (series.length < lookback + 1) return 0;
  const a = series[series.length - 1];
  const b = series[series.length - 1 - lookback];
  if (b === 0) return 0;
  return (a - b) / b;
}

export function evaluateIntradayTrend15m(
  c15: Candle[],
  indicators: {
    rvol20: number | null;
    atr14: number | null;
    ema20: number | null;
    ema50: number | null;
    vwap: number | null;
    atrEma: number | null;
  },
  ctx: MarketContext15m,
): IntradayEvaluatorResult {
  const failed: string[] = [];

  if (indicators.rvol20 != null && indicators.rvol20 < 0.25)
    failed.push('RVOL extremadamente bajo (< 0.25)');

  if (failed.length) {
    return {
      ok: false,
      failed_reasons: failed,
      direction: 'LONG',
      key_levels: {
        entry_reference: null,
        invalidation_level: null,
        target_level: null,
        units: 'PRICE',
      },
      evidence: { ctx },
    };
  }
  // -----------------------------
  const closes = c15.map((c) => c.close);
  const price = last(closes)!;

  // Dirección intradía: EMA20 vs EMA50 + pendiente EMA20
  const ema20Slope = slopePct(ema(closes, 20), 10); // ~2.5h en 15m

  const trendUp =
    indicators.ema20! > indicators.ema50! && price >= indicators.ema20! && ema20Slope > 0;
  const trendDown =
    indicators.ema20! < indicators.ema50! && price <= indicators.ema20! && ema20Slope < 0;

  if (!trendUp && !trendDown) {
    failed.push('No hay tendencia intradía clara (EMA20/EMA50 + slope EMA20).');
  }

  // -----------------------------
  // 2) VWAP alignment (pro)
  // -----------------------------
  if (indicators.vwap != null) {
    if (trendUp && price < indicators.vwap) failed.push('Trend UP pero precio debajo de VWAP');
    if (trendDown && price > indicators.vwap) failed.push('Trend DOWN pero precio encima de VWAP');
  }

  // Invalidation estructural: último swing contra tu dirección
  const swings = lastSwingsFractalConfirmed(c15, 2, 2);
  const invalidation = trendUp
    ? (swings.lastLow?.price ?? null)
    : trendDown
      ? (swings.lastHigh?.price ?? null)
      : null;

  if (invalidation == null) {
    failed.push('No se pudo determinar invalidation estructural (swing fractal 15m).');
  }

  // Target “pro” simple: 1R o 1 ATR, lo que sea más conservador
  // (esto solo define un target_level inicial; el builder puede recalcular si querés)
  const stopAbs = invalidation != null ? Math.abs(price - invalidation) : NaN;
  const baseMove = Number.isFinite(stopAbs)
    ? Math.max(stopAbs, indicators.atr14!)
    : indicators.atr14!;
  const target = trendUp ? price + baseMove : trendDown ? price - baseMove : null;

  const ok = failed.length === 0;

  return {
    ok,
    failed_reasons: failed,
    direction: trendUp ? 'LONG' : 'SHORT',
    key_levels: {
      entry_reference: price,
      invalidation_level: invalidation,
      target_level: target,
      units: 'PRICE',
      resistance: null,
      support: null,
    },
    evidence: {
      ema20: indicators.ema20,
      ema50: indicators.ema50,
      ema20_slope_pct: ema20Slope,
      atr14: indicators.atr14,
      swings: {
        method: 'fractal_2_2',
        last_swing_low: swings.lastLow ?? null,
        last_swing_high: swings.lastHigh ?? null,
      },
      direction: trendUp ? 'UP' : trendDown ? 'DOWN' : 'NONE',
      ctx,
    },
  };
}
