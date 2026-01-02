import crypto from 'crypto';
import { MarketDataProvider } from '../types/market';
import {
  SwingRunRequest,
  SwingRunResponse,
  SwingSignal,
  StrategyIdSwing,
} from '../types/dto.swing';
import { evaluateTrendStable1d } from '../analysis/strategies/trendStable';
import { evaluatePullbackTrendV1 } from '../analysis/strategies/pullbackTrend';
import { evaluateBreakoutConfirmedV1 } from '../analysis/strategies/breakoutConfirmed';

export async function runSwingAnalysisUseCase(
  provider: MarketDataProvider,
  req: SwingRunRequest,
): Promise<SwingRunResponse> {
  const run_id = `run_${new Date().toISOString()}_${crypto.randomBytes(2).toString('hex')}`;
  const resolved_at = new Date().toISOString();

  const signals: SwingSignal[] = [];
  const per_symbol: SwingRunResponse['per_symbol'] = [];
  const errors: SwingRunResponse['errors'] = [];

  const timeframes = req.timeframes ?? { primary: '1d', secondary: '15m' };
  const as_of = req.as_of ?? { mode: 'LATEST' };

  for (const symbol of req.symbols) {
    try {
      const candles1d = await provider.getCandles({ symbol, timeframe: '1d', limit: 320 });
      const candles15m = await provider.getCandles({ symbol, timeframe: '15m', limit: 200 });

      const strategies_evaluated: SwingRunResponse['per_symbol'][number]['strategies_evaluated'] =
        [];

      for (const strategy of req.strategies) {
        if (strategy === 'PULLBACK_TREND') {
          const r = evaluatePullbackTrendV1({
            candles1d: candles1d.candles,
            candles15m: candles15m.candles,
          });

          if (r.ok) {
            const sig: SwingSignal = {
              signal_id: `sig_${crypto.randomBytes(4).toString('hex')}`,
              strategy_id: 'PULLBACK_TREND',
              strategy_version: 'v1.0',
              symbol,
              exchange: 'UNKNOWN',
              detected_at: resolved_at,
              primary_timeframe: '15m',
              status: 'ACTIVE',
              summary:
                r.direction === 'UP'
                  ? 'Pullback en tendencia alcista (estabilizado)'
                  : 'Pullback en tendencia bajista (estabilizado)',
              conditions_met: [
                'Tendencia diaria confirmada (gating)',
                'Pullback depth en rango (3%–10%)',
                'Estabilización (RSI neutral + close vs EMA20)',
              ],
              risk_notes: [
                'El retroceso puede convertirse en reversión',
                'En volatilidad alta puede romper el nivel de invalidación',
              ],
              key_levels: {
                reference_level: r.key_levels.reference_level,
                invalidation_level: r.key_levels.invalidation_level,
                support: r.key_levels.support,
                resistance: r.key_levels.resistance,
                units: 'PRICE',
              },
              evidence: req.options?.include_evidence ? r.evidence : undefined,
            };

            signals.push(sig);
            strategies_evaluated.push({
              strategy_id: 'PULLBACK_TREND',
              result: 'SIGNAL',
              signal_id: sig.signal_id,
              failed_reasons: [],
            });
          } else {
            strategies_evaluated.push({
              strategy_id: 'PULLBACK_TREND',
              result: 'NO_SIGNAL',
              failed_reasons: req.options?.include_failed_reasons ? r.failed_reasons : undefined,
            });
          }
          continue;
        }

        if (strategy === 'BREAKOUT_CONFIRMED') {
          const r = evaluateBreakoutConfirmedV1({
            candles1d: candles1d.candles,
            candles15m: candles15m.candles,
          });

          if (r.ok) {
            const sig: SwingSignal = {
              signal_id: `sig_${crypto.randomBytes(4).toString('hex')}`,
              strategy_id: 'BREAKOUT_CONFIRMED',
              strategy_version: 'v1.0',
              symbol,
              exchange: 'UNKNOWN',
              detected_at: resolved_at,
              primary_timeframe: '15m',
              status: 'ACTIVE',
              summary:
                r.direction === 'UP'
                  ? 'Breakout confirmado al alza'
                  : 'Breakout confirmado a la baja',
              conditions_met: [
                'Rango identificado (lookback 28 velas)',
                'Ruptura confirmada por cierre + buffer',
                'Contexto diario no contradice',
              ],
              risk_notes: [
                'Falsos breakouts: puede volver al rango',
                'Es común un retesteo del nivel',
              ],
              key_levels: {
                reference_level: r.key_levels.reference_level,
                invalidation_level: r.key_levels.invalidation_level,
                support: r.key_levels.support,
                resistance: r.key_levels.resistance,
                units: 'PRICE',
              },
              evidence: req.options?.include_evidence ? r.evidence : undefined,
            };

            signals.push(sig);
            strategies_evaluated.push({
              strategy_id: 'BREAKOUT_CONFIRMED',
              result: 'SIGNAL',
              signal_id: sig.signal_id,
              failed_reasons: [],
            });
          } else {
            strategies_evaluated.push({
              strategy_id: 'BREAKOUT_CONFIRMED',
              result: 'NO_SIGNAL',
              failed_reasons: req.options?.include_failed_reasons ? r.failed_reasons : undefined,
            });
          }
          continue;
        }

        if (strategy === 'TREND_STABLE') {
          const r = evaluateTrendStable1d(candles1d.candles);

          if (r.ok) {
            const sig: SwingSignal = {
              signal_id: `sig_${crypto.randomBytes(4).toString('hex')}`,
              strategy_id: 'TREND_STABLE',
              strategy_version: 'v1.0',
              symbol,
              exchange: 'UNKNOWN',
              detected_at: resolved_at,
              primary_timeframe: '1d',
              status: 'ACTIVE',
              summary:
                r.direction === 'UP'
                  ? 'Tendencia alcista estable detectada'
                  : 'Tendencia bajista estable detectada',
              conditions_met: [
                'Dirección confirmada (EMA50/EMA200 + close vs EMA50)',
                'Tendencia con separación mínima entre medias',
                'Volatilidad mínima (ATR/Close)',
              ],
              risk_notes: [
                'En mercados laterales puede generar señales falsas',
                'La detección puede ser tardía si la tendencia ya está avanzada',
              ],
              key_levels: {
                reference_level: r.key_levels.reference_level,
                invalidation_level: r.key_levels.invalidation_level,
                support: r.key_levels.support,
                resistance: r.key_levels.resistance,
                units: 'PRICE',
              },
              evidence: req.options?.include_evidence ? r.evidence : undefined,
            };

            signals.push(sig);
            strategies_evaluated.push({
              strategy_id: 'TREND_STABLE',
              result: 'SIGNAL',
              signal_id: sig.signal_id,
              failed_reasons: [],
            });
          } else {
            strategies_evaluated.push({
              strategy_id: 'TREND_STABLE',
              result: 'NO_SIGNAL',
              failed_reasons: req.options?.include_failed_reasons ? r.failed_reasons : undefined,
            });
          }
          continue;
        }

        strategies_evaluated.push({
          strategy_id: strategy as StrategyIdSwing,
          result: 'NO_SIGNAL',
          failed_reasons: req.options?.include_failed_reasons
            ? ['Estrategia no reconocida']
            : undefined,
        });
      }

      per_symbol.push({
        symbol,
        processed: true,
        strategies_evaluated,
        data_health: { provider: 'polygon', missing_candles_1d: 0, missing_candles_15m: 0 },
      });
    } catch (e: any) {
      errors.push({ symbol, type: 'RUN_ERROR', message: e?.message ?? 'unknown error' });
      per_symbol.push({
        symbol,
        processed: false,
        strategies_evaluated: req.strategies.map((s) => ({
          strategy_id: s as StrategyIdSwing,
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
    signals,
    per_symbol,
    errors,
  };
}
