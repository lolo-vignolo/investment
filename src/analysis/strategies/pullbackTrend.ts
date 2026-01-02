import { Candle } from '../../types/market';
import { ema, atrWilder } from '../indicators';
import { lastSwingsFractal } from '../swings';
import { highestHigh, lowestLow } from '../../domain/utils/prices';
import { lastSwingsFractalConfirmed } from '../../domain/utils/lastSwingsFractalConfirmed';

export interface PullbackTrendEvalResult {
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

function dailyTrendGate(candles1d: Candle[]) {
  const failed: string[] = [];
  if (candles1d.length < 250) {
    return {
      ok: false as const,
      failed: ['Datos insuficientes 1d (>=250)'],
      direction: undefined as any,
      ema50: NaN,
      ema200: NaN,
      atrPct: NaN,
    };
  }

  const closes = candles1d.map((c) => c.close);
  const ema50 = ema(closes, 50).at(-1)!;
  const ema200 = ema(closes, 200).at(-1)!;
  const close = closes.at(-1)!;
  const atr14 = atrWilder(candles1d, 14).at(-1)!;

  const up = ema50 > ema200 && close > ema50;
  const down = ema50 < ema200 && close < ema50;
  if (!up && !down) failed.push('Gating: no hay tendencia diaria clara');

  const separation = Math.abs(ema50 - ema200) / close;
  if (separation < 0.01) failed.push('Gating: separación EMA50-EMA200 < 1%');

  const atrPct = atr14 / close;
  if (atrPct < 0.01) failed.push('Gating: ATR14/Close < 1%');

  return {
    ok: failed.length === 0,
    failed,
    direction: up ? 'UP' : down ? 'DOWN' : undefined,
    ema50,
    ema200,
    atrPct,
  };
}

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
    const val = 100 - 100 / (1 + rs);
    out.push(val);
  }
  return out;
}

export function evaluatePullbackTrendV1(params: {
  candles1d: Candle[];
  candles15m: Candle[];
}): PullbackTrendEvalResult {
  const failed: string[] = [];

  const gate = dailyTrendGate(params.candles1d);
  if (!gate.ok) failed.push(...gate.failed);

  const c15 = params.candles15m;
  if (c15.length < 80) failed.push('Datos insuficientes 15m (>=80)');

  if (failed.length > 0) {
    return {
      ok: false,
      failed_reasons: failed,
      key_levels: {
        reference_level: null,
        invalidation_level: null,
        support: null,
        resistance: null,
      },
      evidence: { gate },
    };
  }

  const closes15 = c15.map((c) => c.close);
  const closeNow = closes15.at(-1)!;

  const lookbackSwing = 40;
  const win = c15.slice(-lookbackSwing);
  const swingHigh = highestHigh(win);
  const swingLow = lowestLow(win);

  // pullback depth en %
  let depthPct: number;
  if (gate.direction === 'UP') {
    depthPct = (swingHigh - closeNow) / swingHigh;
  } else {
    depthPct = (closeNow - swingLow) / swingLow;
  }

  const depthOk = depthPct >= 0.03 && depthPct <= 0.1;
  if (!depthOk)
    failed.push(`Pullback depth fuera de rango (actual=${(depthPct * 100).toFixed(2)}%)`);

  // estabilización
  const rsi14 = rsi(closes15, 14).at(-1);
  const ema20 = ema(closes15, 20).at(-1)!;

  const rsiNeutral = rsi14 !== undefined ? rsi14 >= 40 && rsi14 <= 60 : false;
  if (!rsiNeutral) failed.push(`RSI no en zona neutral (actual=${rsi14?.toFixed(1) ?? 'NA'})`);

  const ema20Check = gate.direction === 'UP' ? closeNow > ema20 : closeNow < ema20;
  if (!ema20Check) failed.push('No hay señal de estabilización: close vs EMA20 (15m)');

  // niveles
  // niveles (pro)
  const ref = closeNow;

  const swings = lastSwingsFractalConfirmed(c15, 2, 2);
  const lastSwingLow15m = swings.lastLow?.price ?? null;
  const lastSwingHigh15m = swings.lastHigh?.price ?? null;

  // invalidation pro:
  // - long: último swing low 15m
  // - short: último swing high 15m
  const invalidation = gate.direction === 'UP' ? lastSwingLow15m : lastSwingHigh15m;

  if (invalidation == null) {
    failed.push('No se pudo determinar invalidation estructural (swing fractal 15m).');
  }

  // support/resistance (solo para UI / contexto; no para stop)
  const last20 = c15.slice(-20);
  const support = lowestLow(last20);
  const resistance = highestHigh(last20);

  const ok = failed.length === 0;

  return {
    ok,
    direction: gate.direction,
    failed_reasons: failed,
    key_levels: {
      reference_level: ref,
      invalidation_level: invalidation,
      support,
      resistance,
    },
    evidence: {
      gate,
      pullback: { lookbackSwing, swingHigh, swingLow, depthPct },
      stabilization: { rsi14, ema20, rsiNeutral, ema20Check },
      anchors: {
        swings_15m: {
          method: 'fractal_2_2',
          last_swing_low: swings.lastLow ?? null,
          last_swing_high: swings.lastHigh ?? null,
        },
      },
    },
  };
}
