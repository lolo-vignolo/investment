import { PolygonProvider } from '../../providers/polygon/PolygonProvider';
import { IntradayStrategyId } from '../../types/dto.intraday';
import { runBacktestIntraday } from '../backtests/engine';
import { computeMetrics, groupBy } from '../backtests/metrics';
import { walkForwardIntraday } from '../backtests/walkForward';

async function main() {
  const provider = new PolygonProvider();

  const symbol = 'AAPL';
  const timeframe = '15m';
  const limit = 5000;

  const strategies: IntradayStrategyId[] = [
    'INTRADAY_BREAKOUT',
    'INTRADAY_PULLBACK',
    'INTRADAY_TREND',
  ];

  const data = await provider.getCandles({ symbol, timeframe, limit });

  const exec = {
    spread_bps: 2,
    entry_slippage_bps: 3,
    stop_slippage_bps: 5,
    fees_bps: 1,
  };

  // BACKTEST
  const { trades } = runBacktestIntraday({
    symbol,
    candles15m: data.candles,
    strategies,
    execution_params: exec,
    maxBarsInTrade: 16,
    minScore: 70,
  });

  const metrics = computeMetrics(trades);

  console.log('==============================');
  console.log('BACKTEST SUMMARY');
  console.log('Symbol:', symbol);
  console.log('Trades:', metrics.trades);
  console.log('Winrate:', metrics.winrate);
  console.log('AvgR:', metrics.avgR);
  console.log('ExpectancyR:', metrics.expectancyR);
  console.log('ProfitFactor:', metrics.profitFactor);
  console.log('MaxDrawdownR:', metrics.maxDrawdownR);
  console.log('BestTradeR:', metrics.bestTradeR);
  console.log('WorstTradeR:', metrics.worstTradeR);
  console.log('AvgBarsHeld:', metrics.avgBarsHeld);
  console.log('==============================');

  // POR ESTRATEGIA
  const byStrategy = groupBy(trades, (t) => t.strategy_id);
  for (const [sid, arr] of byStrategy.entries()) {
    const m = computeMetrics(arr);
    console.log(`\n--- Strategy: ${sid} ---`);
    console.log('Trades:', m.trades);
    console.log('Winrate:', m.winrate);
    console.log('ExpectancyR:', m.expectancyR);
    console.log('PF:', m.profitFactor);
    console.log('MaxDD(R):', m.maxDrawdownR);
  }

  // WALK-FORWARD
  const wf = walkForwardIntraday({
    symbol,
    candles15m: data.candles,
    strategies,
    execution_params: exec,
    maxBarsInTrade: 16,
    minScore: 70,
  });

  console.log('\n==============================');
  console.log('WALK-FORWARD RESULTS');
  console.log('Windows:', wf.length);

  for (const w of wf) {
    console.log(`\n[${w.start_ts} → ${w.end_ts}]`);
    console.log('Trades:', w.metrics.trades);
    console.log('ExpectancyR:', w.metrics.expectancyR);
    console.log('PF:', w.metrics.profitFactor);
    console.log('MaxDD(R):', w.metrics.maxDrawdownR);
  }

  console.log('==============================');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
