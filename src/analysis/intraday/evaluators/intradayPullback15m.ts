import { applyTimeAndGapFilters15m } from '../../../domain/utils/intradayTimeFilters';
import { lastSwingsFractalConfirmed } from '../../../domain/utils/lastSwingsFractalConfirmed';
import { MarketContext15m } from '../../../types/intradayContext';
import { Candle } from '../../../types/market';
import { ema, atrEma } from '../../indicators';
import { lastSwingsFractal } from '../../swings';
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
  key_levels: IntradayKeyLevels;
  evidence: any;
};

function last<T>(arr: T[]) {
  return arr[arr.length - 1];
}

// RSI rápido (mismo estilo que ya usabas)
function rsi(values: number[], period: number) {
  if (values.length < period + 1) return [];
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    gains.push(Math.max(0, diff));
    losses.push(Math.max(0, -diff));
  }
  const avgGain = ema(gains, period);
  const avgLoss = ema(losses, period);
  const out: number[] = [];
  for (let i = 0; i < avgGain.length; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    const rs = l === 0 ? 100 : g / l;
    out.push(100 - 100 / (1 + rs));
  }
  return out;
}

export function evaluateIntradayPullback15m(
  c15: Candle[],
  ctx: MarketContext15m,
): IntradayEvaluatorResult {
  const failed: string[] = [];
  const tg = applyTimeAndGapFilters15m(ctx);

  if (!tg.ok) failed.push(...tg.failed_reasons);
  // -----------------------------
  // 0) Data health + filtros pro
  // -----------------------------
  if (c15.length < 140) failed.push('Datos insuficientes 15m (>=140)');
  if (ctx.data_health.missing_volume_candles > 0) failed.push('Faltan volúmenes en velas (15m)');
  if (!tg.ok) failed.push(...tg.failed_reasons);

  // Pullback funciona mal en RANGE o con muy poco volumen relativo
  if (ctx.regime === 'RANGE') failed.push('Regime RANGE (pullback baja calidad)');
  if (ctx.rvol20 != null && ctx.rvol20 < 1.2) failed.push('RVOL bajo (< 1.2)');

  if (failed.length) {
    return {
      ok: false,
      failed_reasons: failed,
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

  const ema20 = last(ema(closes, 20))!;
  const ema50 = last(ema(closes, 50))!;
  const atr14 = last(atrEma(c15, 14))!;
  const rsi14 = last(rsi(closes, 14));

  // 1) Tendencia intradía (contexto)
  const trendUp = ema20 > ema50;
  const trendDown = ema20 < ema50;

  if (!trendUp && !trendDown) {
    failed.push('No hay tendencia intradía (EMA20 ~ EMA50).');
  }

  // 2) Pullback: precio “vuelve” hacia EMA20/EMA50 pero sin romper estructura
  const distToEma20Pct = Math.abs((price - ema20) / price);

  // Rangos razonables intradía (ajustables):
  const MIN_PULLBACK = 0.003; // 0.30%
  const MAX_PULLBACK = 0.015; // 1.50%
  if (distToEma20Pct < MIN_PULLBACK) failed.push('Pullback muy pequeño (no hay retroceso).');
  if (distToEma20Pct > MAX_PULLBACK)
    failed.push('Pullback demasiado profundo (riesgo de reversión).');

  const RSI_LONG_MIN = 35;
  const RSI_LONG_MAX = 65;

  const RSI_SHORT_MIN = 35;
  const RSI_SHORT_MAX = 65;

  // pero condicionado por trendUp / trendDown
  const rsiOk =
    rsi14 != null
      ? trendUp
        ? rsi14 >= RSI_LONG_MIN && rsi14 <= RSI_LONG_MAX
        : trendDown
          ? rsi14 >= RSI_SHORT_MIN && rsi14 <= RSI_SHORT_MAX
          : false
      : false;
  if (!rsiOk) failed.push(`RSI fuera de rango (${rsi14?.toFixed(1) ?? 'NA'}).`);

  // Para “long pullback”: queremos que el precio esté cerca y empiece a recuperar (>= EMA20)
  // Para “short pullback”: lo contrario (<= EMA20)
  const ema20RecoverOk = trendUp ? price >= ema20 : trendDown ? price <= ema20 : false;
  if (!ema20RecoverOk) failed.push('No hay recuperación vs EMA20 (aún no estabiliza).');

  // -----------------------------
  // 6) VWAP alignment (pro)
  // -----------------------------
  // Si hay VWAP: en long prefiero estar >= VWAP; en short <= VWAP
  if (ctx.vwap != null) {
    if (trendUp && price < ctx.vwap) failed.push('Trend UP pero precio debajo de VWAP');
    if (trendDown && price > ctx.vwap) failed.push('Trend DOWN pero precio encima de VWAP');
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
    ? (swings.lastHigh?.price ?? price + atr14)
    : trendDown
      ? (swings.lastLow?.price ?? price - atr14)
      : null;

  const ok = failed.length === 0;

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
    evidence: {
      ema20,
      ema50,
      atr14,
      rsi14,
      dist_to_ema20_pct: distToEma20Pct,
      direction: trendUp ? 'UP' : trendDown ? 'DOWN' : 'NONE',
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
