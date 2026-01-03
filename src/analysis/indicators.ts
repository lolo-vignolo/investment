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

export function vwapSeries(candles: Candle[]): number[] {
  let cumPV = 0;
  let cumV = 0;
  const out: number[] = [];

  for (const c of candles) {
    const v = c.volume ?? 0;
    const tp = (c.high + c.low + c.close) / 3;

    cumPV += tp * v;
    cumV += v;

    out.push(cumV > 0 ? cumPV / cumV : tp);
  }

  return out;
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

export function rvol20(candles: Candle[]): number | null {
  if (candles.length < 25) return null;

  const vols = candles.map((c) => c.volume ?? 0);
  const vLast = last(vols) ?? 0;
  const vSma20 = last(sma(vols, 20)) ?? 0;

  if (vSma20 <= 0) return null;
  return vLast / vSma20;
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
