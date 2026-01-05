import { lastSwingsFractalConfirmed } from '../../utils/lastSwingsFractalConfirmed';
import {
  IntradayAssessment,
  TradeabilityScore,
  IntradayStrategyId,
} from '../../types/intraday/dto.intraday';
import { Regime } from '../../types/intraday/intradayContext';
import { Candle } from '../../types/market';
import { clamp, last, pct, pctResistance, atrWilder, ema } from '../indicators';
import { toNyLocalIso } from '../../utils/addCandles15mToIso';

type BuildParams = {
  strategy_id: IntradayStrategyId;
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
  indicators: {
    vwap: number | null;
    rvol20: number | null;
    regime: Regime;
    rsi: number | null;
    ema20: number | null;
    ema50: number | null;
    atr14: number | null;
    atrEma: number | null;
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
  const { strategy_id, candles15m, key_levels, indicators, direction } = params;
  const { vwap, rvol20, ema20, ema50, atr14 } = indicators || {};

  // 📌 price
  const lastC = last(candles15m)!;
  console.log('last candel', lastC);

  const price = lastC.close;
  const invalidation = key_levels.invalidation_level ?? null;

  const missingIndicators: string[] = [];
  if (ema20 == null) missingIndicators.push('ema20');
  if (ema50 == null) missingIndicators.push('ema50');

  // ATR14 es crítico solo para BREAKOUT
  if (strategy_id === 'INTRADAY_BREAKOUT' && atr14 == null) {
    missingIndicators.push('atr14 (required for BREAKOUT)');
  }

  if (missingIndicators.length > 0) {
    return createIncompleteAssessment(
      lastC,
      ['MISSING_CRITICAL_INDICATORS'],
      [
        `Indicadores críticos faltantes: ${missingIndicators.join(', ')}`,
        'No se puede evaluar tradeabilidad sin estos indicadores.',
      ],
    );
  }

  // ✅ A partir de aquí, ema20 y ema50 son definitivamente number
  // TypeScript necesita un assertion porque no puede inferir del if anterior
  const ema20Value = ema20 as number;
  const ema50Value = ema50 as number;

  /**
   * ⛔️ No hay invalidation_level confiable
   * => no podemos armar assessment serio
   * devolvemos assessment "incompleto"
   * y score 0
   */
  if (invalidation === null) {
    return createIncompleteAssessment(
      lastC,
      ['MISSING_INVALIDATION'],
      ['No hay invalidation_level confiable para evaluar tradeabilidad intradía.'],
    );
  }

  /**
   * ✅ Construcción normal del assessment
   * @description Cálculo de stop, target, RR, sizing, score, etc.
   * stopAbs = distancia absoluta al invalidation_level. Ex: price=100, invalidation=98 => stopAbs=2
   * swings = últimos swings fractales 15m confirmados (2-2) Ex: { lastLow: { ts, price }, lastHigh: { ts, price } }
   */
  const stopAbs = Math.abs(price - invalidation);
  const stopPct = stopAbs / price;
  const swings = lastSwingsFractalConfirmed(candles15m, 2, 2);

  /* ✅ Target level y source
   * - default: target_level = resistance || reference_level || price
   * - INTRADAY_BREAKOUT: target = reference_level ± ATR14
   * - INTRADAY_PULLBACK: target = último swing a favor de la tendencia (si existe)
   * - INTRADAY_TREND: target = último swing a favor de la tendencia (si existe, y si no hay resistance)
   */
  let targetLevel =
    key_levels.target_level ?? key_levels.resistance ?? key_levels.reference_level ?? price;
  let targetSource: IntradayAssessment['reward']['target_source'] =
    key_levels.target_level != null
      ? 'TARGET_LEVEL'
      : key_levels.resistance
        ? 'RESISTANCE'
        : 'UNKNOWN';

  if (strategy_id === 'INTRADAY_BREAKOUT' && atr14 != null) {
    if (key_levels.reference_level != null) {
      const dirUp = price >= key_levels.reference_level;
      targetLevel = dirUp ? key_levels.reference_level + atr14 : key_levels.reference_level - atr14;
      targetSource = 'RANGE_EXT';
    }
  }

  if (strategy_id === 'INTRADAY_PULLBACK') {
    const assumeUp = ema20Value >= ema50Value;
    if (assumeUp && swings.lastHigh) {
      targetLevel = swings.lastHigh.price;
      targetSource = 'SWING';
    } else if (!assumeUp && swings.lastLow) {
      targetLevel = swings.lastLow.price;
      targetSource = 'SWING';
    }
  }

  if (strategy_id === 'INTRADAY_TREND') {
    const assumeUp = ema20Value >= ema50Value;

    if (!key_levels.resistance) {
      if (assumeUp && swings.lastHigh) {
        // Para LONG: usa lastHigh solo si está más arriba que el target actual
        if (swings.lastHigh.price > targetLevel) {
          targetLevel = swings.lastHigh.price;
          targetSource = 'SWING';
        }
      } else if (!assumeUp && swings.lastLow) {
        // Para SHORT: usa lastLow solo si está más abajo que el target actual
        if (swings.lastLow.price < targetLevel) {
          targetLevel = swings.lastLow.price;
          targetSource = 'SWING';
        }
      }
    }
  }
  //review: estos son los modelos v0
  //   if (strategy_id === 'INTRADAY_PULLBACK') {
  //     const assumeUp = ema20Value >= ema50Value;
  //     if (assumeUp && swings.lastHigh) {
  //       targetLevel = swings.lastHigh.price;
  //       targetSource = 'SWING';
  //     } else if (assumeUp && swings.lastLow) {
  //       targetLevel = swings.lastLow.price;
  //       targetSource = 'SWING';
  //     }
  //   }

  //   if (strategy_id === 'INTRADAY_TREND') {
  //     const assumeUp = ema20Value >= ema50Value;
  //     if (key_levels.resistance) {
  //       if (assumeUp && swings.lastHigh) {
  //         targetLevel = swings.lastHigh.price;
  //         targetSource = 'SWING';
  //       } else if (assumeUp && swings.lastLow) {
  //         targetLevel = swings.lastLow.price;
  //         targetSource = 'SWING';
  //       }
  //     }
  //   }

  /**
   * ✅ Reward, RR y bucket
   * rewardAbs = distancia absoluta al targetLevel
   * rewardPct = distancia % al targetLevel
   * rr = rewardAbs / stopAbs
   * rr_bucket = GOOD (>=2.0) | OK (>=1.5) | LOW (<1.5)
   */
  const rewardAbs = Math.abs(targetLevel - price);

  console.log('bugg', { rewardAbs, price, targetLevel });

  const rewardPct = rewardAbs / price;

  const rr = stopAbs > 0 ? rewardAbs / stopAbs : 0;
  const rr_bucket = rr >= 2.0 ? 'GOOD' : rr >= 1.5 ? 'OK' : 'LOW';

  /**
   * ✅ Cálculo de costos estimados de ejecución y RR after-costs
   * - entryCostsBps = spread + entry_slippage + fees
   * - stopCostsBps = stop_slippage + fees
   * - targetCostsBps = fees
   *
   * - entry_price_estimate = price ajustado por costos (peor precio posible)
   * - stop_fill_estimate = invalidation ajustado por costos (peor precio posible)
   * - target_fill_estimate = targetLevel ajustado por costos (peor precio posible)
   *
   * - rr_after = reward_abs_after_costs / stop_abs_after_costs
   * - rr_after_bucket = GOOD (>=2.0) | OK (>=1.5) | LOW (<1.5)
   *
   * LONG: entry worse ↑, stop worse ↓, target worse ↓
   * SHORT: entry worse ↓, stop worse ↑, target worse ↑
   */
  const exec = params.execution_params ?? {};
  const spread_bps = exec.spread_bps ?? 0;
  const entry_slippage_bps = exec.entry_slippage_bps ?? 0;
  const stop_slippage_bps = exec.stop_slippage_bps ?? 0;
  const fees_bps = exec.fees_bps ?? 0;

  const entryCostsBps = spread_bps + entry_slippage_bps + fees_bps;
  const stopCostsBps = stop_slippage_bps + fees_bps;
  const targetCostsBps = fees_bps;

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

  /**
   * ✅ Cálculo de distancias relevantes
   * - distEma20: distancia % a ema20
   * - distResPct: distancia % a resistance
   * - distSupPct: distancia % a support
   */
  const distEma20 = Math.abs(pct(price, ema20Value));
  const distResPct =
    key_levels.resistance != null
      ? Math.abs(pctResistance(key_levels.resistance, price))
      : undefined;

  const distSupPct =
    key_levels.support != null ? Math.abs(pct(price, key_levels.support)) : undefined;

  /**
   * ✅ Evaluación final del setup: setup_state, reason_codes, notes
   * - STOP_TOO_TIGHT: stopPct < 0.25%
   * - STOP_TOO_WIDE: stopPct > 1.20%
   * - RR_TOO_LOW_AFTER_COSTS: rr_after < 1.50
   * - CHASING_PRICE: distEma20 > 1.50%
   * - LOW_ROOM_TO_TARGET: rewardPct < 0.80%
   * - setup_state: INVALID | INCOMPLETE | VALID
   * - notes: explicación de cada reason_code + execution estimates
   */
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
  // 📌 análisis de reason codes y setup_state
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

  // 📌  checks adicionales solo si no es INVALID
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
  /**
   * ✅ Cálculo del Tradeability Score (0-100)
   * - location: proximidad a EMA20 al momento de la entrada (más cerca = mejor) [40%]
   * - room: espacio al target (más espacio = mejor) [35%]
   * - risk: tamaño del stop (más pequeño = mejor) [25%]
   *
   * - penalizaciones:
   *   - regime RANGE: *0.8
   *   - rvol20 < 1.2: *0.9
   *   - lejos de VWAP (>1%): *0.9
   */

  const location = 100 * (1 - clamp(distEma20 / (MAX_DIST_EMA20 * 2), 0, 1));
  const room = 100 * clamp(rewardPct / (MIN_ROOM_PCT * 2), 0, 1);
  const risk = 100 * (1 - clamp(stopPct / (MAX_STOP_PCT * 2), 0, 1));

  /* ✅ total score
   * 40% location + 35% room + 25% risk = 100%
   *
   * penalizaciones:
   * - regime RANGE: *0.8
   * - rvol20 < 1.2: *0.9
   * - lejos de VWAP (>1%): *0.9
   */
  let totalScore = 0.4 * location + 0.35 * room + 0.25 * risk;

  // penalizaciones

  if (indicators?.regime === 'RANGE') {
    if (strategy_id === 'INTRADAY_TREND') {
      totalScore *= 0.5; // Penalty muy fuerte
      notes.push('Score penalty: TREND in RANGE regime (-50%)');
    } else if (strategy_id === 'INTRADAY_BREAKOUT') {
      totalScore *= 0.9; // Penalty leve (breakouts pueden funcionar)
      notes.push('Score penalty: RANGE regime (-10%)');
    } else {
      totalScore *= 0.8;
      notes.push('Score penalty: RANGE regime (-20%)');
    }
  }

  if (rvol20 != null) {
    if (strategy_id === 'INTRADAY_BREAKOUT' && rvol20 < 1.5) {
      totalScore *= 0.7; // Breakout sin volumen es muy peligroso
      notes.push('Score penalty: Low RVOL for breakout (-30%)');
    } else if (rvol20 < 1.2) {
      totalScore *= 0.9;
      notes.push('Score penalty: Low RVOL (-10%)');
    }
    if (vwap != null) {
      const distToVwapPct = Math.abs((price - vwap) / price);
      if (distToVwapPct > 0.01) {
        totalScore *= 0.9;
        notes.push('Score penalty: far from VWAP (>1%)');
      }
    }
  }

  // clamp + round final
  totalScore = Math.round(Math.max(0, Math.min(100, totalScore)));

  const assessment: IntradayAssessment = {
    version: 'v1.0',
    timeframe: '15m',
    as_of_candle_ts: lastC.ts,
    as_of_candle_ts_ny: toNyLocalIso(lastC.ts),
    direction: dir,
    action: {
      price_to_buy: entry_price_estimate,
      stop_loss_price: stop_fill_estimate,
      take_profit_price: target_fill_estimate,
    },
    entry: {
      last_price: price,
      ema20_15m: ema20Value,
      ema50_15m: ema50Value,
      dist_to_ema20_pct: (price - ema20Value) / price,
      dist_to_ema50_pct: (price - ema50Value) / price,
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

  if (params.capital_usd && params.risk_budget_pct && stop_abs_after_costs > 0) {
    const maxLoss = (params.capital_usd * params.risk_budget_pct) / 100;
    const qty = Math.floor(maxLoss / stop_abs_after_costs); // ✅ usa stop después de costos

    assessment.sizing_hint = {
      capital_usd: params.capital_usd,
      risk_budget_pct: params.risk_budget_pct,
      max_loss_usd: maxLoss,
      qty_estimate: qty,
      assumptions: [
        'Qty calculada usando stop distance después de execution costs.',
        'No incluye gaps ni deslizamientos extremos.',
      ],
    };
  }

  const score: TradeabilityScore = {
    total: totalScore,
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

function createIncompleteAssessment(
  lastC: Candle,
  reason_codes: string[],
  notes: string[],
): { assessment: IntradayAssessment; score: TradeabilityScore } {
  const assessment: IntradayAssessment = {
    version: 'v1.0',
    timeframe: '15m',
    as_of_candle_ts: lastC.ts,
    as_of_candle_ts_ny: toNyLocalIso(lastC.ts),
    direction: 'LONG',
    action: {
      price_to_buy: lastC.close,
      take_profit_price: lastC.close,
      stop_loss_price: lastC.close,
    },
    entry: { last_price: lastC.close },
    risk: { invalidation_level: lastC.close, stop_distance_abs: 0, stop_distance_pct: 0 },
    reward: {
      target_level: lastC.close,
      target_distance_abs: 0,
      target_distance_pct: 0,
      target_source: 'UNKNOWN',
    },
    rr: { rr_ratio: 0, rr_bucket: 'LOW' },
    verdict: {
      setup_state: 'INCOMPLETE',
      reason_codes,
      notes,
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
