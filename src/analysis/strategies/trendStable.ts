import { Candle } from '../../types/market';
import { atrWilder, ema } from '../indicators';

export interface TrendStableEvalResult {
  ok: boolean;
  direction?: 'UP' | 'DOWN';
  failed_reasons: string[];
  key_levels: {
    reference_level: number | null;
    invalidation_level: number | null;
    support: number | null;
    resistance: number | null;
  };
  evidence: {
    ema50: number;
    ema200: number;
    atr14: number;
    close: number;
    checks: Record<string, boolean>;
  };
}

export function evaluateTrendStable1d(candles: Candle[]): TrendStableEvalResult {
  const failed: string[] = [];
  const minCandles = 250;
  if (candles.length < minCandles) {
    return {
      ok: false,
      failed_reasons: [`Datos insuficientes: requiere >= ${minCandles} velas 1d`],
      key_levels: {
        reference_level: null,
        invalidation_level: null,
        support: null,
        resistance: null,
      },
      evidence: {
        ema50: NaN,
        ema200: NaN,
        atr14: NaN,
        close: candles[candles.length - 1]?.close ?? NaN,
        checks: {},
      },
    };
  }

  const closes = candles.map((c) => c.close);
  const ema50Series = ema(closes, 50);
  const ema200Series = ema(closes, 200);
  const atr14Series = atrWilder(candles, 14);

  const close = closes[closes.length - 1];
  const ema50v = ema50Series[ema50Series.length - 1];
  const ema200v = ema200Series[ema200Series.length - 1];
  const atr14v = atr14Series[atr14Series.length - 1];

  const up = ema50v > ema200v && close > ema50v;
  const down = ema50v < ema200v && close < ema50v;

  if (!up && !down)
    failed.push('No hay dirección clara: EMA50/EMA200 y close vs EMA50 no confirman tendencia');

  // filtro separación mínima
  const separation = Math.abs(ema50v - ema200v) / close;
  const separationOk = separation >= 0.01;
  if (!separationOk)
    failed.push('Separación EMA50-EMA200 < 1% (tendencia de baja calidad / lateral)');

  // volatilidad mínima
  const atrPct = atr14v / close;
  const atrOk = atrPct >= 0.01;
  if (!atrOk) failed.push('ATR14/Close < 1% (volatilidad insuficiente)');

  const direction = up ? 'UP' : down ? 'DOWN' : undefined;

  // niveles (MVP): invalidation simple usando mínimo/máximo reciente (lookback 20)
  const lookback = 20;
  const recent = candles.slice(-lookback);
  const recentLows = recent.map((c) => c.low);
  const recentHighs = recent.map((c) => c.high);

  const support = Math.min(...recentLows);
  const resistance = Math.max(...recentHighs);

  const invalidation = direction === 'UP' ? support : direction === 'DOWN' ? resistance : null;

  const ok = failed.length === 0;

  return {
    ok,
    direction,
    failed_reasons: failed,
    key_levels: {
      reference_level: close,
      invalidation_level: invalidation,
      support,
      resistance,
    },
    evidence: {
      ema50: ema50v,
      ema200: ema200v,
      atr14: atr14v,
      close,
      checks: {
        ema50_gt_ema200: ema50v > ema200v,
        close_gt_ema50: close > ema50v,
        separation_ok: separationOk,
        min_volatility_ok: atrOk,
      },
    },
  };
}
