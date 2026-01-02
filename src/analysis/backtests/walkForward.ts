import { BacktestTrade, ExecutionParams } from '../../types/backtestTypes';
import { IntradayStrategyId } from '../../types/dto.intraday';
import { Candle } from '../../types/market';
import { runBacktestIntraday } from './engine';
import { BacktestMetrics, computeMetrics } from './metrics';

export type WalkForwardWindowResult = {
  symbol: string;
  start_ts: string;
  end_ts: string;
  trades: BacktestTrade[];
  metrics: BacktestMetrics;
};

export type WalkForwardParams = {
  symbol: string;
  candles15m: Candle[];
  strategies: IntradayStrategyId[];

  trainDays?: number;
  testDays?: number;
  rollDays?: number;

  candlesPerDayApprox?: number;

  execution_params: ExecutionParams;
  maxBarsInTrade?: number;
  minScore?: number;
};

export function walkForwardIntraday(params: WalkForwardParams): WalkForwardWindowResult[] {
  const {
    symbol,
    candles15m,
    strategies,
    trainDays = 60,
    testDays = 20,
    rollDays = 20,
    candlesPerDayApprox = 26,
    execution_params,
    maxBarsInTrade = 16,
    minScore = 0,
  } = params;

  const trainBars = trainDays * candlesPerDayApprox;
  const testBars = testDays * candlesPerDayApprox;
  const rollBars = rollDays * candlesPerDayApprox;

  const results: WalkForwardWindowResult[] = [];

  let start = trainBars;

  while (start + testBars < candles15m.length - 2) {
    const testStart = start;
    const testEnd = Math.min(candles15m.length - 2, testStart + testBars);

    const slice = candles15m.slice(0, testEnd);

    const { trades } = runBacktestIntraday({
      symbol,
      candles15m: slice,
      strategies,
      startIndex: testStart,
      endIndex: testEnd,
      execution_params,
      maxBarsInTrade,
      minScore,
    });

    const metrics = computeMetrics(trades);

    results.push({
      symbol,
      start_ts: candles15m[testStart]?.ts ?? '',
      end_ts: candles15m[testEnd]?.ts ?? '',
      trades,
      metrics,
    });

    start += rollBars;
  }

  return results;
}
