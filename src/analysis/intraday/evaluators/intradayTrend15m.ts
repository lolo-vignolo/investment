import { applyTimeAndGapFilters15m } from '../../../domain/utils/intradayTimeFilters';
import { lastSwingsFractalConfirmed } from '../../../domain/utils/lastSwingsFractalConfirmed';
import { MarketContext15m } from '../../../types/intraday/intradayContext';
import { Candle } from '../../../types/market';
import { ema, atrEma } from '../../indicators';
import { lastSwingsFractal } from '../../swings';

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

function last<T>(arr: T[]) {
  return arr[arr.length - 1];
}

function slopePct(series: number[], lookback: number) {
  if (series.length < lookback + 1) return 0;
  const a = series[series.length - 1];
  const b = series[series.length - 1 - lookback];
  if (b === 0) return 0;
  return (a - b) / b;
}

export function evaluateIntradayTrend15m(
  c15: Candle[],
  ctx: MarketContext15m,
): IntradayEvaluatorResult {
  const failed: string[] = [];
  //   const tg = applyTimeAndGapFilters15m(ctx);
  //   if (!tg.ok) failed.push(...tg.failed_reasons);
  // -----------------------------
  // 0) Data health + filtros pro
  // -----------------------------
  if (c15.length < 120) failed.push('Datos insuficientes 15m (>=120)');
  if (ctx.data_health.missing_volume_candles > 0) failed.push('Faltan volúmenes en velas (15m)');

  // Trend funciona mejor con volumen y tendencia (no rango)
  if (ctx.regime === 'RANGE') failed.push('Regime RANGE (trend baja calidad)');
  if (ctx.rvol20 != null && ctx.rvol20 < 1.1) failed.push('RVOL bajo (< 1.1)');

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

  const ema20 = last(ema(closes, 20))!;
  const ema50 = last(ema(closes, 50))!;
  const atr14 = last(atrEma(c15, 14))!;

  // Dirección intradía: EMA20 vs EMA50 + pendiente EMA20
  const ema20Slope = slopePct(ema(closes, 20), 10); // ~2.5h en 15m

  const trendUp = ema20 > ema50 && price >= ema20 && ema20Slope > 0;
  const trendDown = ema20 < ema50 && price <= ema20 && ema20Slope < 0;

  if (!trendUp && !trendDown) {
    failed.push('No hay tendencia intradía clara (EMA20/EMA50 + slope EMA20).');
  }

  // -----------------------------
  // 2) VWAP alignment (pro)
  // -----------------------------
  if (ctx.vwap != null) {
    if (trendUp && price < ctx.vwap) failed.push('Trend UP pero precio debajo de VWAP');
    if (trendDown && price > ctx.vwap) failed.push('Trend DOWN pero precio encima de VWAP');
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
  const baseMove = Number.isFinite(stopAbs) ? Math.max(stopAbs, atr14) : atr14;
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
      ema20,
      ema50,
      ema20_slope_pct: ema20Slope,
      atr14,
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
