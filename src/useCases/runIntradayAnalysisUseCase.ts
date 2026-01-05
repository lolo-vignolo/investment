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
import { addCandles15mToIso, isRth15m } from '../utils/addCandles15mToIso';
import { estimateLossRForSignal, last } from '../analysis/indicators';
import { IndicatorsService } from '../services/indicators.services';
import { ContextServices } from '../services/context.services';
import { getStrategyValidationRules } from '../services/strategyCategory';
import { lastNValidCandlesAreValid } from '../utils/ctxCheck/candlesValidation';

function addCandlesToIsoTs(isoTs: string, candles: number, minutesPerCandle = 15) {
  const d = new Date(isoTs);
  d.setUTCMinutes(d.getUTCMinutes() + candles * minutesPerCandle);
  return d.toISOString();
}

export async function runIntradayAnalysisUseCase(
  provider: MarketDataProvider,
  req: IntradayRunRequest,
): Promise<IntradayRunResponse> {
  /** 📌 to create the request and get candels by symbol */
  const run_id = `run_${new Date().toISOString()}_${crypto.randomBytes(2).toString('hex')}`;
  const resolved_at = new Date().toISOString();
  const timeframe = req.timeframe ?? '15m';
  const as_of = req.as_of ?? { mode: 'LATEST' };

  /** 📌 declare constants */
  const intraday_signals: IntradaySignal[] = [];
  const per_symbol: IntradayRunResponse['per_symbol'] = [];
  const errors: IntradayRunResponse['errors'] = [];
  // Trackea cuántos VALID seguidos tuvimos por symbol+strategy
  const validStreak: Record<string, number> = {};
  // Trackea el lock por symbol+strategy (hasta qué timestamp no emitir)
  const signalLockUntil: Record<string, string> = {};

  /** 📌   Services */
  const indicatorService = new IndicatorsService();
  const contextService = new ContextServices();

  /** 📌 main loop por símbolo */
  for (const symbol of req.symbols) {
    try {
      const candles15m = await provider.getCandles({
        symbol,
        timeframe,
        limit: 400,
      });
      //todo: agregarlo dentro de buildMarketContext15m cuando pague subscription
      //   const summary = await provider.getMarketSummary(symbol);
      const allCandels = candles15m.candles;

      console.log('total_candels', allCandels.length);
      console.log('lastCandle', allCandels[allCandels.length - 1]);

      //todo: rth check
      //inside (RTH - Regular Trading Hours)
      const cRth = allCandels.filter((c) => isRth15m(c.ts));

      //   const cRth = allCandels; //--- IGNORE ---

      console.log('cRth', cRth.length);
      console.log('lasrtRth', cRth[cRth.length - 1].ts);

      // we work with last 200 RTH candles
      const last200Candles = cRth.slice(-200);
      const lastC = last(last200Candles);

      // Indicators
      const ATR14 = indicatorService.getATR14(last200Candles);
      const EMA20 = indicatorService.getEMA20(last200Candles.map((c) => c.close));
      const EMA50 = indicatorService.getEMA50(last200Candles.map((c) => c.close));
      const ATR_PCT = indicatorService.getATRPct(lastC ? lastC.close : 0, ATR14);
      const RVOL20 = indicatorService.getRvol20(last200Candles);
      const VWAP_SERIES = indicatorService.getVwapSeries(last200Candles);
      const VWAP = last(VWAP_SERIES);
      const ATR_EMA = indicatorService.getATR_EMA14(last200Candles);
      const RSI14 = indicatorService.getRSI14(last200Candles.map((c) => c.close));

      //   console.log('ATR14:', ATR14);
      //   console.log('EMA20:', EMA20);
      //   console.log('EMA50:', EMA50);
      //   console.log('ATR_PCT:', ATR_PCT);
      //   console.log('RVOL20:', RVOL20);
      //   console.log('VWAP_SERIES:', VWAP_SERIES);
      //   console.log('VWAP (last):', VWAP);
      //   console.log('ATR_EMA14:', ATR_EMA);
      //   console.log('RSI14:', RSI14);
      //   const vols = last200Candles.map((c) => c.volume ?? 0);
      //   console.log('vLast:', vols[vols.length - 1]);
      //   console.log('last20:', vols.slice(-20));
      //   console.log('sma20:', vols.slice(-20).reduce((a, b) => a + b, 0) / 20);
      //   console.log(
      //     'rvol_calc:',
      //     vols[vols.length - 1] / (vols.slice(-20).reduce((a, b) => a + b, 0) / 20),
      //   )

      /** 🌎 get context
       * return {
       *    data_health_check
       *    expected_limit, candles_received, missing_candles, missing_volume_candles
       * }
       */
      const ctx = contextService.getSymbolContext15m({
        candles: last200Candles,
        expectedLimit: 200,
        timeframeMinutes: 15,
        isRth: isRth15m,
        ...({ symbol } as any),
      });

      // Si ACCEPTABLE: log warning pero seguir
      if (ctx.data_health_check.level === 'ACCEPTABLE') {
        console.warn(`[${symbol}] ACCEPTABLE data quality:`, ctx.data_health_check.warnings);
      }

      const strategies_evaluated: IntradayRunResponse['per_symbol'][number]['strategies_evaluated'] =
        [];

      // ⛔️ Risk controls
      let tradesInThisRun = 0;
      let lossRInThisRun = 0;
      let cooldownUntilTs: string | null = null;

      const riskControl = req.options?.risk_controls;

      const MAX_TRADES_PER_DAY = riskControl?.max_trades_per_day ?? 5;
      const MAX_LOSS_R_PER_DAY = riskControl?.max_loss_r_per_day ?? -2;
      const COOLDOWN_CANDLES_AFTER_STOP = riskControl?.cooldown_candles_after_stop ?? 2;

      // ✅ Stability / anti flip-flop
      const CONFIRM_CANDLES = 2; // necesita 2 VALID seguidos
      const LOCK_CANDLES = 2; // si ya emitiste una señal, lock por 2 velas

      for (const strategy of req.strategies) {
        // ⚠️ check strategy needs
        const strategyValidation = getStrategyValidationRules(strategy);

        if (strategyValidation.requiresVolume) {
          if (!ctx.data_health_check.can_trade_volume_dependent) {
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
        }

        if (strategyValidation.requiresPrice) {
          if (!ctx.data_health_check.can_trade_price_only) {
            strategies_evaluated.push({
              strategy_id: strategy,
              result: 'ERROR',
              failed_reasons: req.options?.include_failed_reasons
                ? [
                    'DATA_HEALTH_MISSING_PRICE',
                    `missing_price=${ctx.data_health_check.can_trade_price_only}%`,
                  ]
                : undefined,
            });
            continue;
          }
        }

        if (strategyValidation.minCandles) {
          if (last200Candles.length < strategyValidation.minCandles) {
            strategies_evaluated.push({
              strategy_id: strategy,
              result: 'ERROR',
              failed_reasons: req.options?.include_failed_reasons
                ? [
                    'DATA_HEALTH_INSUFFICIENT_CANDLES',
                    `candles_received=${last200Candles.length}, min_required=${strategyValidation.minCandles}`,
                  ]
                : undefined,
            });
            continue;
          }
        }

        // ---- evaluator intraday por estrategia (15m) ----
        let ev:
          | ReturnType<typeof evaluateIntradayBreakout15m>
          | ReturnType<typeof evaluateIntradayPullback15m>
          | ReturnType<typeof evaluateIntradayTrend15m>
          | null = null;

        switch (strategy) {
          case 'INTRADAY_BREAKOUT':
            ev = evaluateIntradayBreakout15m(
              last200Candles,
              {
                rvol20: RVOL20,
                atr14: ATR14,
                vwap: VWAP ?? null,
              },
              ctx,
            );
            break;
          case 'INTRADAY_PULLBACK':
            ev = evaluateIntradayPullback15m(
              last200Candles,
              {
                rvol20: RVOL20,
                atr14: ATR14,
                vwap: VWAP ?? null,
                ema20: EMA20 ?? null,
                ema50: EMA50 ?? null,
                atrEma: ATR_EMA ?? null,
                rsi14: RSI14 ?? null,
              },
              ctx,
            );

            break;
          case 'INTRADAY_TREND':
            ev = evaluateIntradayTrend15m(
              last200Candles,
              {
                rvol20: RVOL20,
                atr14: ATR14,
                vwap: VWAP ?? null,
                ema20: EMA20 ?? null,
                ema50: EMA50 ?? null,
                atrEma: ATR_EMA ?? null,
              },
              ctx,
            );
            break;
          default:
            ev = null;
        }

        // mapping: estrategia pública (INTRADAY_*) -> evaluator intraday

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

          indicators: {
            vwap: VWAP ?? null,
            rvol20: RVOL20,
            atr14: ATR14,
            ema20: EMA20,
            ema50: EMA50,
            atrEma: ATR_EMA,
            rsi: RSI14,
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

        //todo: servirá cuando agreguemos estados de setup más allá de VALID/INVALID
        // --- 1) Valid streak ---
        // if (assessment.verdict.setup_state !== 'VALID') {
        //   validStreak[key] = 0; // resetea streak si dejó de ser VALID

        //   strategies_evaluated.push({
        //     strategy_id: strategy,
        //     result: 'NO_SIGNAL',
        //     failed_reasons: req.options?.include_failed_reasons
        //       ? [`Setup ${assessment.verdict.setup_state}`, ...assessment.verdict.reason_codes]
        //       : undefined,
        //   });
        //   continue;
        // }

        // validStreak[key] = (validStreak[key] ?? 0) + 1;

        // // --- 2) Confirmación: requiere 2 VALID seguidos ---
        // if (validStreak[key] < CONFIRM_CANDLES) {
        //   strategies_evaluated.push({
        //     strategy_id: strategy,
        //     result: 'NO_SIGNAL',
        //     failed_reasons: req.options?.include_failed_reasons ? ['WAIT_CONFIRMATION'] : undefined,
        //   });
        //   continue;
        // }

        const confirmed = lastNValidCandlesAreValid({
          last200Candles,
          ctx,
          strategy,
          indicatorService,
          contextService,
        });

        if (!confirmed) {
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
            entry_reference: assessment.entry.last_price ?? null,
            invalidation_level: assessment.risk.invalidation_level ?? null,
            // target: preferimos el del assessment (consistente con builder),
            // fallback al del evaluator si por algún motivo no viene.
            target_level: assessment.reward.target_level ?? null,
            units: 'PRICE',
          },

          assessment,
          score,
          context_snapshot: {
            vwap: VWAP ?? null,
            dist_to_vwap_pct: VWAP != null && price > 0 ? (price - VWAP) / price : null,
            rvol20: RVOL20,
            atr_pct: ATR_PCT ?? 0,
            regime: ctx.regime as 'TREND' | 'RANGE' | 'HIGH_VOL' | 'UNKNOWN',
          },
          evidence: req.options?.include_evidence ? ev.evidence : undefined,
        };

        intraday_signals.push(sig);

        tradesInThisRun += 1;
        lossRInThisRun += estimateLossRForSignal({
          entryPrice: assessment.entry.last_price,
          stopPrice: assessment.risk.invalidation_level,
          atrPct: ATR_PCT ?? 0,
          scoreTotal: score.total,
          rrAfterCosts: assessment.rr_after_costs?.rr_ratio,
        });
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
