import { BacktestTrade } from '../../types/backtestTypes';

export type BacktestMetrics = {
  trades: number;
  win_rate: number;
  avg_r: number;
  expectancy_r: number;
  profit_factor: number;
  max_drawdown_pct: number;
  sharpe_like: number;
};

function mean(xs: number[]) {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdev(xs: number[]) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (xs.length - 1);
  return Math.sqrt(v);
}

export function computeMetrics(
  trades: BacktestTrade[],
  equityCurve?: Array<{ dd_pct: number }>,
): BacktestMetrics {
  const n = trades.length;
  if (!n) {
    return {
      trades: 0,
      win_rate: 0,
      avg_r: 0,
      expectancy_r: 0,
      profit_factor: 0,
      max_drawdown_pct: 0,
      sharpe_like: 0,
    };
  }

  const rs = trades.map((t) => t.r_multiple);
  const wins = trades.filter((t) => t.r_multiple > 0);
  const losses = trades.filter((t) => t.r_multiple < 0);

  const winRate = wins.length / n;
  const avgR = mean(rs);

  const grossWin = wins.reduce((acc, t) => acc + t.r_multiple, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.r_multiple, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : 999;

  const expectancy = avgR;

  const sd = stdev(rs);
  const sharpeLike = sd > 0 ? avgR / sd : 0;

  const maxDDraw = equityCurve?.length ? Math.min(...equityCurve.map((p) => p.dd_pct)) : 0;
  const maxDD = Math.abs(maxDDraw);

  return {
    trades: n,
    win_rate: winRate,
    avg_r: avgR,
    expectancy_r: expectancy,
    profit_factor: profitFactor,
    max_drawdown_pct: maxDD,
    sharpe_like: sharpeLike,
  };
}
