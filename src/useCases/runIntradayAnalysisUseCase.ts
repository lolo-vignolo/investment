import crypto from 'crypto';
import { MarketDataProvider } from '../types/market';
import { IntradayRunRequest, IntradayRunResponse, IntradaySignal } from '../types/dto.intraday';
import { buildIntradayAssessment } from '../analysis/builders/buildIntradayAssessment';
import { evaluateIntradayBreakout15m } from '../analysis/intraday/evaluators/intradayBreakout15m';
import { evaluateIntradayPullback15m } from '../analysis/intraday/evaluators/intradayPullback15m';
import { evaluateIntradayTrend15m } from '../analysis/intraday/evaluators/intradayTrend15m';
import { buildMarketContext15m } from '../analysis/builders/buildMarketContext15m';
import { addCandles15mToIso } from '../domain/utils/addCandles15mToIso';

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

  for (const symbol of req.symbols) {
    try {
      const candles15m = await provider.getCandles({ symbol, timeframe, limit: 200 });
      const ctx = buildMarketContext15m({
        candles: candles15m.candles,
        expectedLimit: 200,
      });
      // chequeo volmen minimo en velas 15m
      if (ctx.data_health.missing_volume_candles > 0) {
        per_symbol.push({
          symbol,
          processed: false,
          strategies_evaluated: req.strategies.map((s) => ({
            strategy_id: s,
            result: 'ERROR',
            failed_reasons: req.options?.include_failed_reasons
              ? ['DATA_HEALTH_MISSING_VOLUME']
              : undefined,
          })),
          data_health: {
            provider: 'polygon',
            missing_candles_15m: ctx.data_health.missing_candles,
          },
        });
        continue;
      }

      const strategies_evaluated: IntradayRunResponse['per_symbol'][number]['strategies_evaluated'] =
        [];

      let tradesToday = 0;
      let lossRToday = 0;
      let cooldownUntilTs: string | null = null;

      const MAX_TRADES_PER_DAY = 5;
      const MAX_LOSS_R_PER_DAY = -2;
      const COOLDOWN_CANDLES_AFTER_STOP = 2;

      // ✅ Stability / anti flip-flop
      const CONFIRM_CANDLES = 2; // necesita 2 VALID seguidos
      const LOCK_CANDLES = 2; // si ya emitiste una señal, lock por 2 velas

      // Trackea cuántos VALID seguidos tuvimos por symbol+strategy
      const validStreak: Record<string, number> = {};

      // Trackea el lock por symbol+strategy (hasta qué timestamp no emitir)
      const signalLockUntil: Record<string, string> = {};

      for (const strategy of req.strategies) {
        // ---- evaluator intraday por estrategia (15m) ----
        let ev:
          | ReturnType<typeof evaluateIntradayBreakout15m>
          | ReturnType<typeof evaluateIntradayPullback15m>
          | ReturnType<typeof evaluateIntradayTrend15m>
          | null = null;

        // mapping: estrategia pública (INTRADAY_*) -> evaluator intraday
        if (strategy === 'INTRADAY_BREAKOUT')
          ev = evaluateIntradayBreakout15m(candles15m.candles, ctx);
        else if (strategy === 'INTRADAY_PULLBACK')
          ev = evaluateIntradayPullback15m(candles15m.candles, ctx);
        else if (strategy === 'INTRADAY_TREND')
          ev = evaluateIntradayTrend15m(candles15m.candles, ctx);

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
          candles15m: candles15m.candles,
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

        if (tradesToday >= MAX_TRADES_PER_DAY) continue;
        if (lossRToday <= MAX_LOSS_R_PER_DAY) continue;
        if (cooldownUntilTs && new Date(resolved_at) <= new Date(cooldownUntilTs)) continue;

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
        data_health: { provider: 'polygon', missing_candles_15m: 0 },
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
