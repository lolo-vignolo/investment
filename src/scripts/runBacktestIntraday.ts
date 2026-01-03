import { runBacktestIntraday15m } from '../analysis/backtests/engine';
import { computeMetrics } from '../analysis/backtests/metrics';
import { runWalkForward } from '../analysis/backtests/walkForward';
import { PolygonProvider } from '../providers/polygon/PolygonProvider';

async function main() {
  const provider = new PolygonProvider();

  const baseParams = {
    symbols: ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL'],
    strategies: ['INTRADAY_BREAKOUT', 'INTRADAY_PULLBACK', 'INTRADAY_TREND'] as const,
    timeframe: '15m' as const,

    capital_usd: 10_000,
    risk_budget_pct: 1,

    execution_params: {
      spread_bps: 2,
      entry_slippage_bps: 3,
      stop_slippage_bps: 5,
      fees_bps: 1,
    },

    max_trades_per_day: 5,
    max_loss_r_per_day: -2,
    cooldown_candles_after_stop: 2,
  };

  const bt = await runBacktestIntraday15m(provider, {
    ...baseParams,
    from_ts: '2020-01-01T00:00:00.000Z',
    to_ts: '2025-01-01T00:00:00.000Z',
  });

  const metrics = computeMetrics(bt.trades, bt.equity_curve);

  console.log('Backtest trades:', bt.trades.length);
  console.log('Metrics:', metrics);
  console.log('Last equity:', bt.equity_curve.at(-1));

  const wf = await runWalkForward({
    provider,
    base: baseParams,
    train_days: 60,
    test_days: 20,
    start_ts: '2024-01-01T00:00:00.000Z',
    end_ts: '2024-07-01T00:00:00.000Z',
  });

  console.log('Walk-forward windows:', wf.length);
  console.log(
    wf.map((w) => ({
      test_from: w.window.test_from,
      test_to: w.window.test_to,
      trades: w.test.trades.length,
      expectancy: w.metrics.expectancy_r,
      pf: w.metrics.profit_factor,
      maxDD: w.metrics.max_drawdown_pct,
    })),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
