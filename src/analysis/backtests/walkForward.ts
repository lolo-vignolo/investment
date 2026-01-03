import { BacktestRunParams, BacktestRunResult } from '../../types/backtestTypes';
import { MarketDataProvider } from '../../types/market';
import { runBacktestIntraday15m } from './engine';
import { computeMetrics } from './metrics';

export type WalkForwardWindow = {
  train_from: string;
  train_to: string;
  test_from: string;
  test_to: string;
};

export type WalkForwardResult = Array<{
  window: WalkForwardWindow;
  test: BacktestRunResult;
  metrics: ReturnType<typeof computeMetrics>;
}>;

function addDaysISO(dateISO: string, days: number) {
  const d = new Date(dateISO);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

export async function runWalkForward(params: {
  provider: MarketDataProvider;
  base: BacktestRunParams;

  // ventanas simples por días (ej: train 60d, test 20d)
  train_days: number;
  test_days: number;

  start_ts: string;
  end_ts: string;
}): Promise<WalkForwardResult> {
  const { provider, base, train_days, test_days, start_ts, end_ts } = params;

  const out: WalkForwardResult = [];

  let cursor = start_ts;

  while (cursor < end_ts) {
    const train_from = cursor;
    const train_to = addDaysISO(cursor, train_days);
    const test_from = train_to;
    const test_to = addDaysISO(test_from, test_days);

    if (test_from >= end_ts) break;

    const testRun = await runBacktestIntraday15m(provider, {
      ...base,
      from_ts: test_from,
      to_ts: test_to,
    });

    const metrics = computeMetrics(testRun.trades, testRun.equity_curve);

    out.push({
      window: { train_from, train_to, test_from, test_to },
      test: testRun,
      metrics,
    });

    cursor = test_to;
  }

  return out;
}
