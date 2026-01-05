import { applyTimeAndGapFilters15m } from '../../../utils/intradayTimeFilters';
import { lastSwingsFractalConfirmed } from '../../../utils/lastSwingsFractalConfirmed';
import { MarketContext15m } from '../../../types/intraday/intradayContext';
import { Candle } from '../../../types/market';
import { ema, atrEma, rsi, last } from '../../indicators';

export type IntradayKeyLevels = {
  entry_reference: number | null;
  invalidation_level: number | null;
  target_level: number | null;

  // ✅ opcionales, solo breakout las llena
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

export function evaluateIntradayPullback15m(
  c15: Candle[],
  indicators: {
    rvol20: number | null;
    atr14: number | null;
    ema20: number | null;
    ema50: number | null;
    vwap: number | null;
    atrEma: number | null;
    rsi14: number | null;
  },
  ctx: MarketContext15m,
): IntradayEvaluatorResult {
  const failed: string[] = [];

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

  const closes = c15.map((c) => c.close);
  const price = last(closes)!;

  // 1) Tendencia intradía (contexto)
  const trendUp = indicators.ema20! > indicators.ema50!;
  const trendDown = indicators.ema20! < indicators.ema50!;

  if (!trendUp && !trendDown) {
    failed.push('No hay tendencia intradía (EMA20 ~ EMA50).');
  }

  // 2) Pullback: precio “vuelve” hacia EMA20/EMA50 pero sin romper estructura
  const distToEma20Pct = Math.abs((price - indicators.ema20!) / price);

  // Rangos razonables intradía (ajustables):
  const MIN_PULLBACK = 0.003; // 0.30%
  const MAX_PULLBACK = 0.015; // 1.50%
  if (distToEma20Pct < MIN_PULLBACK) failed.push('Pullback muy pequeño (no hay retroceso).');
  if (distToEma20Pct > MAX_PULLBACK)
    failed.push('Pullback demasiado profundo (riesgo de reversión).');

  // Long pullback: busca recuperación desde oversold
  const RSI_LONG_MIN = 35; // no demasiado bajo (no reversión)
  const RSI_LONG_MAX = 60; // no demasiado alto (aún hay momentum)

  // Short pullback: busca rechazo desde overbought
  const RSI_SHORT_MIN = 40; // no demasiado bajo (aún bearish)
  const RSI_SHORT_MAX = 65; // pullback desde overbought

  // pero condicionado por trendUp / trendDown
  const rsiOk =
    indicators.rsi14 != null
      ? trendUp
        ? indicators.rsi14 >= RSI_LONG_MIN && indicators.rsi14 <= RSI_LONG_MAX
        : trendDown
          ? indicators.rsi14 >= RSI_SHORT_MIN && indicators.rsi14 <= RSI_SHORT_MAX
          : false
      : false;
  if (!rsiOk) failed.push(`RSI fuera de rango (${indicators.rsi14?.toFixed(1) ?? 'NA'}).`);

  // Para “long pullback”: queremos que el precio esté cerca y empiece a recuperar (>= EMA20)
  // Para “short pullback”: lo contrario (<= EMA20)
  const ema20RecoverOk = trendUp
    ? price >= indicators.ema20!
    : trendDown
      ? price <= indicators.ema20!
      : false;
  if (!ema20RecoverOk) failed.push('No hay recuperación vs EMA20 (aún no estabiliza).');

  // -----------------------------
  // 6) VWAP alignment (pro)
  // -----------------------------
  // Si hay VWAP: en long prefiero estar >= VWAP; en short <= VWAP
  if (indicators.vwap != null) {
    if (trendUp && price < indicators.vwap) failed.push('Trend UP pero precio debajo de VWAP');
    if (trendDown && price > indicators.vwap) failed.push('Trend DOWN pero precio encima de VWAP');
  }

  // 4) Invalidation estructural: swing low/high
  const swings = lastSwingsFractalConfirmed(c15, 2, 2);
  const invalidation = trendUp
    ? (swings.lastLow?.price ?? null)
    : trendDown
      ? (swings.lastHigh?.price ?? null)
      : null;

  if (invalidation == null)
    failed.push('No se pudo determinar invalidation estructural (swing fractal 15m).');

  // 5) Target: vuelta al último swing en dirección de la tendencia (si existe) o 1*ATR
  const target = trendUp
    ? (swings.lastHigh?.price ?? price + indicators.atrEma!)
    : trendDown
      ? (swings.lastLow?.price ?? price - indicators.atrEma!)
      : null;

  const ok = failed.length === 0;
  const direction: 'LONG' | 'SHORT' = trendUp ? 'LONG' : 'SHORT';

  return {
    ok,
    failed_reasons: failed,
    key_levels: {
      entry_reference: price,
      invalidation_level: invalidation,
      target_level: target,
      units: 'PRICE',
      resistance: null,
      support: null,
    },
    direction,
    evidence: {
      ema20: indicators.ema20,
      ema50: indicators.ema50,
      atrEma: indicators.atrEma,
      rsi14: indicators.rsi14,
      dist_to_ema20_pct: distToEma20Pct,
      direction: direction,
      swings: {
        method: 'fractal_2_2',
        last_swing_low: swings.lastLow ?? null,
        last_swing_high: swings.lastHigh ?? null,
      },
      thresholds: {
        MIN_PULLBACK,
        MAX_PULLBACK,
        RSI_LONG_MIN,
        RSI_LONG_MAX,
        RSI_SHORT_MIN,
        RSI_SHORT_MAX,
      },
      ctx,
    },
  };
}
