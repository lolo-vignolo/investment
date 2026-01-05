import { Candle } from '../types/market';

export function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

export function pct(a: number, b: number) {
  if (a === 0) return 0;
  return (a - b) / a;
}
export function pctResistance(resistance: number, price: number) {
  if (price === 0) return 0;
  return (resistance - price) / price;
}

export function last<T>(arr: T[]): T | undefined {
  return arr[arr.length - 1];
}

// export function vwapSeries(candles: Candle[]): number[] {
//   let cumPV = 0;
//   let cumV = 0;
//   const out: number[] = [];

//   for (const c of candles) {
//     const v = c.volume ?? 0;
//     const tp = (c.high + c.low + c.close) / 3;

//     cumPV += tp * v;
//     cumV += v;

//     out.push(cumV > 0 ? cumPV / cumV : tp);
//   }

//   return out;
// }

// export function rvol20(candles: Candle[]): number | null {
//   if (candles.length < 25) return null;

//   const vols = candles.map((c) => c.volume ?? 0);
//   const vLast = last(vols) ?? 0;
//   const vSma20 = last(sma(vols, 20)) ?? 0;

//   if (vSma20 <= 0) return null;
//   return vLast / vSma20;
// }

export function vwapSeries(candles: Candle[]): (number | null)[] {
  const out: (number | null)[] = [];
  let cumPV = 0;
  let cumV = 0;
  let currentDay = '';

  // Configuración de volumen mínimo
  const MIN_VOLUME_PER_CANDLE = 100; // Ajusta según tus activos
  const MIN_TOTAL_VOLUME = 1000; // Volumen acumulado mínimo

  for (const c of candles) {
    const candleDay = new Date(c.ts).toISOString().split('T')[0];

    // ✅ Reset al cambiar de día
    if (candleDay !== currentDay) {
      cumPV = 0;
      cumV = 0;
      currentDay = candleDay;
    }

    const v = c.volume ?? 0;
    const tp = (c.high + c.low + c.close) / 3;

    // ✅ Solo acumular velas con volumen suficiente
    if (v >= MIN_VOLUME_PER_CANDLE) {
      cumPV += tp * v;
      cumV += v;
    }

    // ✅ Solo calcular VWAP si hay volumen acumulado suficiente
    if (cumV >= MIN_TOTAL_VOLUME) {
      out.push(cumPV / cumV);
    } else {
      out.push(null); // No hay suficiente volumen para VWAP confiable
    }
  }

  return out;
}

// ============================================================================
// RVOL con validación de volumen
// ============================================================================

export function rvol20(candles: Candle[]): number | null {
  if (candles.length < 25) return null;

  const MIN_VOLUME_THRESHOLD = 100; // Volumen mínimo para considerar válida una vela

  const vols = candles.map((c) => c.volume ?? 0);
  const vLast = vols[vols.length - 1];

  // ✅ Verificar que la última vela tenga volumen suficiente
  if (vLast < MIN_VOLUME_THRESHOLD) return null;

  // Calcular SMA20 solo con velas que tienen volumen suficiente
  const validVols = vols.filter((v) => v >= MIN_VOLUME_THRESHOLD);

  // ✅ Necesitamos al menos 20 velas válidas para calcular SMA20
  if (validVols.length < 20) return null;

  // Tomar las últimas 20 velas válidas
  const last20Valid = validVols.slice(-20);
  const vSma20 = last20Valid.reduce((sum, v) => sum + v, 0) / 20;

  if (vSma20 <= 0) return null;

  return vLast / vSma20;
}

export function sma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const out: number[] = [];
  let sum = 0;

  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    const denom = i + 1 < period ? i + 1 : period;
    out.push(sum / denom);
  }

  return out;
}

export function spreadProxyPct(c: Candle): number {
  if (c.close === 0) return 0;
  return (c.high - c.low) / c.close;
}

export function dollarVolumeLast(c: Candle): number | null {
  if (c.volume == null) return null;
  return c.close * c.volume;
}

export function ema(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);

  const out: number[] = [];

  if (values.length < period) {
    // fallback simple: promedio de lo disponible
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return values.map(() => avg);
  }

  // SMA seed
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;

  // rellenamos los primeros period valores con el seed (estilo atrWilder)
  for (let i = 0; i < period; i++) out.push(prev);

  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out.push(prev);
  }

  return out;
}

function trueRanges(candles: Candle[]): number[] {
  if (candles.length === 0) return [];
  const tr: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = i === 0 ? c.close : candles[i - 1].close;
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)));
  }
  return tr;
}

/** ATR clásico (Wilder / RMA) */
export function atrWilder(candles: Candle[], period = 14): number[] {
  const tr = trueRanges(candles);
  if (tr.length === 0) return [];
  if (tr.length < period) {
    // fallback: promedio simple de lo disponible
    const avg = tr.reduce((a, b) => a + b, 0) / tr.length;
    return tr.map(() => avg);
  }

  const out: number[] = [];
  let prev = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = 0; i < tr.length; i++) {
    if (i < period) out.push(prev);
    else {
      prev = (prev * (period - 1) + tr[i]) / period;
      out.push(prev);
    }
  }

  return out;
}

export function atrPct(price: number, atr14: number | null): number | null {
  if (atr14 != null && price > 0) return atr14 / price;
  return null;
}

/** ATR alternativo: EMA(TR). Útil si querés un ATR más “reactivo” */
export function atrEma(candles: Candle[], period = 14): number[] {
  const tr = trueRanges(candles);
  if (tr.length === 0) return [];
  return ema(tr, period);
}

// RSI rápido (mismo estilo que ya usabas)

const EPS = 1e-12;

export function rsi(values: number[], period: number): number[] {
  const n = values.length;
  if (n < period + 1) return Array(n).fill(NaN);

  const out = Array(n).fill(NaN);

  let gainSum = 0;
  let lossSum = 0;

  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    gainSum += Math.max(0, diff);
    lossSum += Math.max(0, -diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  out[period] = calcRsi(avgGain, avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = values[i] - values[i - 1];
    const gain = Math.max(0, diff);
    const loss = Math.max(0, -diff);

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    out[i] = calcRsi(avgGain, avgLoss);
  }

  return out;
}

function calcRsi(avgGain: number, avgLoss: number): number {
  if (avgLoss < EPS) return avgGain < EPS ? 50 : 100;
  if (avgGain < EPS) return 0;

  const rs = avgGain / avgLoss;
  return clamp(100 - 100 / (1 + rs), 0, 100);
}

/**
 * Estima cuánto "budget de riesgo diario" consume una señal en unidades de R.
 * - Siempre devuelve un número NEGATIVO (ej: -1.0R, -1.4R).
 * - No es PnL real, es un control macro conservador.
 */
export function estimateLossRForSignal(params: {
  entryPrice: number;
  stopPrice: number;

  atrPct?: number | null; // ctx.atr_pct (ej: 0.015 => 1.5%)
  scoreTotal?: number | null; // score.total (0..100)
  rrAfterCosts?: number | null; // assessment.rr_after_costs?.rr_ratio
}): number {
  const { entryPrice, stopPrice, atrPct, scoreTotal, rrAfterCosts } = params;

  // --- 0) sanity ---
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return -1;
  if (!Number.isFinite(stopPrice) || stopPrice <= 0) return -1;

  const stopAbs = Math.abs(entryPrice - stopPrice);
  if (!Number.isFinite(stopAbs) || stopAbs <= 0) return -1;

  // --- 1) Penalización por stop vs volatilidad ---
  // stopPct: tamaño del stop relativo al precio
  const stopPct = stopAbs / entryPrice;

  // volPct: volatilidad típica (ATR%) si la tenemos; fallback conservador 1.5%
  const volPct = atrPct != null && Number.isFinite(atrPct) && atrPct > 0 ? atrPct : 0.015;

  // ratio: stop vs volatilidad. Ej: stop=3%, ATR%=1.5% => ratio=2.0
  const stopVsVol = stopPct / volPct;

  // convertimos ratio a unidades: 1 => ~1R, 2 => ~1.7R, etc.
  // clamp para que nunca sea menor a 0.6 ni mayor a 2.3
  const sizeUnits = clamp(0.9 + (stopVsVol - 1) * 0.8, 0.6, 2.3);

  // --- 2) Ajuste por score (mejor score => consume menos) ---
  // scoreTotal esperado 0..100
  const s = scoreTotal != null && Number.isFinite(scoreTotal) ? scoreTotal : 60;
  const score01 = clamp(s / 100, 0, 1);

  // scorePenalty: 0.85 (score alto) .. 1.25 (score bajo)
  const scorePenalty = clamp(1.25 - score01 * 0.4, 0.85, 1.25);

  // --- 3) Ajuste por RR (mejor RR => consume menos) ---
  const rr = rrAfterCosts != null && Number.isFinite(rrAfterCosts) ? rrAfterCosts : 1.2;

  // rrPenalty: RR alto => menos consumo
  // >=1.8 => 0.85, >=1.4 => 0.95, else => 1.1
  const rrPenalty = rr >= 1.8 ? 0.85 : rr >= 1.4 ? 0.95 : 1.1;

  // --- 4) Total ---
  const units = clamp(sizeUnits * scorePenalty * rrPenalty, 0.6, 2.5);

  return -units;
}

export function slopePct(series: number[], lookback: number) {
  if (series.length < lookback + 1) return 0;
  const a = series[series.length - 1];
  const b = series[series.length - 1 - lookback];
  if (b === 0) return 0;
  return (a - b) / b;
}
