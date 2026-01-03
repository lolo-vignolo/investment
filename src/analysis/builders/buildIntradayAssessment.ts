import { lastSwingsFractalConfirmed } from '../../domain/utils/lastSwingsFractalConfirmed';
import {
  IntradayAssessment,
  TradeabilityScore,
  IntradayStrategyId,
} from '../../types/intraday/dto.intraday';
import { Regime } from '../../types/intraday/intradayContext';
import { Candle } from '../../types/market';
import { clamp, last, pct, pctResistance, atrWilder, ema } from '../indicators';

type BuildParams = {
  strategy_id: IntradayStrategyId; // ✅ intraday ids
  candles15m: Candle[];
  key_levels: {
    support?: number | null;
    resistance?: number | null;
    reference_level?: number | null;
    invalidation_level?: number | null;
    target_level?: number | null;
    units?: 'PRICE';
  };
  capital_usd?: number;
  risk_budget_pct?: number;
  // ✅ Agregamos el contexto opcional
  context?: {
    vwap?: number | null;
    rvol20?: number | null;
    regime?: Regime;
  };

  execution_params?: {
    spread_bps?: number;
    entry_slippage_bps?: number;
    stop_slippage_bps?: number;
    fees_bps?: number;
  };

  direction?: 'LONG' | 'SHORT';
};

function applyBps(price: number, bps: number, sign: 1 | -1): number {
  return price * (1 + (bps / 10_000) * sign);
}

export function buildIntradayAssessment(params: BuildParams): {
  assessment: IntradayAssessment;
  score: TradeabilityScore;
} {
  const { strategy_id, candles15m, key_levels, context, direction } = params;

  if (candles15m.length < 80) throw new Error('Intraday assessment requiere >= 80 velas 15m');

  const lastC = last(candles15m)!;
  const closes = candles15m.map((c) => c.close);
  const ema20 = last(ema(closes, 20))!;
  const ema50 = last(ema(closes, 50))!;
  const atr14 = last(atrWilder(candles15m, 14))!;

  const price = lastC.close;

  const invalidation = key_levels.invalidation_level ?? null;

  if (invalidation == null) {
    const assessment: IntradayAssessment = {
      version: 'v1.0',
      timeframe: '15m', // ✅
      as_of_candle_ts: lastC.ts,
      entry: { last_price: price },
      risk: { invalidation_level: price, stop_distance_abs: 0, stop_distance_pct: 0 },
      reward: {
        target_level: price,
        target_distance_abs: 0,
        target_distance_pct: 0,
        target_source: 'UNKNOWN',
      },
      rr: { rr_ratio: 0, rr_bucket: 'LOW' },
      verdict: {
        setup_state: 'INCOMPLETE',
        reason_codes: ['MISSING_INVALIDATION'],
        notes: ['No hay invalidation_level confiable para evaluar tradeabilidad intradía.'],
      },
    };

    const score: TradeabilityScore = {
      total: 0,
      components: { location: 0, room: 0, risk: 0 },
      normalization: {
        min_stop_pct: 0.0025,
        max_stop_pct: 0.012,
        min_room_pct: 0.008,
        max_dist_ema20_pct: 0.015,
      },
    };

    return { assessment, score };
  }

  const stopAbs = Math.abs(price - invalidation);
  const stopPct = stopAbs / price;

  const swings = lastSwingsFractalConfirmed(candles15m, 2, 2);

  let targetLevel =
    key_levels.target_level ?? key_levels.resistance ?? key_levels.reference_level ?? price;
  let targetSource: IntradayAssessment['reward']['target_source'] =
    key_levels.target_level != null
      ? 'EVALUATOR'
      : key_levels.resistance
        ? 'RESISTANCE'
        : 'UNKNOWN';

  if (strategy_id === 'INTRADAY_BREAKOUT') {
    if (key_levels.reference_level != null) {
      const dirUp = price >= key_levels.reference_level;
      targetLevel = dirUp ? key_levels.reference_level + atr14 : key_levels.reference_level - atr14;
      targetSource = 'RANGE_EXT';
    }
  }

  if (strategy_id === 'INTRADAY_PULLBACK') {
    const assumeUp = ema20 >= ema50;
    if (assumeUp && swings.lastHigh) {
      targetLevel = swings.lastHigh.price;
      targetSource = 'SWING';
    } else if (!assumeUp && swings.lastLow) {
      targetLevel = swings.lastLow.price;
      targetSource = 'SWING';
    }
  }

  if (strategy_id === 'INTRADAY_TREND') {
    const assumeUp = ema20 >= ema50;
    if (!key_levels.resistance) {
      if (assumeUp && swings.lastHigh) {
        targetLevel = swings.lastHigh.price;
        targetSource = 'SWING';
      } else if (!assumeUp && swings.lastLow) {
        targetLevel = swings.lastLow.price;
        targetSource = 'SWING';
      }
    }
  }

  const rewardAbs = Math.abs(targetLevel - price);
  const rewardPct = rewardAbs / price;

  const rr = stopAbs > 0 ? rewardAbs / stopAbs : 0;
  const rr_bucket = rr >= 2.0 ? 'GOOD' : rr >= 1.5 ? 'OK' : 'LOW';
  //------

  // -----------------------------
  // ✅ Execution realism (spread/slippage/fees)
  // -----------------------------
  const exec = params.execution_params ?? {};
  const spread_bps = exec.spread_bps ?? 0;
  const entry_slippage_bps = exec.entry_slippage_bps ?? 0;
  const stop_slippage_bps = exec.stop_slippage_bps ?? 0;
  const fees_bps = exec.fees_bps ?? 0;

  const entryCostsBps = spread_bps / 2 + entry_slippage_bps + fees_bps;
  const stopCostsBps = spread_bps / 2 + stop_slippage_bps + fees_bps;
  const targetCostsBps = spread_bps / 2 + fees_bps;

  // LONG: entry worse ↑, stop worse ↓, target worse ↓
  // SHORT: entry worse ↓, stop worse ↑, target worse ↑
  const dir: 'LONG' | 'SHORT' = direction ?? (targetLevel >= price ? 'LONG' : 'SHORT');

  const entrySign: 1 | -1 = dir === 'LONG' ? +1 : -1;
  const stopSign: 1 | -1 = dir === 'LONG' ? -1 : +1;
  const targetSign: 1 | -1 = dir === 'LONG' ? -1 : +1;

  const entry_price_estimate = applyBps(price, entryCostsBps, entrySign);
  const stop_fill_estimate = applyBps(invalidation, stopCostsBps, stopSign);
  const target_fill_estimate = applyBps(targetLevel, targetCostsBps, targetSign);

  const stop_abs_after_costs = Math.abs(entry_price_estimate - stop_fill_estimate);
  const reward_abs_after_costs = Math.abs(target_fill_estimate - entry_price_estimate);

  const rr_after = stop_abs_after_costs > 0 ? reward_abs_after_costs / stop_abs_after_costs : 0;
  const rr_after_bucket = rr_after >= 2.0 ? 'GOOD' : rr_after >= 1.5 ? 'OK' : 'LOW';

  //------

  const distEma20 = Math.abs(pct(price, ema20));

  const distResPct =
    key_levels.resistance != null
      ? Math.abs(pctResistance(key_levels.resistance, price))
      : undefined;

  const distSupPct =
    key_levels.support != null ? Math.abs(pct(price, key_levels.support)) : undefined;

  const reason_codes: string[] = [];
  const notes: string[] = [];

  const MIN_STOP_PCT = 0.0025;
  const MAX_STOP_PCT = 0.012;
  const MAX_DIST_EMA20 = 0.015;
  const MIN_ROOM_PCT = 0.008;
  const MIN_RR_OK = 1.5;

  let setup_state: IntradayAssessment['verdict']['setup_state'] = 'VALID';

  notes.push(
    `Execution estimates (${direction}): entry=${entry_price_estimate.toFixed(4)}, stopFill=${stop_fill_estimate.toFixed(4)}, targetFill=${target_fill_estimate.toFixed(4)}, rr_after_costs=${rr_after.toFixed(2)}`,
  );
  if (stopPct < MIN_STOP_PCT) {
    setup_state = 'INVALID';
    reason_codes.push('STOP_TOO_TIGHT');
    notes.push(
      `Stop demasiado corto (${(stopPct * 100).toFixed(2)}% < 0.25%): RR puede estar inflado artificialmente.`,
    );
  }

  if (stopPct > MAX_STOP_PCT) {
    setup_state = 'INVALID';
    reason_codes.push('STOP_TOO_WIDE');
    notes.push(`Stop demasiado amplio (${(stopPct * 100).toFixed(2)}% > 1.20%).`);
  }

  if (rr_after < MIN_RR_OK) {
    setup_state = 'INVALID';
    reason_codes.push('RR_TOO_LOW_AFTER_COSTS');
    notes.push(`RR after-costs bajo (${rr_after.toFixed(2)} < 1.50).`);
  }

  if (setup_state !== 'INVALID') {
    if (distEma20 > MAX_DIST_EMA20) {
      setup_state = 'INCOMPLETE';
      reason_codes.push('CHASING_PRICE');
      notes.push(`Precio demasiado alejado de EMA20 (${(distEma20 * 100).toFixed(2)}% > 1.50%).`);
    }

    if (rewardPct < MIN_ROOM_PCT) {
      setup_state = 'INCOMPLETE';
      reason_codes.push('LOW_ROOM_TO_TARGET');
      notes.push(`Poco espacio al target (${(rewardPct * 100).toFixed(2)}% < 0.80%).`);
    }
  }

  const location = 100 * (1 - clamp(distEma20 / (MAX_DIST_EMA20 * 2), 0, 1));
  const room = 100 * clamp(rewardPct / (MIN_ROOM_PCT * 2), 0, 1);
  const risk = 100 * (1 - clamp(stopPct / (MAX_STOP_PCT * 2), 0, 1));

  // total base (sin round)
  let total = 0.4 * location + 0.35 * room + 0.25 * risk;

  // penalizaciones
  if (context) {
    if (context.regime === 'RANGE') {
      total *= 0.8;
      notes.push('Score penalty: regime RANGE');
    }

    if (context.rvol20 != null && context.rvol20 < 1.2) {
      total *= 0.9;
      notes.push('Score penalty: RVOL < 1.2');
    }

    if (context.vwap != null) {
      const distToVwapPct = Math.abs((price - context.vwap) / price);
      if (distToVwapPct > 0.01) {
        total *= 0.9;
        notes.push('Score penalty: far from VWAP (>1%)');
      }
    }
  }

  // clamp + round final
  total = Math.round(Math.max(0, Math.min(100, total)));

  const assessment: IntradayAssessment = {
    version: 'v1.0',
    timeframe: '15m',
    as_of_candle_ts: lastC.ts,
    entry: {
      last_price: price,
      ema20_15m: ema20,
      ema50_15m: ema50,
      dist_to_ema20_pct: (price - ema20) / price,
      dist_to_ema50_pct: (price - ema50) / price,
      dist_to_resistance_pct: distResPct,
      dist_to_support_pct: distSupPct,
    },
    risk: {
      invalidation_level: invalidation,
      stop_distance_abs: stopAbs,
      stop_distance_pct: stopPct,
    },
    reward: {
      target_level: targetLevel,
      target_distance_abs: rewardAbs,
      target_distance_pct: rewardPct,
      target_source: targetSource,
    },
    rr: {
      rr_ratio: rr,
      rr_bucket,
    },
    verdict: {
      setup_state,
      reason_codes,
      notes,
    },
    execution: {
      spread_bps,
      entry_slippage_bps,
      stop_slippage_bps,
      fees_bps,
      entry_price_estimate,
      stop_fill_estimate,
      target_fill_estimate,
    },
    rr_after_costs: {
      rr_ratio: rr_after,
      rr_bucket: rr_after_bucket,
    },
  };

  if (params.capital_usd && params.risk_budget_pct && stopAbs > 0) {
    const maxLoss = (params.capital_usd * params.risk_budget_pct) / 100;
    const qty = Math.floor(maxLoss / stopAbs);

    assessment.sizing_hint = {
      capital_usd: params.capital_usd,
      risk_budget_pct: params.risk_budget_pct,
      max_loss_usd: maxLoss,
      qty_estimate: qty,
      assumptions: [
        'No incluye comisiones, slippage ni gaps.',
        'Qty estimada por riesgo / distancia al invalidation_level.',
      ],
    };
  }

  const score: TradeabilityScore = {
    total,
    components: { location: Math.round(location), room: Math.round(room), risk: Math.round(risk) },
    normalization: {
      min_stop_pct: MIN_STOP_PCT,
      max_stop_pct: MAX_STOP_PCT,
      min_room_pct: MIN_ROOM_PCT,
      max_dist_ema20_pct: MAX_DIST_EMA20,
    },
  };

  return { assessment, score };
}
