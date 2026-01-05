import { highestHigh, lowestLow } from '../../../utils/prices';
import { IntradayEvalResult } from '../../../types/intraday/intradayBreakout15m.types';
import { MarketContext15m } from '../../../types/intraday/intradayContext';
import { Candle } from '../../../types/market';

export function evaluateIntradayBreakout15m(
  c15: Candle[],
  indicators: {
    rvol20: number | null;
    atr14: number | null;
    vwap: number | null;
  },
  ctx: MarketContext15m,
): IntradayEvalResult {
  const failed: string[] = [];

  console.log(indicators.rvol20);
  console.log(indicators.atr14);

  if (indicators.rvol20 != null && indicators.rvol20 < 0.3)
    failed.push('RVOL extremadamente bajo (< 0.3)');
  if (indicators.atr14 == null) failed.push('ATR14 no disponible');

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
  console.log('logicc');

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

  const BUFFER_PRICE = 0.0015;
  const BUFFER_VOLATILITY = 0.25;

  const bufferPrice = price * BUFFER_PRICE;
  const bufferVol = indicators.atr14! * BUFFER_VOLATILITY;
  const bufferAbs = Math.min(
    Math.max(bufferPrice, bufferVol * 0.5), // Mínimo medio ATR
    price * 0.005, // Máximo 0.5%
  );

  /**
   * Confirmamos ruptura 15m
   * se rompe por encima del máximo del rango + buffer absoluto
   * o por debajo del mínimo del rango - buffer absoluto
   */
  const upBreak = price > rangeHigh + bufferAbs;
  const downBreak = price < rangeLow - bufferAbs;

  if (!upBreak && !downBreak) failed.push('No hay ruptura confirmada (15m)');

  const direction = upBreak ? 'LONG' : downBreak ? 'SHORT' : null;

  if (direction === 'LONG' && indicators.vwap != null && price < indicators.vwap) {
    failed.push('Breakout UP pero debajo de VWAP');
  }
  if (direction === 'SHORT' && indicators.vwap != null && price > indicators.vwap) {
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
      evidence: {
        rangeLen,
        rangeHigh,
        rangeLow,
        bufferAbs,
        indicators,
        price,
        upBreak,
        downBreak,
        ctx,
      },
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
  const baseMove = Number.isFinite(stopAbs)
    ? Math.max(stopAbs, indicators.atr14!)
    : indicators.atr14!;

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
    evidence: {
      rangeLen,
      rangeHigh,
      rangeLow,
      bufferAbs,
      indicators,
      price,
      upBreak,
      downBreak,
      ctx,
    },
  };
}
