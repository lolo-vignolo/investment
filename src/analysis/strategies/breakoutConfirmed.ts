import { Candle } from '../../types/market';
import { ema, atrWilder } from '../indicators';
import { highestHigh, lowestLow } from '../../domain/utils/prices';

export interface BreakoutEvalResult {
  ok: boolean;
  direction?: 'UP' | 'DOWN';
  failed_reasons: string[];
  key_levels: {
    reference_level: number | null;
    invalidation_level: number | null;
    support: number | null;
    resistance: number | null;
  };
  evidence: any;
}

function dailyContextNotAgainst(candles1d: Candle[]) {
  if (candles1d.length < 250)
    return { ok: true, note: 'Sin gating 1d estricto (datos insuficientes)' };

  const closes = candles1d.map((c) => c.close);
  const ema50 = ema(closes, 50).at(-1)!;
  const ema200 = ema(closes, 200).at(-1)!;
  const close = closes.at(-1)!;

  const up = ema50 > ema200 && close > ema50;
  const down = ema50 < ema200 && close < ema50;

  return { ok: true, up, down, ema50, ema200, close };
}

export function evaluateBreakoutConfirmedV1(params: {
  candles1d: Candle[];
  candles15m: Candle[];
}): BreakoutEvalResult {
  const failed: string[] = [];
  const c15 = params.candles15m;

  if (c15.length < 60) failed.push('Datos insuficientes 15m (>=60)');

  if (failed.length) {
    return {
      ok: false,
      failed_reasons: failed,
      key_levels: {
        reference_level: null,
        invalidation_level: null,
        support: null,
        resistance: null,
      },
      evidence: {},
    };
  }

  const rangeLen = 28;
  const rangeWindow = c15.slice(-(rangeLen + 1), -1); // rango hasta la vela anterior
  const rangeHigh = highestHigh(rangeWindow);
  const rangeLow = lowestLow(rangeWindow);

  const last = c15.at(-1)!;
  const closeNow = last.close;

  // ✅ Buffer "pro" (absoluto), evita falsos breakouts y hace invalidation más realista.
  // max(0.15% del precio, 0.25*ATR14_15m)
  const atr14_15m = atrWilder(c15, 14).at(-1)!;
  const bufferAbs = Math.max(closeNow * 0.0015, atr14_15m * 0.25);

  // Confirmación: debe superar el borde + buffer
  const upBreak = closeNow > rangeHigh + bufferAbs;
  const downBreak = closeNow < rangeLow - bufferAbs;

  if (!upBreak && !downBreak) {
    failed.push('No hay ruptura confirmada (close no supera rango con buffer)');
  }

  const direction = upBreak ? 'UP' : downBreak ? 'DOWN' : undefined;

  // contexto diario
  const ctx = dailyContextNotAgainst(params.candles1d);
  // v1: si daily está claramente en contra, anulamos
  if (direction === 'UP' && (ctx as any).down) {
    failed.push('Contexto 1d fuertemente bajista (contradice ruptura UP)');
  }
  if (direction === 'DOWN' && (ctx as any).up) {
    failed.push('Contexto 1d fuertemente alcista (contradice ruptura DOWN)');
  }

  // ✅ Invalidation real = "volver dentro del rango" (con buffer)
  // - UP: perder el borde superior (rangeHigh) y meterse dentro => rangeHigh - buffer
  // - DOWN: recuperar el borde inferior (rangeLow) y meterse dentro => rangeLow + buffer
  const invalidation =
    direction === 'UP' ? rangeHigh - bufferAbs : direction === 'DOWN' ? rangeLow + bufferAbs : null;

  const ok = failed.length === 0;

  return {
    ok,
    direction,
    failed_reasons: failed,
    key_levels: {
      reference_level: direction === 'UP' ? rangeHigh : direction === 'DOWN' ? rangeLow : closeNow,
      invalidation_level: invalidation,
      support: rangeLow,
      resistance: rangeHigh,
    },
    evidence: {
      range: { rangeLen, rangeHigh, rangeLow, bufferAbs, atr14_15m },
      breakout: { closeNow, upBreak, downBreak },
      daily_context: ctx,
    },
  };
}
