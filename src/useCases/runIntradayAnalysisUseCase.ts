// import crypto from 'crypto';
// import { MarketDataProvider } from '../types/market';
// import {
//   IntradayRunRequest,
//   IntradayRunResponse,
//   IntradaySignal,
// } from '../types/intraday/dto.intraday';
// import { buildIntradayAssessment } from '../analysis/builders/buildIntradayAssessment';
// import { evaluateIntradayBreakout15m } from '../analysis/intraday/evaluators/intradayBreakout15m';
// import { evaluateIntradayPullback15m } from '../analysis/intraday/evaluators/intradayPullback15m';
// import { evaluateIntradayTrend15m } from '../analysis/intraday/evaluators/intradayTrend15m';
// import { buildMarketContext15m } from '../analysis/builders/buildMarketContext15m';
// import { addCandles15mToIso, isRth15m } from '../domain/utils/addCandles15mToIso';
// import { last } from '../analysis/indicators';

// function estimateLossRForSignal() {
//   // Por ahora asumimos 1R por trade (si se stoppea)
//   // En backtest se calcula real con fills. En live esto es control “macro”.
//   return -1;
// }

// function addCandlesToIsoTs(isoTs: string, candles: number, minutesPerCandle = 15) {
//   const d = new Date(isoTs);
//   d.setUTCMinutes(d.getUTCMinutes() + candles * minutesPerCandle);
//   return d.toISOString();
// }

// export async function runIntradayAnalysisUseCase(
//   provider: MarketDataProvider,
//   req: IntradayRunRequest,
// ): Promise<IntradayRunResponse> {
//   const run_id = `run_${new Date().toISOString()}_${crypto.randomBytes(2).toString('hex')}`;
//   const resolved_at = new Date().toISOString();

//   const intraday_signals: IntradaySignal[] = [];
//   const per_symbol: IntradayRunResponse['per_symbol'] = [];
//   const errors: IntradayRunResponse['errors'] = [];

//   const timeframe = req.timeframe ?? '15m';
//   const as_of = req.as_of ?? { mode: 'LATEST' };

//   // Trackea cuántos VALID seguidos tuvimos por symbol+strategy
//   const validStreak: Record<string, number> = {};

//   // Trackea el lock por symbol+strategy (hasta qué timestamp no emitir)
//   const signalLockUntil: Record<string, string> = {};

//   for (const symbol of req.symbols) {
//     try {
//       const candles15m = await provider.getCandles({
//         symbol,
//         timeframe,
//         limit: 200,
//       });
//       //todo: agregarlo dentro de buildMarketContext15m cuando pague subscription
//       //   const summary = await provider.getMarketSummary(symbol);

//       const allCandels = candles15m.candles;
//       //inside (RTH - Regular Trading Hours)
//       const cRth = allCandels.filter((c) => isRth15m(c.ts));
//       // we work with last 200 RTH candles
//       const last200Candles = cRth.slice(-200);

//       const ctx = buildMarketContext15m({
//         candles: last200Candles,
//         expectedLimit: 200,
//         strategy: 'GENERIC',
//         timeframeMinutes: 15,
//         isRth: isRth15m,
//         ...({ symbol } as any),
//       });

//       if (last200Candles.length < 200) {
//         per_symbol.push({
//           symbol,
//           processed: false,
//           strategies_evaluated: req.strategies.map((s) => ({
//             strategy_id: s,
//             result: 'ERROR',
//             failed_reasons: req.options?.include_failed_reasons
//               ? [`DATA_HEALTH_NOT_ENOUGH_RTH_CANDLES (${last200Candles.length}/200)`]
//               : undefined,
//           })),
//           data_health: {
//             provider: 'polygon',
//             missing_candles_15m: 200 - last200Candles.length,
//             level: ctx.data_health_check.level,
//             completeness_pct: ctx.data_health_check.completeness_pct,
//             warnings: ctx.data_health_check.warnings,
//           },
//         });
//         continue;
//       }

//       // chequeo volmen minimo en velas 15m
//       if (!ctx.data_health_check.can_trade_price_only) {
//         per_symbol.push({
//           symbol,
//           processed: false,
//           strategies_evaluated: req.strategies.map((s) => ({
//             strategy_id: s,
//             result: 'ERROR',
//             failed_reasons: req.options?.include_failed_reasons
//               ? [`DATA_HEALTH_${ctx.data_health_check.level}`, ...ctx.data_health_check.warnings]
//               : undefined,
//           })),
//           data_health: {
//             provider: 'polygon',
//             level: ctx.data_health_check.level,
//             completeness_pct: ctx.data_health_check.completeness_pct,
//             warnings: ctx.data_health_check.warnings,
//           },
//         });
//         continue;
//       }

//       // Si ACCEPTABLE: log warning pero seguir
//       if (ctx.data_health_check.level === 'ACCEPTABLE') {
//         console.warn(`[${symbol}] ACCEPTABLE data quality:`, ctx.data_health_check.warnings);
//       }

//       const strategies_evaluated: IntradayRunResponse['per_symbol'][number]['strategies_evaluated'] =
//         [];

//       let tradesInThisRun = 0;
//       let lossRInThisRun = 0;
//       let cooldownUntilTs: string | null = null;

//       const rc = req.options?.risk_controls;

//       const MAX_TRADES_PER_DAY = rc?.max_trades_per_day ?? 5;
//       const MAX_LOSS_R_PER_DAY = rc?.max_loss_r_per_day ?? -2;
//       const COOLDOWN_CANDLES_AFTER_STOP = rc?.cooldown_candles_after_stop ?? 2;
//       // ✅ Stability / anti flip-flop
//       const CONFIRM_CANDLES = 2; // necesita 2 VALID seguidos
//       const LOCK_CANDLES = 2; // si ya emitiste una señal, lock por 2 velas

//       console.log(
//         '[RTH] total=',
//         cRth.length,
//         'last200=',
//         last200Candles.length,
//         'asOf=',
//         last(last200Candles)?.ts,
//       );

//       for (const strategy of req.strategies) {
//         // ---- evaluator intraday por estrategia (15m) ----
//         let ev:
//           | ReturnType<typeof evaluateIntradayBreakout15m>
//           | ReturnType<typeof evaluateIntradayPullback15m>
//           | ReturnType<typeof evaluateIntradayTrend15m>
//           | null = null;

//         // mapping: estrategia pública (INTRADAY_*) -> evaluator intraday
//         if (strategy === 'INTRADAY_BREAKOUT') ev = evaluateIntradayBreakout15m(last200Candles, ctx);
//         else if (strategy === 'INTRADAY_PULLBACK')
//           ev = evaluateIntradayPullback15m(last200Candles, ctx);
//         else if (strategy === 'INTRADAY_TREND') ev = evaluateIntradayTrend15m(last200Candles, ctx);

//         if (!ev) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? ['Intraday strategy no reconocida']
//               : undefined,
//           });
//           continue;
//         }

//         if (!ev.ok) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons ? ev.failed_reasons : undefined,
//           });
//           continue;
//         }

//         const { assessment, score } = buildIntradayAssessment({
//           strategy_id: strategy,
//           candles15m: last200Candles,
//           direction: ev.direction,
//           // builder hoy consume el shape swing-like (reference/invalidation/support/resistance)
//           // lo mapeamos desde el evaluator intraday
//           key_levels: {
//             reference_level: null, // ✅ no inventar reference_level desde entry_reference
//             invalidation_level: ev.key_levels.invalidation_level ?? null,
//             support: ev.key_levels?.support ?? null,
//             resistance: ev.key_levels?.resistance ?? null,
//             target_level: ev.key_levels.target_level ?? null,
//             units: 'PRICE',
//           } as any,
//           capital_usd: req.options?.capital_usd,
//           risk_budget_pct: req.options?.risk_budget_pct,

//           context: {
//             vwap: ctx.vwap,
//             rvol20: ctx.rvol20,
//             regime: ctx.regime,
//           },
//           execution_params: {
//             spread_bps: 2,
//             entry_slippage_bps: 3,
//             stop_slippage_bps: 5,
//             fees_bps: 1,
//           },
//         });

//         if (tradesInThisRun >= MAX_TRADES_PER_DAY) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? ['RISK_CONTROL: MAX_TRADES_PER_DAY_REACHED']
//               : undefined,
//           });
//           continue;
//         }

//         if (lossRInThisRun <= MAX_LOSS_R_PER_DAY) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? ['RISK_CONTROL: MAX_DAILY_LOSS_REACHED']
//               : undefined,
//           });
//           continue;
//         }

//         if (cooldownUntilTs && ctx.as_of_ts <= cooldownUntilTs) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? ['RISK_CONTROL: COOLDOWN_ACTIVE']
//               : undefined,
//           });
//           continue;
//         }

//         // Regla seria: emitimos señal solo si VALID
//         if (assessment.verdict.setup_state !== 'VALID') {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? [`Setup ${assessment.verdict.setup_state}`, ...assessment.verdict.reason_codes]
//               : undefined,
//           });
//           continue;
//         }

//         const key = `${symbol}:${strategy}`;

//         // --- 0) Lock anti spam ---
//         const lockUntil = signalLockUntil[key];
//         if (lockUntil && ctx.as_of_ts <= lockUntil) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? ['SIGNAL_LOCK_ACTIVE']
//               : undefined,
//           });
//           continue;
//         }
//         // --- 1) Valid streak ---
//         if (assessment.verdict.setup_state !== 'VALID') {
//           validStreak[key] = 0; // resetea streak si dejó de ser VALID

//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons
//               ? [`Setup ${assessment.verdict.setup_state}`, ...assessment.verdict.reason_codes]
//               : undefined,
//           });
//           continue;
//         }

//         validStreak[key] = (validStreak[key] ?? 0) + 1;

//         // --- 2) Confirmación: requiere 2 VALID seguidos ---
//         if (validStreak[key] < CONFIRM_CANDLES) {
//           strategies_evaluated.push({
//             strategy_id: strategy,
//             result: 'NO_SIGNAL',
//             failed_reasons: req.options?.include_failed_reasons ? ['WAIT_CONFIRMATION'] : undefined,
//           });
//           continue;
//         }

//         const price = assessment.entry.last_price;

//         const sig: IntradaySignal = {
//           intraday_signal_id: `isig_${crypto.randomBytes(4).toString('hex')}`,
//           strategy_id: strategy,
//           strategy_version: 'v1.0',

//           symbol,
//           exchange: 'UNKNOWN',

//           detected_at: resolved_at,
//           timeframe: '15m',
//           status: 'ACTIVE',

//           summary: `Intraday ${strategy} (15m)`,

//           key_levels: {
//             entry_reference: ev.key_levels.entry_reference ?? null,
//             invalidation_level: ev.key_levels.invalidation_level ?? null,
//             // target: preferimos el del assessment (consistente con builder),
//             // fallback al del evaluator si por algún motivo no viene.
//             target_level: assessment.reward.target_level ?? ev.key_levels.target_level ?? null,
//             units: 'PRICE',
//           },

//           assessment,
//           score,
//           context_snapshot: {
//             vwap: ctx.vwap ?? null,
//             dist_to_vwap_pct: ctx.vwap != null && price > 0 ? (price - ctx.vwap) / price : null,
//             rvol20: ctx.rvol20 ?? null,
//             atr_pct: ctx.atr_pct,
//             regime: ctx.regime as 'TREND' | 'RANGE' | 'HIGH_VOL' | 'UNKNOWN',
//           },

//           evidence: req.options?.include_evidence ? ev.evidence : undefined,
//         };

//         intraday_signals.push(sig);

//         tradesInThisRun += 1;
//         lossRInThisRun += estimateLossRForSignal();
//         cooldownUntilTs = addCandlesToIsoTs(ctx.as_of_ts, COOLDOWN_CANDLES_AFTER_STOP);

//         // ✅ lock de señal por N velas para evitar spam / flip-flop
//         signalLockUntil[key] = addCandles15mToIso(ctx.as_of_ts, LOCK_CANDLES);

//         // ✅ resetea streak luego de emitir para no emitir otra en la vela siguiente
//         validStreak[key] = 0;

//         strategies_evaluated.push({
//           strategy_id: strategy,
//           result: 'SIGNAL',
//           intraday_signal_id: sig.intraday_signal_id,
//           failed_reasons: [],
//         });
//       }

//       per_symbol.push({
//         symbol,
//         processed: true,
//         strategies_evaluated,
//         data_health: { provider: 'polygon', missing_candles_15m: 0 },
//       });
//     } catch (e: any) {
//       errors.push({ symbol, type: 'RUN_ERROR', message: e?.message ?? 'unknown error' });
//       per_symbol.push({
//         symbol,
//         processed: false,
//         strategies_evaluated: req.strategies.map((s) => ({
//           strategy_id: s,
//           result: 'ERROR',
//         })),
//         data_health: { provider: 'polygon' },
//       });
//     }
//   }

//   return {
//     run_id,
//     as_of: { mode: as_of.mode ?? 'LATEST', resolved_at },
//     universe: {
//       symbols_requested: req.symbols.length,
//       symbols_processed: per_symbol.filter((p) => p.processed).length,
//     },
//     intraday_signals,
//     per_symbol,
//     errors,
//   };
// }
import crypto from 'crypto';
import { MarketDataProvider } from '../types/market';
import {
  IntradayRunRequest,
  IntradayRunResponse,
  IntradaySignal,
} from '../types/intraday/dto.intraday';
import { buildIntradayAssessment } from '../analysis/builders/buildIntradayAssessment';
import { evaluateIntradayBreakout15m } from '../analysis/intraday/evaluators/intradayBreakout15m';
import { evaluateIntradayPullback15m } from '../analysis/intraday/evaluators/intradayPullback15m';
import { evaluateIntradayTrend15m } from '../analysis/intraday/evaluators/intradayTrend15m';
import { buildMarketContext15m } from '../analysis/builders/buildMarketContext15m';
import { addCandles15mToIso, isRth15m } from '../domain/utils/addCandles15mToIso';
import { last } from '../analysis/indicators';
import { strategyRequiresVolume } from '../domain/utils/dataHealthCheck';

function estimateLossRForSignal() {
  // Por ahora asumimos 1R por trade (si se stoppea)
  // En backtest se calcula real con fills. En live esto es control “macro”.
  return -1;
}

function addCandlesToIsoTs(isoTs: string, candles: number, minutesPerCandle = 15) {
  const d = new Date(isoTs);
  d.setUTCMinutes(d.getUTCMinutes() + candles * minutesPerCandle);
  return d.toISOString();
}

export async function runIntradayAnalysisUseCase(
  provider: MarketDataProvider,
  req: IntradayRunRequest,
): Promise<IntradayRunResponse> {
  const run_id = `run_${new Date().toISOString()}_${crypto.randomBytes(2).toString('hex')}`;
  const resolved_at = new Date().toISOString();

  const intraday_signals: IntradaySignal[] = [];
  const per_symbol: IntradayRunResponse['per_symbol'] = [];
  const errors: IntradayRunResponse['errors'] = [];

  const timeframe = req.timeframe ?? '15m';
  const as_of = req.as_of ?? { mode: 'LATEST' };

  // Trackea cuántos VALID seguidos tuvimos por symbol+strategy
  const validStreak: Record<string, number> = {};

  // Trackea el lock por symbol+strategy (hasta qué timestamp no emitir)
  const signalLockUntil: Record<string, string> = {};

  for (const symbol of req.symbols) {
    try {
      const candles15m = await provider.getCandles({
        symbol,
        timeframe,
        limit: 200,
      });
      //todo: agregarlo dentro de buildMarketContext15m cuando pague subscription
      //   const summary = await provider.getMarketSummary(symbol);

      const allCandels = candles15m.candles;
      //inside (RTH - Regular Trading Hours)
      const cRth = allCandels.filter((c) => isRth15m(c.ts));
      // we work with last 200 RTH candles
      const last200Candles = cRth.slice(-200);

      const ctx = buildMarketContext15m({
        candles: last200Candles,
        expectedLimit: 200,
        strategy: 'GENERIC',
        timeframeMinutes: 15,
        isRth: isRth15m,
        ...({ symbol } as any),
      });

      // ✅ mantenemos tu gating (price-only) tal cual
      if (!ctx.data_health_check.can_trade_price_only) {
        per_symbol.push({
          symbol,
          processed: false,
          strategies_evaluated: req.strategies.map((s) => ({
            strategy_id: s,
            result: 'ERROR',
            failed_reasons: req.options?.include_failed_reasons
              ? [`DATA_HEALTH_${ctx.data_health_check.level}`, ...ctx.data_health_check.warnings]
              : undefined,
          })),
          data_health: {
            provider: 'polygon',
            level: ctx.data_health_check.level,
            completeness_pct: ctx.data_health_check.completeness_pct,
            missing_volume_pct: ctx.data_health_check.missing_volume_pct,
            warnings: ctx.data_health_check.warnings,
          },
        });
        continue;
      }

      // Si ACCEPTABLE: log warning pero seguir
      if (ctx.data_health_check.level === 'ACCEPTABLE') {
        console.warn(`[${symbol}] ACCEPTABLE data quality:`, ctx.data_health_check.warnings);
      }

      const strategies_evaluated: IntradayRunResponse['per_symbol'][number]['strategies_evaluated'] =
        [];

      let tradesInThisRun = 0;
      let lossRInThisRun = 0;
      let cooldownUntilTs: string | null = null;

      const rc = req.options?.risk_controls;

      const MAX_TRADES_PER_DAY = rc?.max_trades_per_day ?? 5;
      const MAX_LOSS_R_PER_DAY = rc?.max_loss_r_per_day ?? -2;
      const COOLDOWN_CANDLES_AFTER_STOP = rc?.cooldown_candles_after_stop ?? 2;
      // ✅ Stability / anti flip-flop
      const CONFIRM_CANDLES = 2; // necesita 2 VALID seguidos
      const LOCK_CANDLES = 2; // si ya emitiste una señal, lock por 2 velas

      console.log(
        '[RTH] total=',
        cRth.length,
        'last200=',
        last200Candles.length,
        'asOf=',
        last(last200Candles)?.ts,
      );

      for (const strategy of req.strategies) {
        /**
         * ✅ NUEVO: gating POR ESTRATEGIA si requiere volumen y el health check dice que NO es usable.
         * No cambia tu estructura ni tu lógica de evaluators.
         */
        if (strategyRequiresVolume(strategy) && !ctx.data_health_check.can_trade_volume_dependent) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'ERROR',
            failed_reasons: req.options?.include_failed_reasons
              ? [
                  'DATA_HEALTH_MISSING_VOLUME',
                  `missing_volume_pct=${ctx.data_health_check.missing_volume_pct.toFixed(1)}%`,
                ]
              : undefined,
          });
          continue;
        }

        // ---- evaluator intraday por estrategia (15m) ----
        let ev:
          | ReturnType<typeof evaluateIntradayBreakout15m>
          | ReturnType<typeof evaluateIntradayPullback15m>
          | ReturnType<typeof evaluateIntradayTrend15m>
          | null = null;

        // mapping: estrategia pública (INTRADAY_*) -> evaluator intraday
        if (strategy === 'INTRADAY_BREAKOUT') ev = evaluateIntradayBreakout15m(last200Candles, ctx);
        else if (strategy === 'INTRADAY_PULLBACK')
          ev = evaluateIntradayPullback15m(last200Candles, ctx);
        else if (strategy === 'INTRADAY_TREND') ev = evaluateIntradayTrend15m(last200Candles, ctx);

        if (!ev) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? ['Intraday strategy no reconocida']
              : undefined,
          });
          continue;
        }

        if (!ev.ok) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons ? ev.failed_reasons : undefined,
          });
          continue;
        }

        const { assessment, score } = buildIntradayAssessment({
          strategy_id: strategy,
          candles15m: last200Candles,
          direction: ev.direction,
          // builder hoy consume el shape swing-like (reference/invalidation/support/resistance)
          // lo mapeamos desde el evaluator intraday
          key_levels: {
            reference_level: null, // ✅ no inventar reference_level desde entry_reference
            invalidation_level: ev.key_levels.invalidation_level ?? null,
            support: ev.key_levels?.support ?? null,
            resistance: ev.key_levels?.resistance ?? null,
            target_level: ev.key_levels.target_level ?? null,
            units: 'PRICE',
          } as any,
          capital_usd: req.options?.capital_usd,
          risk_budget_pct: req.options?.risk_budget_pct,

          context: {
            vwap: ctx.vwap,
            rvol20: ctx.rvol20,
            regime: ctx.regime,
          },
          execution_params: {
            spread_bps: 2,
            entry_slippage_bps: 3,
            stop_slippage_bps: 5,
            fees_bps: 1,
          },
        });

        if (tradesInThisRun >= MAX_TRADES_PER_DAY) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? ['RISK_CONTROL: MAX_TRADES_PER_DAY_REACHED']
              : undefined,
          });
          continue;
        }

        if (lossRInThisRun <= MAX_LOSS_R_PER_DAY) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? ['RISK_CONTROL: MAX_DAILY_LOSS_REACHED']
              : undefined,
          });
          continue;
        }

        if (cooldownUntilTs && ctx.as_of_ts <= cooldownUntilTs) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? ['RISK_CONTROL: COOLDOWN_ACTIVE']
              : undefined,
          });
          continue;
        }

        // Regla seria: emitimos señal solo si VALID
        if (assessment.verdict.setup_state !== 'VALID') {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? [`Setup ${assessment.verdict.setup_state}`, ...assessment.verdict.reason_codes]
              : undefined,
          });
          continue;
        }

        const key = `${symbol}:${strategy}`;

        // --- 0) Lock anti spam ---
        const lockUntil = signalLockUntil[key];
        if (lockUntil && ctx.as_of_ts <= lockUntil) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? ['SIGNAL_LOCK_ACTIVE']
              : undefined,
          });
          continue;
        }

        // --- 1) Valid streak ---
        if (assessment.verdict.setup_state !== 'VALID') {
          validStreak[key] = 0; // resetea streak si dejó de ser VALID

          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons
              ? [`Setup ${assessment.verdict.setup_state}`, ...assessment.verdict.reason_codes]
              : undefined,
          });
          continue;
        }

        validStreak[key] = (validStreak[key] ?? 0) + 1;

        // --- 2) Confirmación: requiere 2 VALID seguidos ---
        if (validStreak[key] < CONFIRM_CANDLES) {
          strategies_evaluated.push({
            strategy_id: strategy,
            result: 'NO_SIGNAL',
            failed_reasons: req.options?.include_failed_reasons ? ['WAIT_CONFIRMATION'] : undefined,
          });
          continue;
        }

        const price = assessment.entry.last_price;

        const sig: IntradaySignal = {
          intraday_signal_id: `isig_${crypto.randomBytes(4).toString('hex')}`,
          strategy_id: strategy,
          strategy_version: 'v1.0',

          symbol,
          exchange: 'UNKNOWN',

          detected_at: resolved_at,
          timeframe: '15m',
          status: 'ACTIVE',

          summary: `Intraday ${strategy} (15m)`,

          key_levels: {
            entry_reference: ev.key_levels.entry_reference ?? null,
            invalidation_level: ev.key_levels.invalidation_level ?? null,
            // target: preferimos el del assessment (consistente con builder),
            // fallback al del evaluator si por algún motivo no viene.
            target_level: assessment.reward.target_level ?? ev.key_levels.target_level ?? null,
            units: 'PRICE',
          },

          assessment,
          score,
          context_snapshot: {
            vwap: ctx.vwap ?? null,
            dist_to_vwap_pct: ctx.vwap != null && price > 0 ? (price - ctx.vwap) / price : null,
            rvol20: ctx.rvol20 ?? null,
            atr_pct: ctx.atr_pct,
            regime: ctx.regime as 'TREND' | 'RANGE' | 'HIGH_VOL' | 'UNKNOWN',
          },

          evidence: req.options?.include_evidence ? ev.evidence : undefined,
        };

        intraday_signals.push(sig);

        tradesInThisRun += 1;
        lossRInThisRun += estimateLossRForSignal();
        cooldownUntilTs = addCandlesToIsoTs(ctx.as_of_ts, COOLDOWN_CANDLES_AFTER_STOP);

        // ✅ lock de señal por N velas para evitar spam / flip-flop
        signalLockUntil[key] = addCandles15mToIso(ctx.as_of_ts, LOCK_CANDLES);

        // ✅ resetea streak luego de emitir para no emitir otra en la vela siguiente
        validStreak[key] = 0;

        strategies_evaluated.push({
          strategy_id: strategy,
          result: 'SIGNAL',
          intraday_signal_id: sig.intraday_signal_id,
          failed_reasons: [],
        });
      }

      per_symbol.push({
        symbol,
        processed: true,
        strategies_evaluated,

        // ✅ mantenemos tu data_health original y agregamos opcionalmente extras
        data_health: {
          provider: 'polygon',
          missing_candles_15m: 0,

          // ✅ NUEVO: no rompe compatibilidad (campos extra)
          level: ctx.data_health_check.level,
          completeness_pct: ctx.data_health_check.completeness_pct,
          missing_volume_pct: ctx.data_health_check.missing_volume_pct,
          warnings: ctx.data_health_check.warnings,
        },
      });
    } catch (e: any) {
      errors.push({ symbol, type: 'RUN_ERROR', message: e?.message ?? 'unknown error' });
      per_symbol.push({
        symbol,
        processed: false,
        strategies_evaluated: req.strategies.map((s) => ({
          strategy_id: s,
          result: 'ERROR',
        })),
        data_health: { provider: 'polygon' },
      });
    }
  }

  return {
    run_id,
    as_of: { mode: as_of.mode ?? 'LATEST', resolved_at },
    universe: {
      symbols_requested: req.symbols.length,
      symbols_processed: per_symbol.filter((p) => p.processed).length,
    },
    intraday_signals,
    per_symbol,
    errors,
  };
}
