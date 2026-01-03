import { applyTimeAndGapFilters15m } from '../../../domain/utils/intradayTimeFilters';
import { highestHigh, lowestLow } from '../../../domain/utils/prices';
import { IntradayEvalResult } from '../../../types/intraday/intradayBreakout15m.types';
import { MarketContext15m } from '../../../types/intraday/intradayContext';
import { Candle } from '../../../types/market';
import { atrWilder } from '../../indicators';

export function evaluateIntradayBreakout15m(
  c15: Candle[],
  ctx: MarketContext15m,
): IntradayEvalResult {
  const failed: string[] = [];
  //   const tg = applyTimeAndGapFilters15m(ctx);
  //   if (!tg.ok) failed.push(...tg.failed_reasons);

  if (c15.length < 80) failed.push('Datos insuficientes 15m (>=80)');
  if (ctx.data_health.missing_volume_candles > 0) failed.push('Faltan volúmenes en velas (15m)');
  // -----------------------------
  if (failed.length) {
    console.log('[BREAKOUT FAIL]', {
      symbol: 'unknown',
      ts: ctx.as_of_ts,
      failed,
      regime: ctx.regime,
      rvol20: ctx.rvol20,
      vwap: ctx.vwap,
    });
  }

  if (failed.length) {
    return {
      ok: false,
      failed_reasons: failed,
      direction: 'LONG',
      evidence: { ctx },
      key_levels: {
        entry_reference: null,
        invalidation_level: null,
        support: null,
        target_level: null,
        resistance: null,
        units: 'PRICE',
      },
    };
  }

  if (ctx.regime === 'RANGE') failed.push('Regime RANGE (evitar breakouts)');
  if (ctx.rvol20 != null && ctx.rvol20 < 1.2) failed.push('RVOL bajo (< 1.2)');
  if (failed.length) {
    return {
      ok: false,
      failed_reasons: failed,
      direction: 'LONG',

      key_levels: {
        entry_reference: null,
        invalidation_level: null,
        target_level: null,
        support: null,
        resistance: null,
        units: 'PRICE',
      },
      evidence: { ctx },
    };
  }
  /**
   * Lógica:
   * 1 vela = 15 minutos        
        28 velas = 28 * 15 = 420 minutos
        420 min = 7 horas
        Eso es casi el tamaño de una sesión regular de mercado en US equities:
        Market hours: 9:30–16:00 ET = 6.5 horas = 390 min
        390 / 15 = 26 velas
   */
  const rangeLen = 28;
  const rangeWindow = c15.slice(-(rangeLen + 1), -1);
  const rangeHigh = highestHigh(rangeWindow);
  const rangeLow = lowestLow(rangeWindow);

  const last = c15[c15.length - 1];
  const price = last.close;

  const atr14 = atrWilder(c15, 14).at(-1)!;
  const BUFFER_PRICE = 0.0015;
  const BUFFER_VOLATILITY = 0.25;

  const bufferAbs = Math.max(price * BUFFER_PRICE, atr14 * BUFFER_VOLATILITY);

  /**
   * Confirmamos ruptura 15m
   * se rompe por encima del máximo del rango + buffer absoluto
   * o por debajo del mínimo del rango - buffer absoluto
   */
  const upBreak = price > rangeHigh + bufferAbs;
  const downBreak = price < rangeLow - bufferAbs;

  if (!upBreak && !downBreak) failed.push('No hay ruptura confirmada (15m)');

  const direction = upBreak ? 'LONG' : downBreak ? 'SHORT' : null;

  if (direction === 'LONG' && ctx.vwap != null && price < ctx.vwap) {
    failed.push('Breakout UP pero debajo de VWAP');
  }
  if (direction === 'SHORT' && ctx.vwap != null && price > ctx.vwap) {
    failed.push('Breakout DOWN pero encima de VWAP');
  }

  if (failed.length) {
    return {
      ok: false,
      failed_reasons: failed,
      direction: direction ?? 'LONG',
      key_levels: {
        entry_reference: null,
        invalidation_level: null,
        target_level: null,
        support: rangeLow,
        resistance: rangeHigh,
        units: 'PRICE',
      },
      evidence: { rangeLen, rangeHigh, rangeLow, bufferAbs, atr14, price, upBreak, downBreak, ctx },
    };
  }

  const entryReference =
    direction === 'LONG' ? rangeHigh : direction === 'SHORT' ? rangeLow : price;

  const invalidation =
    direction === 'LONG'
      ? rangeHigh - bufferAbs
      : direction === 'SHORT'
        ? rangeLow + bufferAbs
        : null;

  // ✅ target: extensión desde el nivel roto
  // “pro”: aseguramos que el move sea al menos el stopAbs (para RR decente)
  const stopAbs = invalidation != null ? Math.abs(entryReference - invalidation) : NaN;
  const baseMove = Number.isFinite(stopAbs) ? Math.max(stopAbs, atr14) : atr14;

  const targetLevel =
    direction === 'LONG'
      ? entryReference + baseMove
      : direction === 'SHORT'
        ? entryReference - baseMove
        : null;

  return {
    ok: failed.length === 0,
    failed_reasons: failed,
    direction: direction!,
    key_levels: {
      entry_reference: entryReference,
      invalidation_level: invalidation,
      support: rangeLow,
      resistance: rangeHigh,
      target_level: targetLevel,
      units: 'PRICE',
    },
    evidence: { rangeLen, rangeHigh, rangeLow, bufferAbs, atr14, price, upBreak, downBreak, ctx },
  };
}
