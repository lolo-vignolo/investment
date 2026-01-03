import { DataHealthCheck } from '../types/dataHealthCheck.types';
import { Candle } from '../types/market';

export function strategyRequiresVolume(strategyId: string): boolean {
  const volumeStrategies = new Set([
    'VWAP_BREAKOUT',
    'RVOL_SPIKE',
    'VOLUME_CONFIRM',
    'VOLUME_BREAKOUT',
    'INTRADAY_BREAKOUT_VOLUME',
    'INTRADAY_BREAKOUT',
  ]);

  return volumeStrategies.has(strategyId);
}

export function getMinRequiredCandles(strategy: string): number {
  const requirements: Record<string, number> = {
    INTRADAY_BREAKOUT: 50,
    INTRADAY_PULLBACK: 75,
    INTRADAY_TREND: 100,
    GENERIC: 100,
  };

  return requirements[strategy] ?? 50;
}

export function detectTimeGaps(params: {
  candles: Candle[];
  expectedMinutes: number;
  isRth: (ts: string | number | Date) => boolean;
  maxAllowedMultiple?: number; // default 2.5
}): number {
  const { candles, expectedMinutes, isRth, maxAllowedMultiple = 2.5 } = params;

  if (candles.length < 2) return 0;

  let gaps = 0;

  for (let i = 1; i < candles.length; i++) {
    const prevTs = candles[i - 1].ts;
    const currTs = candles[i].ts;

    // ✅ Ignora si alguno no es RTH (evita gap del cierre/apertura)
    if (!isRth(prevTs) || !isRth(currTs)) continue;

    const prev = new Date(prevTs).getTime();
    const curr = new Date(currTs).getTime();
    const diffMin = (curr - prev) / (1000 * 60);

    if (diffMin > expectedMinutes * maxAllowedMultiple) gaps++;
  }

  return gaps;
}

export function assessDataHealth(params: {
  candles: Candle[];
  expectedLimit: number;
  minRequired: number;
  timeframeMinutes: number; // 15
  isRth: (ts: string | number | Date) => boolean;
  volumeMissingHardFailPct?: number; // default 0.25 (25%)
  volumeMissingWarnPct?: number; // default 0.10 (10%)
}): DataHealthCheck {
  const {
    candles,
    expectedLimit,
    minRequired,
    timeframeMinutes,
    isRth,
    volumeMissingHardFailPct = 0.25,
    volumeMissingWarnPct = 0.1,
  } = params;

  const received = candles.length;
  const missing = Math.max(0, expectedLimit - received);
  const completeness = expectedLimit > 0 ? received / expectedLimit : 0;
  const warnings: string[] = [];

  // ✅ 0) Validación de orden cronológico
  const isChronological = candles.every((c, i) => {
    if (i === 0) return true;
    return new Date(c.ts).getTime() >= new Date(candles[i - 1].ts).getTime();
  });

  if (!isChronological) {
    return {
      level: 'CRITICAL',
      candles_received: received,
      candles_expected: expectedLimit,
      missing_candles: missing,
      completeness_pct: completeness * 100,
      missing_volume_candles: 0,
      zero_volume_candles: 0,
      missing_volume_pct: 0,
      zero_volume_pct: 0,
      recent_time_gaps: 0,
      warnings: ['CRITICAL: Candles not in chronological order - data corruption detected'],
      can_trade: false,
      can_trade_price_only: false,
      can_trade_volume_dependent: false,
    };
  }

  // ✅ 1) Crítico: mínimo absoluto
  if (received < minRequired) {
    return {
      level: 'CRITICAL',
      candles_received: received,
      candles_expected: expectedLimit,
      missing_candles: missing,
      completeness_pct: completeness * 100,
      missing_volume_candles: 0,
      zero_volume_candles: 0,
      missing_volume_pct: 0,
      zero_volume_pct: 0,
      recent_time_gaps: 0,
      warnings: [`Need at least ${minRequired} candles, got ${received}`],
      can_trade: false,
      can_trade_price_only: false,
      can_trade_volume_dependent: false,
    };
  }
  // ✅ 2) Volumen stats
  const missingVolume = candles.reduce((acc, c) => acc + (c.volume == null ? 1 : 0), 0);
  const zeroVolume = candles.reduce((acc, c) => acc + (c.volume === 0 ? 1 : 0), 0);

  const missingVolumePct = received > 0 ? missingVolume / received : 1;
  const zeroVolumePct = received > 0 ? zeroVolume / received : 0;

  // Zero volume cuenta como "medio missing" (distorsiona cálculos)
  const effectiveMissingVolumePct = missingVolumePct + zeroVolumePct * 0.5;

  // ✅ 3) Time gaps (últimas 20 velas)
  const recentCandles = candles.slice(-20);
  const recentGaps = detectTimeGaps({
    candles: recentCandles,
    expectedMinutes: timeframeMinutes,
    isRth,
  });

  if (recentGaps > 0) warnings.push(`${recentGaps} recent time gaps detected`);

  // ✅ 4) Determinar nivel base (price-only)

  let level: DataHealthCheck['level'] = 'GOOD';

  // Base por completeness + gaps
  if (completeness >= 0.95 && recentGaps === 0) level = 'EXCELLENT';
  else if (completeness >= 0.85) level = 'GOOD';
  else if (completeness >= 0.7) level = 'ACCEPTABLE';
  else if (completeness >= 0.5) level = 'POOR';
  else level = 'CRITICAL';

  // ✅ 5) Penalización por gaps recientes (crítico para timing)
  if (recentGaps >= 4) {
    level = 'CRITICAL'; // ❌ timing muy unreliable
    warnings.push(`${recentGaps} recent gaps → entry/exit timing unreliable`);
  } else if (recentGaps >= 3) {
    if (level === 'EXCELLENT' || level === 'GOOD') level = 'ACCEPTABLE';
    warnings.push(`${recentGaps} recent time gaps detected`);
  } else if (recentGaps >= 2) {
    if (level === 'EXCELLENT') level = 'GOOD';
    warnings.push(`${recentGaps} recent time gaps detected`);
  } else if (recentGaps === 1) {
    warnings.push('1 recent time gap detected');
  }

  // ✅ 6) Flags de trading
  let canTradePriceOnly = level !== 'POOR' && level !== 'CRITICAL';
  let canTradeVolumeDependent = canTradePriceOnly; // empieza igual

  // ✅ 7) Volumen warnings
  if (effectiveMissingVolumePct > volumeMissingWarnPct) {
    const pct = (effectiveMissingVolumePct * 100).toFixed(1);
    warnings.push(`${missingVolume} missing + ${zeroVolume} zero volume (effective ${pct}%)`);
  }

  // ✅ 8) Volumen hard fail
  if (effectiveMissingVolumePct > volumeMissingHardFailPct) {
    canTradeVolumeDependent = false;
    const pct = (effectiveMissingVolumePct * 100).toFixed(1);
    warnings.push(`Volume data unreliable (${pct}% missing/zero) → volume strategies disabled`);

    // Degrade nivel si era muy bueno
    if (level === 'EXCELLENT') level = 'GOOD';
    else if (level === 'GOOD') level = 'ACCEPTABLE';
  }

  // ✅ 9) Final check
  if (level === 'POOR' || level === 'CRITICAL') {
    canTradePriceOnly = false;
    canTradeVolumeDependent = false;
    warnings.push('Data quality insufficient for reliable signals');
  } else if (level === 'ACCEPTABLE') {
    warnings.push('Data quality below optimal, trade with caution');
  }
  // can_trade “genérico”
  // genérico = price-only (más permisivo)

  return {
    level,
    candles_received: received,
    candles_expected: expectedLimit,
    missing_candles: missing,
    completeness_pct: completeness * 100,

    missing_volume_candles: missingVolume,
    zero_volume_candles: zeroVolume,
    missing_volume_pct: missingVolumePct * 100,
    zero_volume_pct: zeroVolumePct * 100,

    recent_time_gaps: recentGaps,
    warnings,

    can_trade: canTradePriceOnly, // genérico = price-only (más permisivo)
    can_trade_price_only: canTradePriceOnly,
    can_trade_volume_dependent: canTradeVolumeDependent,
  };
}
